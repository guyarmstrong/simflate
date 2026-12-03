//! AI connection (Rev H feature 8, session 31): an MCP server inside the
//! app, so an AI (Claude Code, Claude for desktop, any MCP client) can drive
//! Simflate with its own commands and see what it shows.
//!
//! Design (simplest that works): this file is only a pipe. It listens on
//! 127.0.0.1 (never the network) for MCP's "Streamable HTTP" transport: a
//! POST to /mcp carries one JSON-RPC message, the reply goes back as plain
//! JSON. Each message is handed to the window as an
//! `mcp-request` event; the interface (ui/src/mcp/) answers it with the tools,
//! next to the app's state, and sends the answer back with `mcp_reply`.
//! Off until switched on (Settings → AI connection → Allow AI control).
//!
//! Tool list changes (s52): a client may also GET /mcp and keep that event
//! stream open; when the page's tool list changes (a code change reloads the
//! page), `notifications/tools/list_changed` goes down every open stream so
//! the client lists again without a reconnect. No sessions (no
//! mcp-session-id, as before): one app, one tool list, so every stream hears it.
//!
//! Also here: small file jobs the tools need without a dialog (read an
//! outline or project by path, list a folder, write a file), so an AI can
//! work through a folder of SVGs and save a project for each.

use std::collections::{HashMap, HashSet};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant};

use tauri::{AppHandle, Emitter, Manager, State};

/// Port when none is chosen (unlikely to be taken; the app's own page is 1430).
pub const DEFAULT_PORT: u16 = 47830;
/// Longest a single call may take (inflate-and-wait caps itself well below).
const CALL_TIMEOUT: Duration = Duration::from_secs(20 * 60);
/// Biggest request accepted (an SVG drawing sent as text fits easily).
const MAX_BODY: usize = 32 * 1024 * 1024;

#[derive(Default)]
pub struct McpState {
    inner: Arc<Inner>,
}

#[derive(Default)]
struct Inner {
    server: Mutex<Option<Running>>,
    pending: Mutex<HashMap<u64, mpsc::Sender<String>>>,
    next: AtomicU64,
    /// Windows listening for requests (each says so with `mcp_ready` on every
    /// page load). Until then a call is answered at once with "still starting",
    /// not left hanging (release check, session 31).
    ready: Mutex<HashSet<String>>,
    /// The window calls go to: Guy's "main" until the AI opens or picks
    /// another (window_open / window_use, session 37).
    target: Mutex<String>,
    /// AI windows opened so far (for their names: ai-1, ai-2, …).
    opened: AtomicU64,
    /// The person paused the AI (the AI switch): every window refuses changes.
    paused: AtomicBool,
    /// The job the AI named with ai_status (text, done, total), shown in the AI switch.
    job: Mutex<Option<serde_json::Value>>,
    /// Each window's last "alive" (every 2 s from its page): a call to a window that
    /// went quiet (crashed: "Out of Memory") is answered instead of hanging (s51).
    alive: Mutex<HashMap<String, Instant>>,
    /// Page loads per window: a reload mid-call loses that call; say so at once.
    loads: Mutex<HashMap<String, u64>>,
    /// Open server-to-client event streams (GET /mcp), each with its id.
    streams: Mutex<Vec<(u64, Arc<Mutex<TcpStream>>)>>,
    next_stream: AtomicU64,
    /// Hash of the tool list last given to a client (tools/list).
    listed: Mutex<Option<u64>>,
}

/// WebView2 switches for every window (they must match: one browser process): no
/// slowing of covered or background windows (s51: a covered window's solver ran at
/// 0.06 frames a second, and its timers stalled), plus Tauri's own defaults.
pub const BROWSER_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,CalculateNativeWinOcclusion,UseEcoQoSForBackgroundProcess,IntensiveWakeUpThrottling --disable-backgrounding-occluded-windows --disable-renderer-backgrounding --disable-background-timer-throttling";

/// A window that sent nothing for this long is taken as crashed or stuck.
const QUIET: Duration = Duration::from_secs(45);

/// Guy's own window.
const MAIN: &str = "main";

fn target_of(inner: &Inner) -> String {
    let t = inner.target.lock().unwrap();
    if t.is_empty() { MAIN.to_string() } else { t.clone() }
}

struct Running {
    port: u16,
    stop: Arc<AtomicBool>,
}

#[derive(serde::Serialize)]
pub struct McpStatus {
    on: bool,
    port: u16,
    url: String,
    /// SIMFLATE_MCP_DEBUG=1: also list the testing tools (ui_click, ui_drag_row).
    debug: bool,
}

fn status(port: Option<u16>) -> McpStatus {
    let p = port.unwrap_or(DEFAULT_PORT);
    let debug = std::env::var("SIMFLATE_MCP_DEBUG").is_ok_and(|v| v == "1");
    McpStatus { on: port.is_some(), port: p, url: format!("http://127.0.0.1:{p}/mcp"), debug }
}

/// Switch the connection on (on the given port) or off.
#[tauri::command]
pub fn mcp_set(app: AppHandle, state: State<'_, McpState>, on: bool, port: Option<u16>) -> Result<McpStatus, String> {
    log::info!("AI connection: switch {} (port {:?})", if on { "on" } else { "off" }, port);
    let inner = state.inner.clone();
    let mut server = inner.server.lock().unwrap();
    let want = port.unwrap_or(DEFAULT_PORT);
    if let Some(r) = server.as_ref() {
        if on && r.port == want {
            return Ok(status(Some(r.port)));
        }
        stop_server(r);
        *server = None;
        for (_, s) in inner.streams.lock().unwrap().drain(..) {
            let _ = s.lock().unwrap().shutdown(std::net::Shutdown::Both);
        }
    }
    if !on {
        return Ok(status(None));
    }
    let listener = TcpListener::bind(("127.0.0.1", want)).map_err(|e| {
        if e.kind() == std::io::ErrorKind::AddrInUse {
            format!("Another Simflate window (or another program) already has the AI connection (port {want}). Only one can have it at a time: switch it off there or close that window, then switch it on here.")
        } else {
            format!("Could not open the AI connection on port {want}: {e}.")
        }
    })?;
    let stop = Arc::new(AtomicBool::new(false));
    let (stop2, inner2) = (stop.clone(), inner.clone());
    std::thread::Builder::new()
        .name("mcp-listen".into())
        .spawn(move || {
            for conn in listener.incoming() {
                if stop2.load(Ordering::SeqCst) {
                    break;
                }
                let Ok(conn) = conn else { continue };
                let (app, inner, stop) = (app.clone(), inner2.clone(), stop2.clone());
                let _ = std::thread::Builder::new().name("mcp-conn".into()).spawn(move || {
                    let _ = serve(conn, &app, &inner, want, &stop);
                });
            }
        })
        .map_err(|e| e.to_string())?;
    *server = Some(Running { port: want, stop });
    Ok(status(Some(want)))
}

fn stop_server(r: &Running) {
    r.stop.store(true, Ordering::SeqCst);
    // Wake the waiting accept so the thread sees the flag and ends.
    let _ = TcpStream::connect_timeout(&([127, 0, 0, 1], r.port).into(), Duration::from_millis(300));
}

/// Start switched on when SIMFLATE_MCP is set ("1"/"on" or a port number):
/// for test runs and scripted use, without touching the saved switch.
pub fn start_from_env(app: &AppHandle) {
    use tauri::Manager;
    let Ok(v) = std::env::var("SIMFLATE_MCP") else { return };
    let port = match v.trim() {
        "" | "0" | "off" => return,
        "1" | "on" => DEFAULT_PORT,
        p => p.parse().unwrap_or(DEFAULT_PORT),
    };
    let state = app.state::<McpState>();
    if let Err(e) = mcp_set(app.clone(), state, true, Some(port)) {
        log::warn!("AI connection: {e}");
    }
}

#[tauri::command]
pub fn mcp_status(state: State<'_, McpState>) -> McpStatus {
    status(state.inner.server.lock().unwrap().as_ref().map(|r| r.port))
}

/// Pause (or let carry on) the AI in every window: the AI switch (session 37).
#[tauri::command]
pub fn ai_pause(app: AppHandle, state: State<'_, McpState>, paused: bool) {
    state.inner.paused.store(paused, Ordering::SeqCst);
    let _ = app.emit("ai-pause", paused);
}

/// For a window starting up: paused? and the AI's named job.
#[tauri::command]
pub fn ai_state(state: State<'_, McpState>) -> serde_json::Value {
    serde_json::json!({ "paused": state.inner.paused.load(Ordering::SeqCst), "job": state.inner.job.lock().unwrap().clone() })
}

/// A window's request listener is in place (each page load).
#[tauri::command]
pub fn mcp_ready(window: tauri::WebviewWindow, state: State<'_, McpState>) {
    log::info!("AI connection: window {} listening", window.label());
    let label = window.label().to_string();
    state.inner.ready.lock().unwrap().insert(label.clone());
    *state.inner.loads.lock().unwrap().entry(label.clone()).or_insert(0) += 1;
    state.inner.alive.lock().unwrap().insert(label.clone(), Instant::now());
    // The page (re)loaded, maybe with new tools: tell open streams if the list changed.
    // A little later, as the page settles its debug switch just after this call.
    if label == target_of(&state.inner) && !state.inner.streams.lock().unwrap().is_empty() {
        let (app, inner) = (window.app_handle().clone(), state.inner.clone());
        let _ = std::thread::Builder::new().name("mcp-tools-check".into()).spawn(move || {
            std::thread::sleep(Duration::from_secs(3));
            check_tools(&app, &inner);
        });
    }
}

/// Hash of a tools/list answer's tools (None if it isn't one).
fn tools_hash(answer: &str) -> Option<u64> {
    use std::hash::{Hash, Hasher};
    let v = serde_json::from_str::<serde_json::Value>(answer).ok()?;
    let tools = v.pointer("/result/tools")?;
    let mut h = std::collections::hash_map::DefaultHasher::new();
    tools.to_string().hash(&mut h);
    Some(h.finish())
}

/// Ask the target window for its tool list; if it differs from the one a client
/// last listed, send notifications/tools/list_changed down every open stream.
fn check_tools(app: &AppHandle, inner: &Inner) {
    if inner.streams.lock().unwrap().is_empty() || inner.listed.lock().unwrap().is_none() {
        return;
    }
    let answer = forward(app, inner, r#"{"jsonrpc":"2.0","id":"simflate-tools-check","method":"tools/list"}"#.to_string());
    let Some(now) = tools_hash(&answer) else { return };
    let mut listed = inner.listed.lock().unwrap();
    if *listed == Some(now) {
        return;
    }
    *listed = Some(now);
    drop(listed);
    log::info!("AI connection: tool list changed, telling {} stream(s)", inner.streams.lock().unwrap().len());
    broadcast(inner, r#"{"jsonrpc":"2.0","method":"notifications/tools/list_changed"}"#);
}

/// One server-sent event, as one chunk (replies are chunked, see `respond`).
fn sse_chunk(s: &mut TcpStream, text: &str) -> std::io::Result<()> {
    s.write_all(format!("{:x}\r\n", text.len()).as_bytes())?;
    s.write_all(text.as_bytes())?;
    s.write_all(b"\r\n")?;
    s.flush()
}

/// A JSON-RPC message to every open stream; streams that fail are dropped.
fn broadcast(inner: &Inner, json: &str) {
    let event = format!("event: message\ndata: {json}\n\n");
    inner.streams.lock().unwrap().retain(|(_, s)| sse_chunk(&mut s.lock().unwrap(), &event).is_ok());
}

/// GET /mcp: hold a server-to-client event stream open until the client goes
/// (or the connection is switched off). A comment every 15 s finds dead ones.
fn open_stream(reader: &mut BufReader<TcpStream>, mut out: TcpStream, inner: &Inner, stop: &AtomicBool) -> std::io::Result<()> {
    let head = "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\nCache-Control: no-store\r\nConnection: keep-alive\r\n\r\n";
    out.write_all(head.as_bytes())?;
    sse_chunk(&mut out, ": simflate events\n\n")?;
    out.set_write_timeout(Some(Duration::from_secs(5))).ok();
    let id = inner.next_stream.fetch_add(1, Ordering::SeqCst) + 1;
    let me = Arc::new(Mutex::new(out));
    inner.streams.lock().unwrap().push((id, me.clone()));
    reader.get_ref().set_read_timeout(Some(Duration::from_secs(15))).ok();
    let mut buf = [0u8; 256];
    loop {
        if stop.load(Ordering::SeqCst) {
            break;
        }
        match reader.read(&mut buf) {
            Ok(0) => break,
            Ok(_) => {}
            Err(e) if matches!(e.kind(), std::io::ErrorKind::TimedOut | std::io::ErrorKind::WouldBlock) => {
                // Still listed (a failed broadcast drops it)? Then a keep-alive.
                if !inner.streams.lock().unwrap().iter().any(|(i, _)| *i == id) || sse_chunk(&mut me.lock().unwrap(), ": keep-alive\n\n").is_err() {
                    break;
                }
            }
            Err(_) => break,
        }
    }
    inner.streams.lock().unwrap().retain(|(i, _)| *i != id);
    let _ = me.lock().unwrap().shutdown(std::net::Shutdown::Both);
    Ok(())
}

/// The window's page is alive (every 2 s).
#[tauri::command]
pub fn mcp_alive(window: tauri::WebviewWindow, state: State<'_, McpState>) {
    state.inner.alive.lock().unwrap().insert(window.label().to_string(), Instant::now());
}

/// The window's answer to one request (empty = a notification, no answer).
#[tauri::command]
pub fn mcp_reply(state: State<'_, McpState>, id: u64, body: String) {
    if let Some(tx) = state.inner.pending.lock().unwrap().remove(&id) {
        let _ = tx.send(body);
    }
}

struct Request {
    method: String,
    path: String,
    headers: HashMap<String, String>,
    body: Vec<u8>,
}

fn read_request(r: &mut BufReader<TcpStream>) -> Result<Option<Request>, String> {
    let mut line = String::new();
    if r.read_line(&mut line).map_err(|e| e.to_string())? == 0 {
        return Ok(None);
    }
    let mut parts = line.split_whitespace();
    let method = parts.next().unwrap_or("").to_string();
    let path = parts.next().unwrap_or("").to_string();
    let mut headers = HashMap::new();
    loop {
        let mut h = String::new();
        if r.read_line(&mut h).map_err(|e| e.to_string())? == 0 {
            break;
        }
        let h = h.trim_end();
        if h.is_empty() {
            break;
        }
        if let Some((k, v)) = h.split_once(':') {
            headers.insert(k.trim().to_ascii_lowercase(), v.trim().to_string());
        }
    }
    let chunked = headers.get("transfer-encoding").is_some_and(|v| v.to_ascii_lowercase().contains("chunked"));
    let body = if chunked {
        let mut body = Vec::new();
        loop {
            let mut size = String::new();
            r.read_line(&mut size).map_err(|e| e.to_string())?;
            let n = usize::from_str_radix(size.trim().split(';').next().unwrap_or("0"), 16).map_err(|e| e.to_string())?;
            if body.len() + n > MAX_BODY {
                return Err("too big".into());
            }
            let mut chunk = vec![0; n];
            r.read_exact(&mut chunk).map_err(|e| e.to_string())?;
            body.extend(chunk);
            let mut end = String::new();
            r.read_line(&mut end).map_err(|e| e.to_string())?;
            if n == 0 {
                break;
            }
        }
        body
    } else {
        let len: usize = headers.get("content-length").and_then(|v| v.parse().ok()).unwrap_or(0);
        if len > MAX_BODY {
            return Err("too big".into());
        }
        let mut body = vec![0; len];
        r.read_exact(&mut body).map_err(|e| e.to_string())?;
        body
    };
    Ok(Some(Request { method, path, headers, body }))
}

fn respond(s: &mut TcpStream, code: u16, reason: &str, ctype: &str, body: &[u8], keep: bool) -> std::io::Result<()> {
    // Sent chunked, not with Content-Length: a network filter on Guy's
    // laptop rewrites a Content-Length reply into "chunked" without
    // re-chunking the body, which clients then can't read (session 31).
    let head = format!(
        "HTTP/1.1 {code} {reason}\r\nContent-Type: {ctype}\r\nTransfer-Encoding: chunked\r\nCache-Control: no-store\r\nConnection: {}\r\n\r\n",
        if keep { "keep-alive" } else { "close" }
    );
    s.write_all(head.as_bytes())?;
    if !body.is_empty() {
        s.write_all(format!("{:x}\r\n", body.len()).as_bytes())?;
        s.write_all(body)?;
        s.write_all(b"\r\n")?;
    }
    s.write_all(b"0\r\n\r\n")?;
    s.flush()
}

/// Only programs on this computer may call, and no web page (session 31
/// test report): a page could otherwise post to a local port through the
/// browser (DNS rebinding, or a "simple" text/plain request that needs no
/// preflight). So: the Host must be local; an Origin, if sent, must be this
/// very server; Sec-Fetch-Site (sent by browsers) must be same-origin or
/// none; and a POST must say application/json, which browsers can't send
/// cross-origin without a preflight (OPTIONS gets no CORS answer here).
fn allowed(req: &Request, port: u16) -> Result<(), &'static str> {
    let host_of = |v: &str| {
        let v = v.trim_start_matches("http://").trim_start_matches("https://");
        v.split('/').next().unwrap_or("").to_ascii_lowercase()
    };
    let local_name = |host: &str| {
        let name = host.rsplit_once(':').map_or(host, |(n, _)| n);
        name == "127.0.0.1" || name == "localhost" || name == "[::1]"
    };
    if !req.headers.get("host").is_none_or(|h| local_name(&host_of(h))) {
        return Err("Only programs on this computer may connect.");
    }
    let me = [format!("127.0.0.1:{port}"), format!("localhost:{port}"), format!("[::1]:{port}")];
    if let Some(o) = req.headers.get("origin") {
        if !(o.starts_with("http://") && me.contains(&host_of(o))) {
            return Err("Web pages may not use the Simflate AI connection.");
        }
    }
    if let Some(site) = req.headers.get("sec-fetch-site") {
        if site != "same-origin" && site != "none" {
            return Err("Web pages may not use the Simflate AI connection.");
        }
    }
    if req.method == "POST" && !req.headers.get("content-type").is_some_and(|c| c.to_ascii_lowercase().starts_with("application/json")) {
        return Err("Send JSON-RPC with Content-Type: application/json.");
    }
    Ok(())
}

fn serve(stream: TcpStream, app: &AppHandle, inner: &Inner, port: u16, stop: &AtomicBool) -> Result<(), String> {
    stream.set_read_timeout(Some(Duration::from_secs(120))).ok();
    let mut out = stream.try_clone().map_err(|e| e.to_string())?;
    let mut reader = BufReader::new(stream);
    while let Some(req) = read_request(&mut reader)? {
        if stop.load(Ordering::SeqCst) {
            break;
        }
        let keep = !req.headers.get("connection").is_some_and(|c| c.eq_ignore_ascii_case("close"));
        if let Err(why) = allowed(&req, port) {
            let code = if why.starts_with("Send JSON") { (415, "Unsupported Media Type") } else { (403, "Forbidden") };
            respond(&mut out, code.0, code.1, "text/plain", why.as_bytes(), false).ok();
            break;
        }
        let path = req.path.split('?').next().unwrap_or("");
        let r = match (req.method.as_str(), path) {
            ("POST", "/mcp") | ("POST", "/") => {
                let body = String::from_utf8_lossy(&req.body).to_string();
                let lists = serde_json::from_str::<serde_json::Value>(&body).ok().is_some_and(|v| v.get("method").and_then(|m| m.as_str()) == Some("tools/list"));
                let answer = forward(app, inner, body);
                // The list this client now knows, to tell it when it changes.
                if lists {
                    if let Some(h) = tools_hash(&answer) {
                        *inner.listed.lock().unwrap() = Some(h);
                    }
                }
                if answer.is_empty() {
                    respond(&mut out, 202, "Accepted", "text/plain", b"", keep)
                } else {
                    respond(&mut out, 200, "OK", "application/json", answer.as_bytes(), keep)
                }
            }
            // The server-to-client event stream (tool list changes), for clients that ask.
            ("GET", "/mcp") if req.headers.get("accept").is_some_and(|a| a.to_ascii_lowercase().contains("text/event-stream")) => {
                let _ = open_stream(&mut reader, out, inner, stop);
                break;
            }
            ("GET", "/mcp") => respond(&mut out, 405, "Method Not Allowed", "text/plain", b"POST JSON-RPC to /mcp", keep),
            ("DELETE", "/mcp") => respond(&mut out, 200, "OK", "text/plain", b"", keep),
            ("GET", "/") => respond(&mut out, 200, "OK", "text/plain", b"Simflate AI connection (MCP). POST JSON-RPC to /mcp.", keep),
            _ => respond(&mut out, 404, "Not Found", "text/plain", b"Not found", keep),
        };
        if r.is_err() || !keep {
            break;
        }
    }
    Ok(())
}

/// A JSON-RPC tool result with one text block (as the window's tools answer).
fn tool_result(id: &serde_json::Value, v: serde_json::Value, error: bool) -> String {
    let text = if let Some(t) = v.as_str() { t.to_string() } else { v.to_string() };
    let mut r = serde_json::json!({ "content": [{ "type": "text", "text": text }] });
    if error {
        r["isError"] = true.into();
    } else if v.is_object() {
        r["structuredContent"] = v;
    }
    serde_json::json!({ "jsonrpc": "2.0", "id": id, "result": r }).to_string()
}

/// The window tools, answered here (they open, pick and close windows).
fn window_tools() -> serde_json::Value {
    let win = serde_json::json!({ "type": "string", "description": "Window name: main (the person's own window) or ai-1, ai-2, … (from window_open / window_list)" });
    serde_json::json!([
        { "name": "window_list", "title": "Simflate windows",
          "description": "The open Simflate windows: main is the person's own; ai-N are windows an AI opened. Says which one your calls go to now (target). Any other tool also takes window: \"ai-1\" to go to that window just this once.",
          "inputSchema": { "type": "object", "properties": {} }, "annotations": { "readOnlyHint": true } },
        { "name": "window_open", "title": "Open your own Simflate window",
          "description": "Open a new Simflate window of your own (ai-1, ai-2, …) with an empty project, and send your calls there from now on (unless use is false). Work there when you need a free hand (drawing, inflating, a test) without touching the person's window: they can watch it. Its forms, scenes and settings are its own (nothing is shared with the main window); save_project / export_sim_file to keep what you make, and import_sim_file / open_project in main to bring it over. Close it with window_close when done.",
          "inputSchema": { "type": "object", "properties": { "title": { "type": "string", "description": "Shown in the window's title bar, e.g. what you're doing" }, "use": { "type": "boolean", "description": "Send calls there from now on (default true)" } } }, "annotations": { "readOnlyHint": false, "destructiveHint": false } },
        { "name": "window_use", "title": "Send calls to a window",
          "description": "Send your calls to this window from now on: main (the person's own, where you work beside them) or one of your ai-N windows.",
          "inputSchema": { "type": "object", "properties": { "window": win }, "required": ["window"] }, "annotations": { "readOnlyHint": false, "destructiveHint": false } },
        { "name": "ai_status", "title": "Say what you're doing",
          "description": "Name the job you're on, shown to the person in Simflate's AI switch while you work (fits about 26 characters, e.g. \"Gherkin · inflating panels\"), with progress done / total if you know it (shown as a bar and \"12/552\"). Call it at the start of a long job and as it moves on; clear: true when finished. Without it the switch shows the tool you're using.",
          "inputSchema": { "type": "object", "properties": { "text": { "type": "string", "description": "Short: about 26 characters" }, "done": { "type": "number" }, "total": { "type": "number" }, "clear": { "type": "boolean", "description": "The job is finished" } } },
          "annotations": { "readOnlyHint": false, "destructiveHint": false, "idempotentHint": true } },
        { "name": "window_close", "title": "Close one of your windows",
          "description": "Close an AI window (ai-N) without saving (save first if you need its work). The person's main window can't be closed. Calls go back to main if they were going there.",
          "inputSchema": { "type": "object", "properties": { "window": win }, "required": ["window"] }, "annotations": { "readOnlyHint": false, "destructiveHint": true } }
    ])
}

const WINDOW_NOTE: &str = "\n\nWindows: by default you work in the person's own Simflate window (main), beside them. window_open gives you a window of your own (ai-1, …) with its own empty project to drive fully; window_use switches where calls go; any tool also accepts window: \"ai-1\" (or \"main\") to go there just this once; window_list shows them.";

fn handle_window_tool(app: &AppHandle, inner: &Inner, id: &serde_json::Value, name: &str, args: &serde_json::Value) -> String {
    let label_arg = args.get("window").and_then(|w| w.as_str()).unwrap_or("").trim().to_string();
    match name {
        "window_list" => {
            let target = target_of(inner);
            let ready = inner.ready.lock().unwrap().clone();
            let mut list: Vec<serde_json::Value> = app
                .webview_windows()
                .into_iter()
                .map(|(label, w)| {
                    serde_json::json!({ "window": label, "title": w.title().unwrap_or_default(), "mine": label != MAIN, "ready": ready.contains(&label), "target": label == target })
                })
                .collect();
            list.sort_by_key(|v| v["window"].as_str().unwrap_or("").to_string());
            tool_result(id, serde_json::json!({ "target": target, "windows": list }), false)
        }
        "window_use" => {
            if app.get_webview_window(&label_arg).is_none() {
                return tool_result(id, format!("No window \"{label_arg}\". window_list shows the open ones.").into(), true);
            }
            *inner.target.lock().unwrap() = label_arg.clone();
            tool_result(id, serde_json::json!({ "target": label_arg }), false)
        }
        "window_close" => {
            if label_arg == MAIN || label_arg.is_empty() {
                return tool_result(id, "The person's own window (main) can't be closed from here. Give an ai-N window.".into(), true);
            }
            let Some(w) = app.get_webview_window(&label_arg) else {
                return tool_result(id, format!("No window \"{label_arg}\". window_list shows the open ones.").into(), true);
            };
            let _ = w.destroy();
            inner.ready.lock().unwrap().remove(&label_arg);
            // Its job goes with it.
            let mut job = inner.job.lock().unwrap();
            if job.as_ref().and_then(|j| j.get("window")).and_then(|w| w.as_str()) == Some(label_arg.as_str()) {
                *job = None;
                let _ = app.emit("ai-activity", serde_json::json!({ "phase": "job", "job": null }));
            }
            drop(job);
            let mut t = inner.target.lock().unwrap();
            if *t == label_arg {
                *t = MAIN.to_string();
            }
            tool_result(id, serde_json::json!({ "closed": label_arg, "target": t.clone() }), false)
        }
        "window_open" => {
            let n = inner.opened.fetch_add(1, Ordering::SeqCst) + 1;
            let label = format!("ai-{n}");
            let run = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
            let what = args.get("title").and_then(|t| t.as_str()).unwrap_or("").trim();
            let title = if what.is_empty() { format!("Simflate · AI window {n}") } else { format!("Simflate · AI window {n} · {what}") };
            let url = tauri::WebviewUrl::App(format!("index.html?window={label}&run={run}").into());
            let built = tauri::WebviewWindowBuilder::new(app, &label, url).additional_browser_args(BROWSER_ARGS).title(&title).inner_size(1280.0, 800.0).min_inner_size(1100.0, 680.0).build();
            if let Err(e) = built {
                return tool_result(id, format!("Couldn't open a window: {e}").into(), true);
            }
            // Wait for it to load and listen (the first start of the page takes a few seconds).
            let t0 = std::time::Instant::now();
            while !inner.ready.lock().unwrap().contains(&label) && t0.elapsed() < Duration::from_secs(90) {
                std::thread::sleep(Duration::from_millis(100));
            }
            let ready = inner.ready.lock().unwrap().contains(&label);
            if args.get("use").and_then(|u| u.as_bool()) != Some(false) {
                *inner.target.lock().unwrap() = label.clone();
            }
            tool_result(id, serde_json::json!({ "window": label, "title": title, "ready": ready, "target": target_of(inner), "seconds": (t0.elapsed().as_secs_f32() * 10.0).round() / 10.0 }), false)
        }
        "ai_status" => {
            let clear = args.get("clear").and_then(|c| c.as_bool()) == Some(true);
            let text: String = args.get("text").and_then(|t| t.as_str()).unwrap_or("").trim().chars().take(60).collect();
            let job = if clear || text.is_empty() {
                None
            } else {
                Some(serde_json::json!({ "text": text, "done": args.get("done").cloned(), "total": args.get("total").cloned(), "window": target_of(inner) }))
            };
            *inner.job.lock().unwrap() = job.clone();
            let _ = app.emit("ai-activity", serde_json::json!({ "phase": "job", "job": job }));
            tool_result(id, serde_json::json!({ "shown": job.is_some() }), false)
        }
        _ => tool_result(id, format!("Unknown window tool {name}.").into(), true),
    }
}

/// Hand one JSON-RPC message to a window (the target, or the call's own
/// `window` argument) and wait for its answer. Window tools are answered here.
fn forward(app: &AppHandle, inner: &Inner, body: String) -> String {
    let mut msg = serde_json::from_str::<serde_json::Value>(&body).ok();
    let rid = msg.as_ref().and_then(|v| v.get("id").cloned()).unwrap_or(serde_json::Value::Null);
    let method = msg.as_ref().and_then(|v| v.get("method")).and_then(|m| m.as_str()).unwrap_or("").to_string();
    let mut label = target_of(inner);
    let mut body = body;
    if method == "tools/call" {
        let name = msg.as_ref().and_then(|v| v.pointer("/params/name")).and_then(|n| n.as_str()).unwrap_or("").to_string();
        if name.starts_with("window_") || name == "ai_status" {
            let args = msg.as_ref().and_then(|v| v.pointer("/params/arguments")).cloned().unwrap_or(serde_json::json!({}));
            if name == "window_open" {
                let _ = app.emit("ai-activity", serde_json::json!({ "phase": "start", "window": MAIN, "tool": name }));
            }
            let out = handle_window_tool(app, inner, &rid, &name, &args);
            if name == "window_open" {
                let _ = app.emit("ai-activity", serde_json::json!({ "phase": "end", "window": MAIN, "tool": name }));
            }
            return out;
        }
        // window: "ai-1" on any tool: this call only, to that window.
        if let Some(args) = msg.as_mut().and_then(|v| v.pointer_mut("/params/arguments")).and_then(|a| a.as_object_mut()) {
            if let Some(w) = args.remove("window") {
                if let Some(w) = w.as_str() {
                    label = w.to_string();
                }
                body = msg.as_ref().unwrap().to_string();
            }
        }
    }
    // The AI's window was closed (by the person, say): carry on in theirs.
    if label != MAIN && label == target_of(inner) && app.get_webview_window(&label).is_none() {
        *inner.target.lock().unwrap() = MAIN.to_string();
        label = MAIN.to_string();
    }
    if app.get_webview_window(&label).is_none() {
        if rid.is_null() {
            return String::new();
        }
        return serde_json::json!({ "jsonrpc": "2.0", "id": rid, "error": { "code": -32602, "message": format!("There is no Simflate window \"{label}\" (closed?). Calls go to main now; window_list shows the open ones.") } }).to_string();
    }
    if !inner.ready.lock().unwrap().contains(&label) {
        if rid.is_null() {
            return String::new();
        }
        return serde_json::json!({ "jsonrpc": "2.0", "id": rid, "error": { "code": -32002, "message": format!("Simflate (window {label}) is still starting. Try again in a few seconds.") } }).to_string();
    }
    let id = inner.next.fetch_add(1, Ordering::SeqCst) + 1;
    let (tx, rx) = mpsc::channel();
    inner.pending.lock().unwrap().insert(id, tx);
    // Every window's AI switch shows what the AI is doing, and where.
    let tool = if method == "tools/call" { msg.as_ref().and_then(|v| v.pointer("/params/name")).and_then(|n| n.as_str()).map(str::to_string) } else { None };
    if let Some(t) = &tool {
        let _ = app.emit("ai-activity", serde_json::json!({ "phase": "start", "window": label, "tool": t }));
    }
    let sent = app.emit_to(label.as_str(), "mcp-request", serde_json::json!({ "id": id, "body": body, "window": label }));
    // Waited in short steps: a window that reloads or goes quiet mid-call is answered
    // at once (s51: the page died of "Out of Memory" and the call hung for good).
    let load0 = inner.loads.lock().unwrap().get(&label).copied().unwrap_or(0);
    let t0 = Instant::now();
    let mut why: Option<String> = None;
    let got = if sent.is_ok() {
        loop {
            match rx.recv_timeout(Duration::from_secs(2)) {
                Ok(a) => break Some(a),
                Err(mpsc::RecvTimeoutError::Disconnected) => break None,
                Err(mpsc::RecvTimeoutError::Timeout) => {}
            }
            if t0.elapsed() >= CALL_TIMEOUT {
                break None;
            }
            if app.get_webview_window(&label).is_none() {
                why = Some(format!("Simflate's window {label} was closed while working on this call."));
                break None;
            }
            if inner.loads.lock().unwrap().get(&label).copied().unwrap_or(0) != load0 {
                why = Some(format!("Simflate's window {label} reloaded while working on this call, so it was lost. Re-read (get_state) before trying again."));
                break None;
            }
            let quiet = inner.alive.lock().unwrap().get(&label).map(|t| t.elapsed()).unwrap_or_default();
            if quiet > QUIET {
                why = Some(format!("Simflate's window {label} hasn't responded for {} s: it may have crashed (an \"Out of Memory\" page: the person presses Refresh, then reopen the file) or be stuck. The call may not have finished.", quiet.as_secs()));
                break None;
            }
        }
    } else {
        None
    };
    inner.pending.lock().unwrap().remove(&id);
    if let Some(t) = &tool {
        let _ = app.emit("ai-activity", serde_json::json!({ "phase": "end", "window": label, "tool": t }));
    }
    let Some(answer) = got else {
        // Answer with the request's id so the client isn't left hanging.
        if rid.is_null() {
            return String::new();
        }
        let message = why.unwrap_or_else(|| format!("Simflate's window {label} didn't answer (it may be reloading or busy). Try again."));
        return serde_json::json!({ "jsonrpc": "2.0", "id": rid, "error": { "code": -32603, "message": message } }).to_string();
    };
    // The window tools join the list, and the instructions say how windows work.
    if method == "tools/list" || method == "initialize" {
        if let Ok(mut v) = serde_json::from_str::<serde_json::Value>(&answer) {
            // Changes to the list are announced here (GET /mcp stream), whatever the page says.
            if let Some(t) = v.pointer_mut("/result/capabilities/tools").and_then(|t| t.as_object_mut()) {
                t.insert("listChanged".into(), true.into());
            }
            if let Some(tools) = v.pointer_mut("/result/tools").and_then(|t| t.as_array_mut()) {
                tools.extend(window_tools().as_array().unwrap().iter().cloned());
            }
            if let Some(ins) = v.pointer_mut("/result/instructions") {
                if let Some(t) = ins.as_str() {
                    *ins = format!("{t}{WINDOW_NOTE}").into();
                }
            }
            return v.to_string();
        }
    }
    answer
}

// ── stdio mode: `Simflate --mcp-stdio [port]` ──────────────────────────
// For MCP clients that start a program (Claude for desktop's config): each
// JSON-RPC line on stdin goes to the running app's local endpoint, the
// answer comes back on stdout. No window, no Node needed (session 31 test
// report). Simflate itself must be open with the AI connection on.

/// One POST to the local endpoint; the reply body (chunked or not).
fn post_local(port: u16, body: &str) -> Result<(u16, String), String> {
    let mut s = TcpStream::connect(("127.0.0.1", port)).map_err(|e| e.to_string())?;
    s.set_read_timeout(Some(CALL_TIMEOUT)).ok();
    let head = format!("POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nContent-Type: application/json\r\nAccept: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len());
    s.write_all(head.as_bytes()).and_then(|_| s.write_all(body.as_bytes())).map_err(|e| e.to_string())?;
    let mut r = BufReader::new(s);
    let mut status = String::new();
    r.read_line(&mut status).map_err(|e| e.to_string())?;
    let code: u16 = status.split_whitespace().nth(1).and_then(|c| c.parse().ok()).unwrap_or(0);
    let mut chunked = false;
    let mut len: Option<usize> = None;
    loop {
        let mut h = String::new();
        if r.read_line(&mut h).map_err(|e| e.to_string())? == 0 || h.trim().is_empty() {
            break;
        }
        let low = h.to_ascii_lowercase();
        if low.starts_with("transfer-encoding:") && low.contains("chunked") {
            chunked = true;
        } else if let Some(v) = low.strip_prefix("content-length:") {
            len = v.trim().parse().ok();
        }
    }
    let mut rest = Vec::new();
    r.read_to_end(&mut rest).map_err(|e| e.to_string())?;
    // Our server always chunks, but a filter may relabel it: decode only if it really is chunked.
    let body = if chunked { dechunk(&rest).unwrap_or(rest) } else { len.map_or(rest.clone(), |n| rest[..n.min(rest.len())].to_vec()) };
    Ok((code, String::from_utf8_lossy(&body).to_string()))
}

fn dechunk(mut b: &[u8]) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    loop {
        let end = b.windows(2).position(|w| w == b"\r\n")?;
        let n = usize::from_str_radix(std::str::from_utf8(&b[..end]).ok()?.trim().split(';').next()?, 16).ok()?;
        b = &b[end + 2..];
        if n == 0 {
            return Some(out);
        }
        out.extend_from_slice(b.get(..n)?);
        b = b.get(n + 2..)?;
    }
}

/// Run the stdio bridge until stdin closes. Returns the exit code.
pub fn stdio_bridge(port: Option<u16>) -> i32 {
    let port = port.unwrap_or(DEFAULT_PORT);
    let stdout = Arc::new(Mutex::new(std::io::stdout()));
    let say = |out: &Arc<Mutex<std::io::Stdout>>, text: &str| {
        let mut o = out.lock().unwrap();
        let _ = writeln!(o, "{}", text.trim());
        let _ = o.flush();
    };
    let mut calls = Vec::new();
    for line in std::io::stdin().lock().lines() {
        let Ok(line) = line else { break };
        if line.trim().is_empty() {
            continue;
        }
        let out = stdout.clone();
        // Each call on its own thread: a long inflate doesn't hold up a ping.
        calls.push(std::thread::spawn(move || {
            let id = serde_json::from_str::<serde_json::Value>(&line).ok().and_then(|v| v.get("id").cloned()).filter(|v| !v.is_null());
            match post_local(port, &line) {
                Ok((200, body)) if !body.trim().is_empty() => say(&out, &body),
                Ok((202, _)) => {}
                Ok((code, body)) => {
                    if let Some(id) = id {
                        say(&out, &serde_json::json!({ "jsonrpc": "2.0", "id": id, "error": { "code": -32603, "message": format!("Simflate answered {code}: {body}") } }).to_string());
                    }
                }
                Err(e) => {
                    if let Some(id) = id {
                        say(&out, &serde_json::json!({ "jsonrpc": "2.0", "id": id, "error": { "code": -32603, "message": format!("Simflate isn't answering on port {port}: open Simflate and switch on Settings (cog by File) → Allow AI control. ({e})") } }).to_string());
                    }
                }
            }
        }));
        calls.retain(|c| !c.is_finished());
    }
    // Input closed: answer what's still on its way before leaving.
    for c in calls {
        let _ = c.join();
    }
    0
}

// ── A picture of the whole window (the AI connection's screenshot "window") ──
// Windows: PrintWindow with PW_RENDERFULLCONTENT draws the window into a
// bitmap even when other windows cover it, without touching the screen or
// the mouse. Answer: u32 width, u32 height (little-endian), then RGBA rows.

#[cfg(windows)]
mod grab {
    use std::ffi::c_void;
    #[repr(C)]
    struct Rect { l: i32, t: i32, r: i32, b: i32 }
    #[repr(C)]
    struct BitmapInfoHeader { size: u32, width: i32, height: i32, planes: u16, bit_count: u16, compression: u32, size_image: u32, xppm: i32, yppm: i32, clr_used: u32, clr_important: u32 }
    #[link(name = "user32")]
    unsafe extern "system" {
        fn GetWindowRect(h: *mut c_void, r: *mut Rect) -> i32;
        fn GetDC(h: *mut c_void) -> *mut c_void;
        fn ReleaseDC(h: *mut c_void, dc: *mut c_void) -> i32;
        fn PrintWindow(h: *mut c_void, dc: *mut c_void, flags: u32) -> i32;
    }
    #[link(name = "gdi32")]
    unsafe extern "system" {
        fn CreateCompatibleDC(dc: *mut c_void) -> *mut c_void;
        fn CreateCompatibleBitmap(dc: *mut c_void, w: i32, h: i32) -> *mut c_void;
        fn SelectObject(dc: *mut c_void, o: *mut c_void) -> *mut c_void;
        fn DeleteObject(o: *mut c_void) -> i32;
        fn DeleteDC(dc: *mut c_void) -> i32;
        fn GetDIBits(dc: *mut c_void, bmp: *mut c_void, start: u32, lines: u32, bits: *mut c_void, info: *mut BitmapInfoHeader, usage: u32) -> i32;
    }

    pub fn window(hwnd: *mut c_void) -> Result<(u32, u32, Vec<u8>), String> {
        unsafe {
            let mut r = Rect { l: 0, t: 0, r: 0, b: 0 };
            if GetWindowRect(hwnd, &mut r) == 0 {
                return Err("Couldn't find the window.".into());
            }
            let (w, h) = (r.r - r.l, r.b - r.t);
            if w <= 0 || h <= 0 {
                return Err("The window is minimised.".into());
            }
            let screen = GetDC(std::ptr::null_mut());
            let dc = CreateCompatibleDC(screen);
            let bmp = CreateCompatibleBitmap(screen, w, h);
            let old = SelectObject(dc, bmp);
            // 2 = PW_RENDERFULLCONTENT: includes the web view's own drawing.
            let ok = PrintWindow(hwnd, dc, 2);
            SelectObject(dc, old);
            let mut info = BitmapInfoHeader { size: 40, width: w, height: -h, planes: 1, bit_count: 32, compression: 0, size_image: 0, xppm: 0, yppm: 0, clr_used: 0, clr_important: 0 };
            let mut px = vec![0u8; (w * h * 4) as usize];
            let lines = GetDIBits(dc, bmp, 0, h as u32, px.as_mut_ptr() as *mut c_void, &mut info, 0);
            DeleteObject(bmp);
            DeleteDC(dc);
            ReleaseDC(std::ptr::null_mut(), screen);
            if ok == 0 || lines == 0 {
                return Err("Windows couldn't draw the window.".into());
            }
            for p in px.chunks_exact_mut(4) {
                p.swap(0, 2); // BGRA -> RGBA
                p[3] = 255;
            }
            Ok((w as u32, h as u32, px))
        }
    }
}

#[tauri::command]
pub fn mcp_grab_window(window: tauri::WebviewWindow) -> Result<tauri::ipc::Response, String> {
    #[cfg(windows)]
    {
        let hwnd = window.hwnd().map_err(|e| e.to_string())?;
        let (w, h, px) = grab::window(hwnd.0 as *mut std::ffi::c_void)?;
        let mut out = Vec::with_capacity(8 + px.len());
        out.extend(w.to_le_bytes());
        out.extend(h.to_le_bytes());
        out.extend(px);
        Ok(tauri::ipc::Response::new(out))
    }
    #[cfg(not(windows))]
    {
        let _ = window;
        Err("A picture of the whole window is Windows-only for now: use board or 3d.".into())
    }
}

// ── File jobs for the tools (no dialogs) ─────────────────────────────────

/// Read an outline or project by path, as the Open dialog would: a DWG comes
/// back as DXF text, a .ai as one character per byte.
#[tauri::command]
pub async fn mcp_read_file(path: String) -> Result<String, String> {
    let p = PathBuf::from(&path);
    if !p.is_file() {
        return Err(format!("{path} isn't a file."));
    }
    super::read_any(&p)
}

/// Read any file by path as raw bytes (CAD models, .simform / .simscene,
/// HDRIs) for the AI connection's import tools. Up to 1 GB.
#[tauri::command]
pub async fn mcp_read_bytes(path: String) -> Result<tauri::ipc::Response, String> {
    let p = PathBuf::from(&path);
    if !p.is_file() {
        return Err(format!("{path} isn't a file."));
    }
    let len = std::fs::metadata(&p).map(|m| m.len()).unwrap_or(0);
    if len > 1_000_000_000 {
        return Err(format!("{path} is too big ({} MB).", len / 1_000_000));
    }
    let bytes = std::fs::read(&p).map_err(|e| format!("Could not open {path}: {e}"))?;
    Ok(tauri::ipc::Response::new(bytes))
}

#[derive(serde::Serialize)]
pub struct DirEntry {
    path: String,
    name: String,
    dir: bool,
    bytes: u64,
}

/// List a folder: its sub-folders and the files with the given endings
/// (all files if none), optionally through sub-folders too.
#[tauri::command]
pub async fn mcp_list_dir(path: String, ext: Vec<String>, recursive: bool) -> Result<Vec<DirEntry>, String> {
    let root = PathBuf::from(&path);
    if !root.is_dir() {
        return Err(format!("{path} isn't a folder."));
    }
    let ext: Vec<String> = ext.iter().map(|e| e.trim_start_matches('.').to_ascii_lowercase()).collect();
    let mut out = Vec::new();
    list(&root, &ext, recursive, &mut out, 0)?;
    Ok(out)
}

fn list(dir: &Path, ext: &[String], recursive: bool, out: &mut Vec<DirEntry>, depth: usize) -> Result<(), String> {
    let mut items: Vec<_> = std::fs::read_dir(dir).map_err(|e| format!("Could not read {}: {e}", dir.display()))?.flatten().collect();
    items.sort_by_key(|e| e.file_name());
    for e in items {
        let p = e.path();
        let meta = e.metadata().ok();
        let is_dir = meta.as_ref().is_some_and(|m| m.is_dir());
        let name = e.file_name().to_string_lossy().to_string();
        if is_dir {
            out.push(DirEntry { path: p.display().to_string(), name, dir: true, bytes: 0 });
            if recursive && depth < 8 && out.len() < 5000 {
                list(&p, ext, true, out, depth + 1)?;
            }
        } else {
            let e_ok = ext.is_empty() || p.extension().is_some_and(|x| ext.contains(&x.to_string_lossy().to_ascii_lowercase()));
            if e_ok {
                out.push(DirEntry { path: p.display().to_string(), name, dir: false, bytes: meta.map(|m| m.len()).unwrap_or(0) });
            }
        }
        if out.len() >= 5000 {
            break;
        }
    }
    Ok(())
}

/// Write a text file (an SVG drawn by the AI, an exported outline, a
/// report). Makes the folder if needed. Replaces safely.
#[tauri::command]
pub async fn mcp_write_file(path: String, text: String) -> Result<String, String> {
    let p = PathBuf::from(&path);
    if let Some(dir) = p.parent() {
        if !dir.as_os_str().is_empty() {
            std::fs::create_dir_all(dir).map_err(|e| format!("Could not make the folder {}: {e}", dir.display()))?;
        }
    }
    super::write_safely(&p, text.as_bytes())?;
    Ok(p.display().to_string())
}

/// Write bytes sent as base64 (a picture of the view, a PNG).
#[tauri::command]
pub async fn mcp_write_base64(path: String, data: String) -> Result<String, String> {
    let bytes = base64_decode(&data).ok_or("The data isn't valid base64.")?;
    let p = PathBuf::from(&path);
    if let Some(dir) = p.parent() {
        if !dir.as_os_str().is_empty() {
            std::fs::create_dir_all(dir).map_err(|e| format!("Could not make the folder {}: {e}", dir.display()))?;
        }
    }
    super::write_safely(&p, &bytes)?;
    Ok(p.display().to_string())
}

fn base64_decode(s: &str) -> Option<Vec<u8>> {
    let val = |c: u8| -> Option<u32> {
        Some(match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' | b'-' => 62,
            b'/' | b'_' => 63,
            _ => return None,
        } as u32)
    };
    let clean: Vec<u8> = s.bytes().filter(|c| !c.is_ascii_whitespace() && *c != b'=').collect();
    let mut out = Vec::with_capacity(clean.len() * 3 / 4);
    for chunk in clean.chunks(4) {
        let mut n = 0u32;
        for (i, &c) in chunk.iter().enumerate() {
            n |= val(c)? << (18 - 6 * i);
        }
        let bytes = [(n >> 16) as u8, (n >> 8) as u8, n as u8];
        out.extend_from_slice(&bytes[..chunk.len().saturating_sub(1)]);
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn chunked_reply_decodes() {
        assert_eq!(dechunk(b"5\r\nhello\r\n1\r\n!\r\n0\r\n\r\n").unwrap(), b"hello!");
        assert!(dechunk(b"{not chunked}").is_none());
    }

    #[test]
    fn base64_round() {
        assert_eq!(base64_decode("aGVsbG8=").unwrap(), b"hello");
        assert_eq!(base64_decode("aGk").unwrap(), b"hi");
        assert!(base64_decode("a$b").is_none());
    }

    #[test]
    fn window_replies_compact() {
        let r = tool_result(&1.into(), serde_json::json!({ "target": "main", "windows": [{ "window": "main" }] }), false);
        let v: serde_json::Value = serde_json::from_str(&r).unwrap();
        assert_eq!(v.pointer("/result/content/0/text").unwrap().as_str().unwrap(), r#"{"target":"main","windows":[{"window":"main"}]}"#);
    }

    #[test]
    fn tools_hash_follows_list() {
        let a = r#"{"jsonrpc":"2.0","id":1,"result":{"tools":[{"name":"a"}]}}"#;
        let a2 = r#"{"jsonrpc":"2.0","id":"other","result":{"tools":[{"name":"a"}]}}"#;
        let b = r#"{"jsonrpc":"2.0","id":1,"result":{"tools":[{"name":"a"},{"name":"b"}]}}"#;
        assert_eq!(tools_hash(a), tools_hash(a2));
        assert_ne!(tools_hash(a), tools_hash(b));
        assert!(tools_hash(r#"{"jsonrpc":"2.0","id":1,"error":{}}"#).is_none());
    }

    /// GET /mcp opens a stream; a broadcast arrives on it as one chunked event; a client
    /// that goes away is dropped. On a spare port, without the app.
    #[test]
    fn event_stream_carries_list_changed() {
        let inner = Arc::new(Inner::default());
        let stop = Arc::new(AtomicBool::new(false));
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let (i2, s2) = (inner.clone(), stop.clone());
        let server = std::thread::spawn(move || {
            let (conn, _) = listener.accept().unwrap();
            let out = conn.try_clone().unwrap();
            let mut reader = BufReader::new(conn);
            let req = read_request(&mut reader).unwrap().unwrap();
            assert_eq!((req.method.as_str(), req.path.as_str()), ("GET", "/mcp"));
            open_stream(&mut reader, out, &i2, &s2).unwrap();
        });
        let mut c = TcpStream::connect(("127.0.0.1", port)).unwrap();
        c.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        c.write_all(format!("GET /mcp HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nAccept: text/event-stream\r\n\r\n").as_bytes()).unwrap();
        let mut got = Vec::new();
        let mut buf = [0u8; 1024];
        let read_until = |c: &mut TcpStream, got: &mut Vec<u8>, buf: &mut [u8], want: &str| {
            while !String::from_utf8_lossy(got).contains(want) {
                let n = c.read(buf).unwrap();
                assert!(n > 0, "stream closed early");
                got.extend_from_slice(&buf[..n]);
            }
        };
        read_until(&mut c, &mut got, &mut buf, "simflate events");
        let head = String::from_utf8_lossy(&got).to_string();
        assert!(head.starts_with("HTTP/1.1 200 OK") && head.contains("Content-Type: text/event-stream") && head.contains("Transfer-Encoding: chunked"));
        // Registered once the head is out.
        let t0 = Instant::now();
        while inner.streams.lock().unwrap().is_empty() && t0.elapsed() < Duration::from_secs(5) {
            std::thread::sleep(Duration::from_millis(10));
        }
        broadcast(&inner, r#"{"jsonrpc":"2.0","method":"notifications/tools/list_changed"}"#);
        read_until(&mut c, &mut got, &mut buf, "list_changed\"}\n\n\r\n");
        let text = String::from_utf8_lossy(&got).to_string();
        let body = &text[text.find("\r\n\r\n").unwrap() + 4..];
        let events = String::from_utf8(dechunk(format!("{body}0\r\n\r\n").as_bytes()).unwrap()).unwrap();
        assert!(events.ends_with("event: message\ndata: {\"jsonrpc\":\"2.0\",\"method\":\"notifications/tools/list_changed\"}\n\n"), "{events}");
        drop(c);
        server.join().unwrap();
        assert!(inner.streams.lock().unwrap().is_empty());
    }

    #[test]
    fn only_local_callers() {
        let req = |h: &[(&str, &str)]| Request { method: "POST".into(), path: "/mcp".into(), headers: h.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect(), body: vec![] };
        let json = ("content-type", "application/json");
        assert!(allowed(&req(&[("host", "127.0.0.1:47830"), json]), 47830).is_ok());
        assert!(allowed(&req(&[("host", "localhost:47830"), ("origin", "http://localhost:47830"), json]), 47830).is_ok());
        assert!(allowed(&req(&[("host", "evil.example:47830"), json]), 47830).is_err());
        assert!(allowed(&req(&[("host", "127.0.0.1:47830"), ("origin", "https://evil.example"), json]), 47830).is_err());
        // Another local page (a different port) is still a web page.
        assert!(allowed(&req(&[("host", "127.0.0.1:47830"), ("origin", "http://localhost:1430"), json]), 47830).is_err());
        assert!(allowed(&req(&[("host", "127.0.0.1:47830"), ("sec-fetch-site", "cross-site"), json]), 47830).is_err());
        // A "simple" cross-site request type, no preflight: refused.
        assert!(allowed(&req(&[("host", "127.0.0.1:47830"), ("content-type", "text/plain")]), 47830).is_err());
        assert!(allowed(&req(&[("host", "127.0.0.1:47830")]), 47830).is_err());
    }
}
