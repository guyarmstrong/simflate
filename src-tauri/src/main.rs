// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
  // AI connection's stdio bridge for Claude for desktop: no window.
  if let Some(code) = blownsim_lib::mcp_stdio_from_args() {
    std::process::exit(code);
  }
  blownsim_lib::run();
}
