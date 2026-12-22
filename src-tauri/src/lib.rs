//! Simflate desktop shell. The interface (ui/) runs inside this window.
//! Native jobs live here: the Fast / Steel solvers on several cores
//! (native.rs; the browser version runs them as WebAssembly), saving exports
//! through a proper "Save as…" dialog, the Reference solver (OpenCourant,
//! run offline: see reference.rs), and the graphics-card choice (gpu.rs).

mod clip;
mod crash;
mod diag;
mod fonts;
mod gpu;
mod macmenu;
mod aiapps;
mod mcp;
mod native;
mod probe;
mod reference;
mod sketchup;
mod skp_copy;
mod skp_model;
mod skp_write;

use std::path::PathBuf;

use tauri_plugin_dialog::DialogExt;

/// Where the next export's Save dialog opens (session 48: the last export
/// folder of this project, else the project's own folder; set by the UI).
static EXPORT_DIR: std::sync::Mutex<Option<String>> = std::sync::Mutex::new(None);

#[tauri::command]
fn set_export_dir(dir: Option<String>) {
    *EXPORT_DIR.lock().unwrap() = dir;
}

fn ask_path(app: &tauri::AppHandle, name: &str) -> Option<PathBuf> {
    let ext = name.rsplit('.').next().unwrap_or("").to_string();
    let mut dialog = app.dialog().file().set_file_name(name);
    if let Some(d) = EXPORT_DIR.lock().unwrap().clone().filter(|d| std::path::Path::new(d).is_dir()) {
        dialog = dialog.set_directory(d);
    }
    if !ext.is_empty() {
        dialog = dialog.add_filter(ext.to_uppercase(), &[ext.as_str()]);
    }
    dialog.blocking_save_file().and_then(|p| p.into_path().ok())
}

/// Write a file so that a failed save (disk full, a sync program holding it,
/// the app closing) never leaves a half-written file: write a temporary copy
/// beside it, then swap it in. The old file stays intact until the swap.
fn write_safely(path: &std::path::Path, data: &[u8]) -> Result<(), String> {
    use std::io::Write;
    let fail = |e: std::io::Error| format!("Could not save {}: {e}", path.display());
    let mut tmp = path.as_os_str().to_owned();
    tmp.push(".saving");
    let tmp = PathBuf::from(tmp);
    let written = (|| {
        let mut f = std::fs::File::create(&tmp)?;
        f.write_all(data)?;
        f.sync_all()
    })();
    if let Err(e) = written.and_then(|_| std::fs::rename(&tmp, path)) {
        let _ = std::fs::remove_file(&tmp);
        return Err(fail(e));
    }
    Ok(())
}

/// Ask where to save, then write the bytes. Returns the chosen path, or None if cancelled.
#[tauri::command]
async fn save_file(app: tauri::AppHandle, name: String, data: Vec<u8>) -> Result<Option<String>, String> {
    let Some(path) = ask_path(&app, &name) else { return Ok(None) };
    write_safely(&path, &data)?;
    Ok(Some(path.display().to_string()))
}

/// The files of a bundle, sent as raw bytes (a big OBJ sent as a JSON list of
/// numbers took about 1 GB of memory): u32 count, then for each file u32
/// name length, the name (UTF-8), u32 data length, the data. Little-endian.
fn unpack_bundle(body: &[u8]) -> Result<Vec<(String, Vec<u8>)>, String> {
    let bad = || "The export arrived damaged, please try again.".to_string();
    let mut at = 0usize;
    let u32_at = |at: &mut usize| -> Result<usize, String> {
        let b = body.get(*at..*at + 4).ok_or_else(bad)?;
        *at += 4;
        Ok(u32::from_le_bytes([b[0], b[1], b[2], b[3]]) as usize)
    };
    let count = u32_at(&mut at)?;
    let mut files = Vec::with_capacity(count.min(64));
    for _ in 0..count {
        let n = u32_at(&mut at)?;
        let name = String::from_utf8(body.get(at..at + n).ok_or_else(bad)?.to_vec()).map_err(|_| bad())?;
        at += n;
        let n = u32_at(&mut at)?;
        let data = body.get(at..at + n).ok_or_else(bad)?.to_vec();
        at += n;
        files.push((name, data));
    }
    Ok(files)
}

/// Save several files side by side (e.g. .obj + .mtl + .json): ask once for
/// the main file, the others go next to it with the same base name. The
/// request body is the raw bundle (`unpack_bundle`).
#[tauri::command]
async fn save_bundle(app: tauri::AppHandle, request: tauri::ipc::Request<'_>) -> Result<Option<String>, String> {
    let files = match request.body() {
        tauri::ipc::InvokeBody::Raw(b) => unpack_bundle(b)?,
        _ => return Err("The export arrived in the wrong form, please try again.".into()),
    };
    let Some((first_name, _)) = files.first() else { return Ok(None) };
    let Some(main) = ask_path(&app, first_name) else { return Ok(None) };
    let dir = main.parent().map(PathBuf::from).unwrap_or_default();
    let base = main.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_else(|| "simflate".into());
    let orig_base = first_name.rsplit_once('.').map(|(b, _)| b.to_string()).unwrap_or_default();
    for (i, (name, data)) in files.iter().enumerate() {
        // The others keep their own ending ("-normal.png", ".mtl") after the chosen name.
        let path = if i == 0 {
            main.clone()
        } else {
            match name.strip_prefix(orig_base.as_str()) {
                Some(rest) if !orig_base.is_empty() => dir.join(format!("{base}{rest}")),
                _ => dir.join(name),
            }
        };
        // Keep cross-references (mtllib, texture maps) pointing at the renamed files.
        let text = name.ends_with(".obj") || name.ends_with(".mtl") || name.ends_with(".dae");
        let bytes = if text && base != orig_base && !orig_base.is_empty() {
            let s = String::from_utf8_lossy(data).replace(&format!(" {orig_base}"), &format!(" {base}"));
            // COLLADA names its texture as <init_from>name-colour.png</init_from>.
            s.replace(&format!(">{orig_base}-"), &format!(">{base}-")).into_bytes()
        } else {
            data.clone()
        };
        write_safely(&path, &bytes)?;
    }
    Ok(Some(main.display().to_string()))
}

/// Save a project. With a known path (plain Save) it writes straight there;
/// otherwise it asks where. Returns the path, or None if cancelled.
#[tauri::command]
async fn save_project(app: tauri::AppHandle, path: Option<String>, name: String, text: String, dir: Option<String>) -> Result<Option<String>, String> {
    let path = match path {
        Some(p) => PathBuf::from(p),
        None => {
            let mut dialog = app.dialog().file().set_file_name(&name).add_filter("Simflate project", &["simflate"]);
            if let Some(d) = dir.filter(|d| std::path::Path::new(d).is_dir()) {
                dialog = dialog.set_directory(d);
            }
            // Windows' own dialog asks before replacing an existing file.
            let picked = dialog
                .blocking_save_file()
                .and_then(|p| p.into_path().ok());
            let Some(p) = picked else { return Ok(None) };
            p
        }
    };
    write_safely(&path, text.as_bytes())?;
    Ok(Some(path.display().to_string()))
}

/// Read a text file. Older DXFs (AutoCAD before 2007, many CAM programs) are
/// in the Windows code page, not UTF-8 — a ° or Ø in them made the whole
/// import fail; those bytes are read as Windows-1252 instead.
fn read_text(path: &std::path::Path) -> std::io::Result<String> {
    let bytes = std::fs::read(path)?;
    match String::from_utf8(bytes) {
        Ok(s) => Ok(s),
        Err(e) => Ok(e.into_bytes().iter().map(|&b| cp1252(b)).collect()),
    }
}

fn cp1252(b: u8) -> char {
    const HIGH: [char; 32] = [
        '€', '\u{81}', '‚', 'ƒ', '„', '…', '†', '‡', 'ˆ', '‰', 'Š', '‹', 'Œ', '\u{8d}', 'Ž', '\u{8f}',
        '\u{90}', '‘', '’', '“', '”', '•', '–', '—', '˜', '™', 'š', '›', 'œ', '\u{9d}', 'ž', 'Ÿ',
    ];
    if (0x80..0xa0).contains(&b) {
        HIGH[(b - 0x80) as usize]
    } else {
        b as char
    }
}

/// Ask for a project (or an outline to import) and read it.
/// Returns (path, contents), or None if cancelled.
#[tauri::command]
async fn open_file(app: tauri::AppHandle, project: bool) -> Result<Option<(String, String)>, String> {
    let mut dialog = app.dialog().file();
    // Session 48: Open starts from any Simflate file; Import takes everything.
    dialog = if project {
        dialog
            .add_filter("Simflate files (.simflate, .simform, .simscene)", &["simflate", "blownsim", "simform", "simscene"])
            .add_filter("Outline (DXF / DWG / SVG / AI)", &["dxf", "dwg", "svg", "ai"])
    } else {
        dialog
            .add_filter("Everything Simflate can import", &["dxf", "dwg", "svg", "ai", "simflate", "blownsim", "simform", "simscene"])
            .add_filter("Outline (DXF / DWG / SVG / AI)", &["dxf", "dwg", "svg", "ai"])
            .add_filter("Simflate files (.simflate, .simform, .simscene)", &["simflate", "blownsim", "simform", "simscene"])
    };
    let Some(path) = dialog.blocking_pick_file().and_then(|p| p.into_path().ok()) else { return Ok(None) };
    let text = read_any(&path)?;
    Ok(Some((path.display().to_string(), text)))
}

/// Import several at once (s64, Guy: "select all in the file picker and import
/// them all at once"): every file picked, with its text. Unreadable ones are
/// skipped with a note in place of the text.
#[tauri::command]
async fn open_files(app: tauri::AppHandle) -> Result<Vec<(String, Result<String, String>)>, String> {
    let dialog = app
        .dialog()
        .file()
        .add_filter("Everything Simflate can import", &["dxf", "dwg", "svg", "ai", "simflate", "blownsim", "simform", "simscene"])
        .add_filter("Outline (DXF / DWG / SVG / AI)", &["dxf", "dwg", "svg", "ai"])
        .add_filter("Simflate files (.simflate, .simform, .simscene)", &["simflate", "blownsim", "simform", "simscene"]);
    let Some(paths) = dialog.blocking_pick_files() else { return Ok(Vec::new()) };
    Ok(paths
        .into_iter()
        .filter_map(|p| p.into_path().ok())
        .map(|path| (path.display().to_string(), read_any(&path)))
        .collect())
}

/// Session 48: the standard "save changes?" question, asked BEFORE anything
/// changes (window.confirm in the webview doesn't wait, so New / Open went
/// ahead whatever was pressed). "save", "discard" or "cancel".
#[tauri::command]
async fn ask_save_changes(app: tauri::AppHandle, file: String, action: String) -> String {
    use tauri_plugin_dialog::{MessageDialogButtons, MessageDialogKind, MessageDialogResult};
    let answer = app
        .dialog()
        .message(format!("Do you want to save the changes to “{file}” before {action}?\n\nIf you don't save, your changes will be lost."))
        .title("Simflate")
        .kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::YesNoCancelCustom("Save".into(), "Don't Save".into(), "Cancel".into()))
        .blocking_show_with_result();
    match answer {
        MessageDialogResult::Yes => "save",
        MessageDialogResult::No => "discard",
        MessageDialogResult::Custom(s) if s == "Save" => "save",
        MessageDialogResult::Custom(s) if s == "Don't Save" => "discard",
        _ => "cancel",
    }
    .into()
}

/// A project or outline's text, as the UI reads it: a DWG comes back as the
/// DXF it converts to; a .ai as one character per byte.
fn read_any(path: &std::path::Path) -> Result<String, String> {
    let text = if path.extension().is_some_and(|e| e.eq_ignore_ascii_case("dwg")) {
        let bytes = std::fs::read(path).map_err(|e| format!("Could not open {}: {e}", path.display()))?;
        blown_dwg::dwg_to_dxf(&bytes).map_err(|e| format!("Could not read this DWG file: {e}"))?
    } else if path.extension().is_some_and(|e| e.eq_ignore_ascii_case("ai")) {
        // Binary: one character per byte, as the UI's importer expects.
        std::fs::read(path).map_err(|e| format!("Could not open {}: {e}", path.display()))?.iter().map(|&b| b as char).collect()
    } else {
        read_text(path).map_err(|e| format!("Could not open {}: {e}", path.display()))?
    };
    Ok(text)
}

/// A DWG dropped on the window (raw bytes) → the DXF it converts to.
#[tauri::command]
async fn dwg_to_dxf(request: tauri::ipc::Request<'_>) -> Result<String, String> {
    match request.body() {
        tauri::ipc::InvokeBody::Raw(b) => blown_dwg::dwg_to_dxf(b).map_err(|e| format!("Could not read this DWG file: {e}")),
        _ => Err("The DWG arrived in the wrong form, please try again.".into()),
    }
}

/// Read a project from the Recent list. Only project files (.simflate, older .blownsim).
#[tauri::command]
async fn read_project(path: String) -> Result<String, String> {
    let p = PathBuf::from(&path);
    if !p.extension().is_some_and(|e| e.eq_ignore_ascii_case("simflate") || e.eq_ignore_ascii_case("blownsim")) {
        return Err("Only Simflate projects can be opened from the Recent list.".into());
    }
    if !p.is_file() {
        return Err(format!("{} isn't there any more, it may have been moved or renamed.", p.display()));
    }
    read_text(&p).map_err(|e| format!("Could not open {}: {e}", p.display()))
}

/// Open a web page in the system browser (the info bubbles' links). https only.
#[tauri::command]
fn open_url(url: String) -> Result<(), String> {
    if !url.starts_with("https://") || url.contains(['"', ' ', '&', '|', '^', '<', '>']) {
        return Err("Only plain https links can be opened.".into());
    }
    #[cfg(windows)]
    let r = std::process::Command::new("rundll32").args(["url.dll,FileProtocolHandler", &url]).spawn();
    #[cfg(target_os = "macos")]
    let r = std::process::Command::new("open").arg(&url).spawn();
    #[cfg(not(any(windows, target_os = "macos")))]
    let r = std::process::Command::new("xdg-open").arg(&url).spawn();
    r.map(|_| ()).map_err(|e| e.to_string())
}

/// `--mcp-stdio [port]`: run as the AI connection's stdio bridge (no window).
pub fn mcp_stdio_from_args() -> Option<i32> {
    let args: Vec<String> = std::env::args().collect();
    let i = args.iter().position(|a| a == "--mcp-stdio")?;
    Some(mcp::stdio_bridge(args.get(i + 1).and_then(|p| p.parse().ok())))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    crash::install();
    gpu::apply_choice();
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(reference::RefState::default())
        .manage(native::NativeState::default())
        .manage(mcp::McpState::default())
        .setup(|app| {
            crash::set_app(app.handle().clone());
            probe::start();
            mcp::start_from_env(app.handle());
            macmenu::install(app.handle())?;
            if cfg!(debug_assertions) {
                app.handle().plugin(tauri_plugin_log::Builder::default().level(log::LevelFilter::Info).build())?;
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            ask_save_changes,
            set_export_dir,
            save_file,
            save_bundle,
            save_project,
            open_file,
            open_files,
            dwg_to_dxf,
            diag::diagnostics,
            diag::diag_read,
            diag::diag_save_report,
            diag::diag_open_folder,
            read_project,
            open_url,
            clip::clipboard_read,
            clip::clipboard_write,
            sketchup::sketchup_available,
            sketchup::sketchup_paste,
            sketchup::sketchup_read,
            sketchup::sketchup_ready,
            skp_model::sketchup_model,
            skp_write::sketchup_build,
            skp_copy::solids_copy,
            skp_copy::skp_clip_put,
            sketchup::sketchup_clip_skp,
            skp_copy::solids_skp,
            fonts::list_fonts,
            fonts::text_outline,
            reference::reference_check,
            reference::reference_start,
            reference::reference_prepare,
            reference::reference_stop,
            reference::reference_retarget,
            native::native_start,
            native::native_stop,
            native::native_pause,
            native::native_raise,
            native::native_ack,
            gpu::gpu_get,
            gpu::gpu_set,
            mcp::mcp_set,
            mcp::mcp_status,
            mcp::mcp_ready,
            mcp::mcp_alive,
            mcp::ai_pause,
            mcp::ai_state,
            aiapps::ai_apps_status,
            aiapps::ai_app_connect,
            mcp::mcp_grab_window,
            mcp::mcp_reply,
            mcp::mcp_read_file,
            mcp::mcp_read_bytes,
            mcp::mcp_list_dir,
            mcp::mcp_write_file,
            mcp::mcp_write_base64,
            macmenu::mac_menu_set
        ])
        .build(tauri::generate_context!())
        .expect("error while starting Simflate")
        .run(|app, event| {
            // A Reference run doesn't outlive the app (its engines would
            // keep running and clash with the next run).
            if let tauri::RunEvent::Exit = event {
                blown_ref::stop_all();
            }
            // Closing the person's own window closes the app, AI windows too
            // (they'd otherwise keep it running unseen; session 37).
            if let tauri::RunEvent::WindowEvent { label, event: tauri::WindowEvent::Destroyed, .. } = &event {
                if label == "main" {
                    app.exit(0);
                }
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn old_windows_text_still_reads() {
        let dir = std::env::temp_dir().join("simflate-read-test");
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("old.dxf");
        // "Ø 50 °" in Windows-1252, as AutoCAD 2004 writes it.
        std::fs::write(&p, [0xd8, b' ', b'5', b'0', b' ', 0xb0, b' ', 0x80]).unwrap();
        assert_eq!(read_text(&p).unwrap(), "Ø 50 ° €");
        std::fs::write(&p, "Ø UTF-8").unwrap();
        assert_eq!(read_text(&p).unwrap(), "Ø UTF-8");
    }

    #[test]
    fn safe_write_replaces_and_leaves_no_temp() {
        let dir = std::env::temp_dir().join("simflate-write-test");
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("a.simflate");
        write_safely(&p, b"first").unwrap();
        write_safely(&p, b"second").unwrap();
        assert_eq!(std::fs::read(&p).unwrap(), b"second");
        assert!(!dir.join("a.simflate.saving").exists());
        // A folder that isn't there: an error, nothing written.
        assert!(write_safely(&dir.join("missing").join("b.simflate"), b"x").is_err());
    }

    #[test]
    fn bundle_unpacks_and_rejects_damage() {
        let mut b = Vec::new();
        b.extend(2u32.to_le_bytes());
        for (name, data) in [("x.obj", &b"v 1 2 3"[..]), ("x.mtl", &b""[..])] {
            b.extend((name.len() as u32).to_le_bytes());
            b.extend(name.as_bytes());
            b.extend((data.len() as u32).to_le_bytes());
            b.extend(data);
        }
        let files = unpack_bundle(&b).unwrap();
        assert_eq!(files, vec![("x.obj".to_string(), b"v 1 2 3".to_vec()), ("x.mtl".to_string(), vec![])]);
        assert!(unpack_bundle(&b[..b.len() - 3]).is_err());
        assert!(unpack_bundle(&[]).is_err());
    }
}
