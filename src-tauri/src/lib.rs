mod acp;
mod analytics;
mod audio;
mod backup;
mod calendar;
mod chat;
mod commands;
mod detect;
mod diarize;
mod error;
mod export;
pub mod mcp;
mod menu;
mod permissions;
mod recipes;
mod semantic;
mod settings;
mod store;
mod stt;
mod summary;

use std::sync::Mutex;

use tauri::tray::TrayIconBuilder;
use tauri::{Emitter, Manager};

use commands::AppState;
use store::Store;

pub fn run() {
    tauri::Builder::default()
        // Registered first so a second launch forwards to this instance.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_main(app);
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .setup(|app| {
            let data_dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&data_dir)?;
            migrate_data_dir(&data_dir);

            let store = Store::open(&data_dir.join("muesli.db"))?;
            let semantic = semantic::Semantic::new(&data_dir);

            let settings_path = data_dir.join("settings.json");
            let settings = settings::load_with_secrets(&settings_path);

            let meetings_root = data_dir.join("meetings");
            let models_root = data_dir.join("models");
            std::fs::create_dir_all(&meetings_root)?;

            let menu = menu::build(app.handle())?;
            app.set_menu(menu)?;
            app.on_menu_event(|app, event| {
                let id = event.id().as_ref().to_string();
                let _ = app.emit("menu", id);
            });
            install_tray(app.handle())?;

            app.manage(AppState {
                store: Mutex::new(store),
                recorder: Mutex::new(None),
                active: Mutex::new(None),
                settings: Mutex::new(settings),
                semantic,
                settings_path,
                models_root,
                meetings_root,
            });

            // Mix any recording a crash left behind, off the setup thread: a
            // long meeting must not delay the first paint. The store lock is
            // taken only for the short reads and writes, never during the mix.
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                let state = handle.state::<AppState>();
                let unfinished = state
                    .store
                    .lock()
                    .ok()
                    .and_then(|store| store.unfinished().ok())
                    .unwrap_or_default();
                let mut finished = Vec::new();
                for id in unfinished {
                    let dir = state
                        .store
                        .lock()
                        .ok()
                        .and_then(|store| store.meeting_dir(&id).ok().flatten());
                    let recovered =
                        dir.map(|dir| audio::recorder::recover(std::path::Path::new(&dir)));
                    let Ok(store) = state.store.lock() else {
                        continue;
                    };
                    match recovered {
                        Some(Ok(samples)) if samples > 0 => {
                            let duration = (samples * 1000 / 16_000) as i64;
                            let _ = store.finish_recovered(&id, duration);
                            finished.push(id);
                        }
                        _ => {
                            let _ =
                                store.set_error(&id, "The app closed before this step finished");
                        }
                    }
                }
                if !finished.is_empty() {
                    let _ = handle.emit("meetings:changed", ());
                    // A crash-recovered meeting should still get its notes.
                    for id in finished {
                        commands::auto_finish(handle.clone(), id, &state);
                    }
                }
            });
            Ok(())
        })
        .on_window_event(|window, event| {
            // The panel closes like a menu: losing focus dismisses it.
            menu::on_window_event(window, event);
            // The tray keeps the app reachable after the window is closed.
            #[cfg(target_os = "macos")]
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == menu::PANEL_ID {
                    return;
                }
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_settings,
            commands::save_settings,
            commands::permissions,
            commands::open_screen_recording_settings,
            commands::open_calendar_settings,
            commands::open_internet_accounts,
            commands::calendar_calendars,
            commands::detect_meeting,
            commands::list_meetings,
            commands::list_folders,
            commands::create_folder,
            commands::set_folder_color,
            commands::move_folder,
            commands::reorder_folders,
            commands::rename_folder,
            commands::set_folder_parent,
            commands::delete_folder,
            commands::set_meeting_folder,
            commands::get_meeting,
            commands::dashboard_stats,
            commands::recording_status,
            commands::start_recording,
            commands::stop_recording,
            commands::transcribe,
            commands::summarize,
            commands::enhance_notes,
            commands::export_note_html,
            commands::export_meeting_html,
            commands::set_meeting_notes,
            commands::set_speakers,
            commands::list_recipes,
            commands::save_recipe,
            commands::delete_recipe,
            commands::chat,
            commands::chat_stream,
            commands::cancel_chat,
            commands::index_semantics,
            commands::semantic_progress,
            commands::chat_history,
            commands::chat_truncate,
            commands::chat_conversations,
            commands::rename_chat_conversation,
            commands::pin_chat_conversation,
            commands::set_chat_folder,
            commands::delete_chat_conversation,
            commands::create_calendar_event,
            commands::update_calendar_event,
            commands::delete_calendar_event,
            commands::calendar_status,
            commands::request_calendar_access,
            commands::upcoming_events,
            commands::draft_email,
            commands::delete_meeting,
            commands::list_microphones,
            commands::rename_meeting,
            commands::set_item_done,
            commands::recover_meeting,
            commands::export_meeting,
            commands::save_text,
            commands::models_status,
            commands::languages,
            commands::app_version,
            commands::open_url,
            commands::check_update,
            commands::models_root_path,
            commands::install_model,
            commands::uninstall_model,
            commands::asr_market,
            commands::downloaded_market_models,
            commands::download_market_model,
            commands::remove_market_model,
            commands::pause_market_download,
            commands::resume_market_download,
            commands::pause_model_install,
            commands::resume_model_install,
            commands::ollama_status,
            commands::ai_models,
            commands::ai_models_for,
            commands::ai_catalog,
            commands::installed_agents,
            commands::platform,
            commands::test_ai,
            commands::list_notes,
            commands::save_note,
            commands::rename_note,
            commands::pin_note,
            commands::set_note_folder,
            commands::delete_note,
            commands::meeting_markdown,
            commands::meeting_audio,
            commands::note_markdown,
            commands::backup_folders,
            commands::backup_now,
            commands::restore_backup,
            commands::hide_panel,
            commands::panel_command,
        ])
        .run(tauri::generate_context!())
        .expect("Muesli failed to start");
}

fn install_tray(app: &tauri::AppHandle) -> tauri::Result<()> {
    let menu = menu::tray_menu(app, false)?;
    TrayIconBuilder::with_id(menu::TRAY_ID)
        .icon_templated(tauri::image::Image::from_bytes(include_bytes!(
            "../icons/tray-template.png"
        ))?)
        .tooltip("Muesli")
        .menu(&menu)
        // Right click opens the menu. Left click opens the popover panel, which
        // is the same actions plus live status and recent meetings.
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "tray-open" => show_main(app),
            "tray-quit" => app.exit(0),
            id => {
                show_main(app);
                let _ = app.emit("menu", id.to_string());
            }
        })
        .on_tray_icon_event(menu::on_tray_event)
        .build(app)?;
    Ok(())
}

/// One system notification. A missing permission is not an error: the in-app
/// indicator already reports the same state.
fn notify(app: &tauri::AppHandle, title: &str, body: &str) {
    use tauri_plugin_notification::NotificationExt;
    let _ = app.notification().builder().title(title).body(body).show();
}

fn show_main(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.set_focus();
    }
}

/// Support folder the app used before the rename. Kept out of the UI strings.
const OLD_SUPPORT_DIR: &str = concat!("com.", "meetscribe", ".app");

/// Move the old support folder once so recordings and settings survive the
/// rename. Runs on every launch and does nothing after the first move.
fn migrate_data_dir(current: &std::path::Path) {
    let Some(parent) = current.parent() else {
        return;
    };
    let old = parent.join(OLD_SUPPORT_DIR);
    if !old.is_dir() {
        return;
    }
    for name in ["meetscribe.db", "meetscribe.db-wal", "meetscribe.db-shm"] {
        let from = old.join(name);
        if from.is_file() {
            let _ = std::fs::rename(&from, current.join(name.replace("meetscribe", "muesli")));
        }
    }
    let settings = old.join("settings.json");
    if settings.is_file() {
        let _ = std::fs::rename(&settings, current.join("settings.json"));
    }
    let meetings = old.join("meetings");
    if meetings.is_dir() {
        let target = current.join("meetings");
        let _ = std::fs::create_dir_all(&target);
        if let Ok(entries) = std::fs::read_dir(&meetings) {
            for entry in entries.flatten() {
                let _ = std::fs::rename(entry.path(), target.join(entry.file_name()));
            }
        }
    }
    let _ = std::fs::remove_dir(&old);
}
