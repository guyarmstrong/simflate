//! Connect an AI app to Simflate with one click (Settings → AI connection,
//! session 37, Guy): Claude Code (its `claude mcp add`, user scope) and
//! Claude for desktop (its settings file, merged, with a backup). Each row
//! in Settings shows whether that app is set up; if Connect can't do it, the
//! row says why and the text to copy by hand is still there.

use std::path::PathBuf;
use std::process::Command;

#[derive(serde::Serialize, Clone)]
pub struct AppStatus {
    /// "connected", "other" (set up, but for another copy / address), "no" (not set up), "missing" (app not found).
    state: String,
    /// Plain words for the row.
    note: String,
}

fn st(state: &str, note: impl Into<String>) -> AppStatus {
    AppStatus { state: state.into(), note: note.into() }
}

/// Run `claude …` the way a terminal would (claude.cmd from npm, or the native claude.exe), with no console window.
fn claude(args: &[&str]) -> Result<(bool, String), String> {
    #[cfg(windows)]
    let mut c = {
        use std::os::windows::process::CommandExt;
        let mut c = Command::new("cmd");
        c.arg("/C").arg("claude").args(args);
        c.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        c
    };
    #[cfg(not(windows))]
    let mut c = {
        // A GUI app on the Mac doesn't get the shell's PATH: ask a login shell.
        let mut c = Command::new("/bin/zsh");
        c.arg("-lc").arg(format!("claude {}", args.iter().map(|a| format!("'{a}'")).collect::<Vec<_>>().join(" ")));
        c
    };
    let out = c.output().map_err(|e| e.to_string())?;
    let text = format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
    let missing = text.contains("is not recognized") || text.contains("command not found") || out.status.code() == Some(127);
    if missing {
        return Err("missing".into());
    }
    Ok((out.status.success(), text))
}

fn code_status(url: &str) -> AppStatus {
    match claude(&["mcp", "get", "simflate"]) {
        Err(e) if e == "missing" => st("missing", "Claude Code isn't installed (no claude command found)"),
        Err(e) => st("missing", format!("Couldn't run Claude Code: {e}")),
        Ok((true, text)) if text.contains(url) => st("connected", "Connected"),
        Ok((true, _)) => st("other", "Set up for another address: Connect updates it"),
        Ok((false, _)) => st("no", "Not set up"),
    }
}

fn code_connect(url: &str) -> Result<AppStatus, String> {
    if let Ok((true, text)) = claude(&["mcp", "get", "simflate"]) {
        if text.contains(url) {
            return Ok(st("connected", "Connected (it already was)"));
        }
        let _ = claude(&["mcp", "remove", "simflate", "-s", "user"]);
    }
    match claude(&["mcp", "add", "--transport", "http", "-s", "user", "simflate", url]) {
        Err(e) if e == "missing" => Err("Claude Code isn't installed (no claude command found). Install it, or copy the command below into a terminal.".into()),
        Err(e) => Err(format!("Couldn't run Claude Code: {e}")),
        Ok((false, text)) => Err(format!("Claude Code said: {}", text.trim().lines().last().unwrap_or("it failed"))),
        Ok((true, _)) => {
            let s = code_status(url);
            if s.state == "connected" { Ok(st("connected", "Connected. In a Claude Code session already open, run /mcp to see it.")) } else { Err(format!("Added, but Claude Code doesn't list it ({})", s.note)) }
        }
    }
}

/// Claude for desktop's settings file (the folder exists when Claude is installed).
fn desktop_config() -> Option<PathBuf> {
    #[cfg(windows)]
    {
        // Microsoft Store install: its own copy of the roaming folder.
        if let Some(local) = std::env::var_os("LOCALAPPDATA") {
            if let Ok(rd) = std::fs::read_dir(PathBuf::from(&local).join("Packages")) {
                for e in rd.flatten() {
                    if e.file_name().to_string_lossy().starts_with("Claude_") {
                        let dir = e.path().join("LocalCache").join("Roaming").join("Claude");
                        if dir.is_dir() {
                            return Some(dir.join("claude_desktop_config.json"));
                        }
                    }
                }
            }
        }
        let dir = PathBuf::from(std::env::var_os("APPDATA")?).join("Claude");
        dir.is_dir().then(|| dir.join("claude_desktop_config.json"))
    }
    #[cfg(target_os = "macos")]
    {
        let dir = PathBuf::from(std::env::var_os("HOME")?).join("Library/Application Support/Claude");
        dir.is_dir().then(|| dir.join("claude_desktop_config.json"))
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        None
    }
}

fn exe() -> String {
    std::env::current_exe().map(|p| p.display().to_string()).unwrap_or_default()
}

fn desktop_status() -> AppStatus {
    let Some(path) = desktop_config() else { return st("missing", "Claude for desktop isn't installed (no settings folder found)") };
    let Ok(text) = std::fs::read_to_string(&path) else { return st("no", "Not set up") };
    let Ok(v) = serde_json::from_str::<serde_json::Value>(&text) else { return st("no", "Its settings file isn't valid JSON: Connect won't touch it; copy by hand") };
    match v.pointer("/mcpServers/simflate/command").and_then(|c| c.as_str()) {
        Some(c) if c == exe() => st("connected", "Connected"),
        Some(_) => st("other", "Set up for another copy of Simflate: Connect points it here"),
        None => st("no", "Not set up"),
    }
}

/// Merge Simflate into the settings file; the old file kept beside it.
fn merge_desktop(path: &PathBuf, exe: &str) -> Result<(), String> {
    let mut v: serde_json::Value = match std::fs::read_to_string(path) {
        Ok(t) if !t.trim().is_empty() => serde_json::from_str(&t).map_err(|_| "Its settings file isn't valid JSON, so it wasn't touched: copy the text below in by hand.".to_string())?,
        _ => serde_json::json!({}),
    };
    if !v.is_object() {
        return Err("Its settings file isn't a JSON object, so it wasn't touched: copy the text below in by hand.".into());
    }
    if path.exists() {
        std::fs::copy(path, path.with_extension("json.before-simflate")).map_err(|e| format!("Couldn't keep a copy of its settings file: {e}"))?;
    }
    let servers = v.as_object_mut().unwrap().entry("mcpServers").or_insert_with(|| serde_json::json!({}));
    if !servers.is_object() {
        return Err("Its \"mcpServers\" isn't an object, so the file wasn't touched: copy by hand.".into());
    }
    servers.as_object_mut().unwrap().insert("simflate".into(), serde_json::json!({ "command": exe, "args": ["--mcp-stdio"] }));
    let text = serde_json::to_string_pretty(&v).map_err(|e| e.to_string())?;
    std::fs::write(path, text).map_err(|e| format!("Couldn't write its settings file: {e}"))
}

fn desktop_connect() -> Result<AppStatus, String> {
    let path = desktop_config().ok_or("Claude for desktop isn't installed (no settings folder found). Install it, or copy the text below into its settings file.")?;
    merge_desktop(&path, &exe())?;
    Ok(st("connected", "Connected. Restart Claude for desktop (quit it from the tray) to see Simflate."))
}

/// Both apps' state (runs `claude mcp get`, a second or two).
#[tauri::command]
pub async fn ai_apps_status(url: String) -> Result<serde_json::Value, String> {
    let (code, desktop) = (code_status(&url), desktop_status());
    Ok(serde_json::json!({ "code": code, "desktop": desktop, "exe": exe() }))
}

/// Connect: "code" or "desktop". Err is a plain reason (the row shows the copy text then).
#[tauri::command]
pub async fn ai_app_connect(app: String, url: String) -> Result<AppStatus, String> {
    log::info!("AI connection: connect {app}");
    match app.as_str() {
        "code" => code_connect(&url),
        "desktop" => desktop_connect(),
        _ => Err(format!("Unknown app {app}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn merges_without_losing_other_servers() {
        let dir = std::env::temp_dir().join(format!("simflate-aiapps-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("claude_desktop_config.json");
        std::fs::write(&p, r#"{"mcpServers":{"other":{"command":"x"}},"theme":"dark"}"#).unwrap();
        merge_desktop(&p, "C:\\Simflate\\blownsim.exe").unwrap();
        let v: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(&p).unwrap()).unwrap();
        assert_eq!(v["mcpServers"]["other"]["command"], "x");
        assert_eq!(v["mcpServers"]["simflate"]["args"][0], "--mcp-stdio");
        assert_eq!(v["theme"], "dark");
        assert!(p.with_extension("json.before-simflate").exists());
        // Bad JSON is left alone.
        std::fs::write(&p, "{ not json").unwrap();
        assert!(merge_desktop(&p, "y").is_err());
        assert_eq!(std::fs::read_to_string(&p).unwrap(), "{ not json");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
