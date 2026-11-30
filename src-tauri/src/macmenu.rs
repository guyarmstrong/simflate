//! The macOS menu bar (Apple's Human Interface Guidelines): Simflate, File,
//! Edit, Window, Help. Windows and Linux keep the menus inside the window.
//!
//! The UI owns the File and Edit items (ui/src/ui/macMenu.ts sends them with
//! `mac_menu_set` whenever they change: recent projects, what's enabled), so
//! the in-window menus and this one run the same code. A click (or its Cmd
//! shortcut) comes back to the UI as a "menu" event carrying the item's id.
//!
//! Shortcuts don't fire twice: the webview sees a Cmd key first and only an
//! unhandled one reaches the menu (wry's WryWebViewParent::keyDown), so a key
//! the app's own handler takes never also runs the menu item.
//!
//! The code builds on every platform (so `cargo check` on Windows checks it);
//! only macOS uses it.

use serde::Deserialize;
use tauri::menu::{CheckMenuItem, IsMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{AppHandle, Emitter, Runtime};

/// Ids of the UI's items carry this prefix; the menu event hands the rest on.
const UI: &str = "ui:";

#[derive(Deserialize, Default)]
#[serde(default)]
pub struct Item {
    /// Empty: a separator.
    id: String,
    label: String,
    /// e.g. "Cmd+Shift+S".
    accel: Option<String>,
    disabled: bool,
    /// Some: a tick item.
    checked: Option<bool>,
    /// Some: a submenu with these items.
    items: Option<Vec<Item>>,
    /// "cut", "copy", "paste", "select_all": macOS's own item, so text fields work.
    native: Option<String>,
}

#[derive(Deserialize, Default)]
#[serde(default)]
pub struct Spec {
    file: Vec<Item>,
    edit: Vec<Item>,
}

type Built<R> = Box<dyn IsMenuItem<R>>;

fn build_items<R: Runtime>(app: &AppHandle<R>, items: &[Item]) -> tauri::Result<Vec<Built<R>>> {
    let mut out: Vec<Built<R>> = Vec::new();
    for it in items {
        if let Some(kind) = &it.native {
            out.push(Box::new(match kind.as_str() {
                "cut" => PredefinedMenuItem::cut(app, None)?,
                "copy" => PredefinedMenuItem::copy(app, None)?,
                "paste" => PredefinedMenuItem::paste(app, None)?,
                "select_all" => PredefinedMenuItem::select_all(app, None)?,
                _ => continue,
            }));
        } else if let Some(sub) = &it.items {
            let built = build_items(app, sub)?;
            let refs: Vec<&dyn IsMenuItem<R>> = built.iter().map(|b| b.as_ref()).collect();
            out.push(Box::new(Submenu::with_items(app, &it.label, !it.disabled, &refs)?));
        } else if it.id.is_empty() {
            out.push(Box::new(PredefinedMenuItem::separator(app)?));
        } else if let Some(on) = it.checked {
            out.push(Box::new(CheckMenuItem::with_id(app, format!("{UI}{}", it.id), &it.label, !it.disabled, on, it.accel.as_deref())?));
        } else {
            out.push(Box::new(MenuItem::with_id(app, format!("{UI}{}", it.id), &it.label, !it.disabled, it.accel.as_deref())?));
        }
    }
    Ok(out)
}

fn submenu<R: Runtime>(app: &AppHandle<R>, title: &str, items: &[Built<R>]) -> tauri::Result<Submenu<R>> {
    let refs: Vec<&dyn IsMenuItem<R>> = items.iter().map(|b| b.as_ref()).collect();
    Submenu::with_items(app, title, true, &refs)
}

/// The whole menu bar, from the UI's File and Edit items.
pub fn build<R: Runtime>(app: &AppHandle<R>, spec: &Spec) -> tauri::Result<Menu<R>> {
    let sep = || PredefinedMenuItem::separator(app);
    let custom = |id: &str, label: &str, accel: Option<&str>| MenuItem::with_id(app, format!("{UI}{id}"), label, true, accel);
    let app_menu = Submenu::with_items(
        app,
        "Simflate",
        true,
        &[
            &custom("about", "About Simflate", None)?,
            &sep()?,
            &custom("settings", "Settings…", Some("Cmd+,"))?,
            &sep()?,
            &PredefinedMenuItem::services(app, None)?,
            &sep()?,
            &PredefinedMenuItem::hide(app, Some("Hide Simflate"))?,
            &PredefinedMenuItem::hide_others(app, None)?,
            &PredefinedMenuItem::show_all(app, None)?,
            &sep()?,
            &PredefinedMenuItem::quit(app, Some("Quit Simflate"))?,
        ],
    )?;
    let file = submenu(app, "File", &build_items(app, &spec.file)?)?;
    let edit = submenu(app, "Edit", &build_items(app, &spec.edit)?)?;
    let window = Submenu::with_items(app, "Window", true, &[&PredefinedMenuItem::minimize(app, None)?, &PredefinedMenuItem::maximize(app, Some("Zoom"))?])?;
    let help = Submenu::with_items(app, "Help", true, &[&custom("help", "About and Diagnostics…", None)?])?;
    #[cfg(target_os = "macos")]
    {
        window.set_as_windows_menu_for_nsapp()?;
        help.set_as_help_menu_for_nsapp()?;
    }
    Menu::with_items(app, &[&app_menu, &file, &edit, &window, &help])
}

/// Before the UI has sent its items: Edit's text items, so fields work at once.
fn starting_spec() -> Spec {
    let native = |k: &str| Item { native: Some(k.into()), ..Default::default() };
    Spec { file: vec![], edit: vec![native("cut"), native("copy"), native("paste"), native("select_all")] }
}

/// Setup: the starting menu and the event that hands clicks to the UI (macOS only).
pub fn install<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    if !cfg!(target_os = "macos") {
        return Ok(());
    }
    app.set_menu(build(app, &starting_spec())?)?;
    app.on_menu_event(|app, event| {
        if let Some(id) = event.id().0.strip_prefix(UI) {
            let _ = app.emit_to("main", "menu", id.to_string());
        }
    });
    Ok(())
}

/// The UI's File and Edit items changed: rebuild the menu bar. Only the
/// person's own window ("main") sets it; elsewhere it does nothing.
#[tauri::command]
pub fn mac_menu_set(app: AppHandle, window: tauri::Window, spec: Spec) -> Result<(), String> {
    if !cfg!(target_os = "macos") || window.label() != "main" {
        return Ok(());
    }
    let menu = build(&app, &spec).map_err(|e| e.to_string())?;
    app.set_menu(menu).map_err(|e| e.to_string())?;
    Ok(())
}
