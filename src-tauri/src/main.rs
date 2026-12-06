// Prevent a console window on Windows release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    if let Some(code) = muesli_lib::mcp::maybe_run() {
        std::process::exit(code);
    }
    muesli_lib::run()
}
