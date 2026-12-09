//! Native menu bar, tray menu, and the tray popover panel.
//!
//! The menu stays for right click and for keyboards. A left click opens a small
//! always-on-top window with the same actions, because a native menu cannot show
//! a live status, recent meetings, or anything richer than plain text.
//!
//! Menu items emit ids to the webview, so the same handlers serve the menu, the
//! keyboard, and the command palette. Accelerators are registered with macOS, so
//! they work even when focus sits in the webview.

use tauri::menu::{
    Menu, MenuBuilder, MenuItem, MenuItemBuilder, PredefinedMenuItem, SubmenuBuilder,
};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconEvent};
use tauri::{
    AppHandle, Emitter, LogicalSize, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder, Wry,
};

/// Tray id shared with the app setup.
pub const TRAY_ID: &str = "muesli-tray";

/// Tray menu. Stop is only enabled while a recording runs.
pub fn tray_menu(app: &AppHandle, recording: bool) -> tauri::Result<Menu<Wry>> {
    let stop = MenuItem::with_id(
        app,
        "stop-recording",
        "Stop Recording",
        recording,
        None::<&str>,
    )?;
    MenuBuilder::new(app)
        .text("tray-open", "Open Muesli")
        .text("panel", "Quick Panel")
        .separator()
        .text("new-recording", "New Recording")
        .item(&stop)
        .text("settings", "Settings…")
        .separator()
        .text("tray-quit", "Quit Muesli")
        .build()
}

/// Swap the tray menu after the recording state changes.
pub fn refresh_tray(app: &AppHandle, recording: bool) -> tauri::Result<()> {
    let Some(tray) = app.tray_by_id(TRAY_ID) else {
        return Ok(());
    };
    tray.set_menu(Some(tray_menu(app, recording)?))
}

/// Tray id shared with the app setup.
pub const PANEL_ID: &str = "panel";
const PANEL_WIDTH: f64 = 344.0;
const PANEL_HEIGHT: f64 = 468.0;

/// Create the popover window once, hidden. Showing it later is only a move and
/// a show, which keeps the open fast enough to feel native.
pub fn create_panel(app: &AppHandle) -> tauri::Result<WebviewWindow<Wry>> {
    WebviewWindowBuilder::new(app, PANEL_ID, WebviewUrl::App("index.html".into()))
        .title("Muesli")
        .inner_size(PANEL_WIDTH, PANEL_HEIGHT)
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .decorations(false)
        .transparent(true)
        .shadow(true)
        .visible(false)
        .skip_taskbar(true)
        .always_on_top(true)
        .focused(false)
        .build()
}

/// Show the panel under the tray icon, on the screen the user clicked.
///
/// Every Tauri position on macOS is "AppKit points times that monitor's scale",
/// so two monitors with different scales have no single physical space. tao's
/// `cursor_position` even multiplies by the primary scale. This works in points
/// instead, the one space AppKit keeps consistent across displays, and hands the
/// window a logical position, which Tauri passes through unchanged.
pub fn show_panel(app: &AppHandle, anchor: Option<tauri::Rect>) -> tauri::Result<()> {
    let panel = match app.get_webview_window(PANEL_ID) {
        Some(panel) => panel,
        None => create_panel(app)?,
    };

    // Menu bar extra pattern: the panel is the face. Showing it must never
    // front the main window, so a hidden main window stays hidden.
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.hide();
    }

    let monitors = app.available_monitors()?.to_vec();
    let primary_scale = app
        .primary_monitor()?
        .map(|monitor| monitor.scale_factor())
        .unwrap_or(1.0);

    // Global AppKit point space: origin at the main screen's bottom left.
    let cursor = app
        .cursor_position()
        .ok()
        .map(|point| (point.x / primary_scale, point.y / primary_scale));

    let points = |monitor: &tauri::Monitor| {
        let scale = monitor.scale_factor();
        let position = monitor.position();
        let size = monitor.size();
        let work = monitor.work_area();
        (
            position.x as f64 / scale,
            position.y as f64 / scale,
            size.width as f64 / scale,
            size.height as f64 / scale,
            work.position.x as f64 / scale,
            work.position.y as f64 / scale,
            work.size.width as f64 / scale,
            work.size.height as f64 / scale,
        )
    };

    let target = cursor
        .and_then(|(x, y)| {
            monitors.iter().find(|monitor| {
                let (mx, my, mw, mh, ..) = points(monitor);
                x >= mx && x <= mx + mw && y >= my && y <= my + mh
            })
        })
        .cloned()
        .or_else(|| app.primary_monitor().ok().flatten())
        .or_else(|| monitors.first().cloned());

    let Some(monitor) = target else {
        panel.show()?;
        panel.set_focus()?;
        return Ok(());
    };

    let (_, _, _, _, wx, wy, ww, wh) = points(&monitor);

    // An anchor only counts when the tray rect lands inside this screen; a rect
    // from another coordinate space would drag the panel off screen.
    let anchor_x = anchor.as_ref().and_then(|rect| {
        let scale = monitor.scale_factor();
        let position = rect.position.to_logical::<f64>(scale);
        let inside =
            position.x >= wx && position.x <= wx + ww && position.y >= wy && position.y <= wy + wh;
        inside.then_some(position.x)
    });

    let (x, y) = panel_origin((wx, wy, ww, wh), cursor, anchor_x);

    panel.set_size(LogicalSize::new(PANEL_WIDTH, PANEL_HEIGHT))?;
    panel.set_position(tauri::LogicalPosition::new(x.round(), y.round()))?;
    panel.show()?;
    panel.set_focus()?;
    let _ = app.emit_to(PANEL_ID, "panel:opened", ());
    Ok(())
}

/// Place the panel inside one monitor's work area, in that monitor's points.
///
/// `cursor` and `anchor` are global points. The x follows the click, and the
/// pair stays inside the work area, so a click near either edge of a second
/// display cannot push the panel onto another one.
fn panel_origin(
    work: (f64, f64, f64, f64),
    cursor: Option<(f64, f64)>,
    anchor_x: Option<f64>,
) -> (f64, f64) {
    let (wx, wy, ww, wh) = work;
    let center_x = anchor_x
        .or_else(|| cursor.map(|(x, _)| x))
        .unwrap_or(wx + ww - 28.0);

    let left = wx + 8.0;
    let right = wx + ww - PANEL_WIDTH - 8.0;
    let x = (center_x - PANEL_WIDTH / 2.0).clamp(left.min(right), right.max(left));

    // The tray sits at the top of the work area on macOS and Windows. A
    // bottom-anchored taskbar leaves no room there, so measure before choosing.
    let top = wy + 6.0;
    let bottom = wy + wh - PANEL_HEIGHT - 8.0;
    let y = if top + PANEL_HEIGHT <= wy + wh {
        top
    } else {
        bottom
    };
    (x, y)
}

pub fn toggle_panel(app: &AppHandle, anchor: Option<tauri::Rect>) -> tauri::Result<()> {
    match app.get_webview_window(PANEL_ID) {
        Some(panel) if panel.is_visible().unwrap_or(false) => {
            let _ = panel.hide();
            Ok(())
        }
        _ => show_panel(app, anchor),
    }
}

/// Hide the popover after an action so the main window comes forward alone.
pub fn hide_panel(app: &AppHandle) {
    if let Some(panel) = app.get_webview_window(PANEL_ID) {
        let _ = panel.hide();
    }
}

/// Forward a panel action to the main window. `open:<id>` opens that meeting;
/// every other name matches a menu item id.
pub fn dispatch(app: &AppHandle, command: &str) {
    if let Some(id) = command.strip_prefix("open:") {
        crate::show_main(app);
        let _ = app.emit_to("main", "menu", format!("open-meeting:{id}"));
        return;
    }
    match command {
        "open-app" => crate::show_main(app),
        name => {
            crate::show_main(app);
            let _ = app.emit_to("main", "menu", name.to_string());
        }
    }
}

/// Route tray clicks. Left click toggles the panel. Right click keeps the
/// native menu, which is what people expect from a menu bar extra.
pub fn on_tray_event(tray: &tauri::tray::TrayIcon, event: TrayIconEvent) {
    if let TrayIconEvent::Click {
        button: MouseButton::Left,
        button_state: MouseButtonState::Up,
        rect,
        ..
    } = event
    {
        let _ = toggle_panel(tray.app_handle(), Some(rect));
    }
}

/// The panel closes when it loses focus, the same as a native menu. The main
/// window keeps its own behavior.
pub fn on_window_event(window: &tauri::Window, event: &tauri::WindowEvent) {
    if window.label() != PANEL_ID {
        return;
    }
    if let tauri::WindowEvent::Focused(false) = event {
        let _ = window.hide();
    }
}

pub fn build(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
    let settings = MenuItemBuilder::with_id("settings", "Settings…")
        .accelerator("CmdOrCtrl+Comma")
        .build(app)?;

    let app_menu = SubmenuBuilder::new(app, "Muesli")
        .item(&PredefinedMenuItem::about(app, None, None)?)
        .separator()
        .item(&settings)
        .separator()
        .item(&PredefinedMenuItem::services(app, None)?)
        .separator()
        .item(&PredefinedMenuItem::hide(app, None)?)
        .item(&PredefinedMenuItem::hide_others(app, None)?)
        .item(&PredefinedMenuItem::show_all(app, None)?)
        .separator()
        .item(&PredefinedMenuItem::quit(app, None)?)
        .build()?;

    let file_menu = SubmenuBuilder::new(app, "File")
        .item(
            &MenuItemBuilder::with_id("new-recording", "New Recording")
                .accelerator("CmdOrCtrl+N")
                .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id("stop-recording", "Stop Recording")
                .accelerator("CmdOrCtrl+Period")
                .build(app)?,
        )
        .separator()
        .item(&PredefinedMenuItem::close_window(app, None)?)
        .build()?;

    let edit_menu = SubmenuBuilder::new(app, "Edit")
        .item(&PredefinedMenuItem::undo(app, None)?)
        .item(&PredefinedMenuItem::redo(app, None)?)
        .separator()
        .item(&PredefinedMenuItem::cut(app, None)?)
        .item(&PredefinedMenuItem::copy(app, None)?)
        .item(&PredefinedMenuItem::paste(app, None)?)
        .item(&PredefinedMenuItem::select_all(app, None)?)
        .build()?;

    let view_menu = SubmenuBuilder::new(app, "View")
        .item(
            &MenuItemBuilder::with_id("nav-record", "Go to Record")
                .accelerator("CmdOrCtrl+1")
                .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id("nav-meetings", "Go to Meetings")
                .accelerator("CmdOrCtrl+2")
                .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id("nav-settings", "Go to Settings")
                .accelerator("CmdOrCtrl+3")
                .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id("nav-notes", "Go to Notes")
                .accelerator("CmdOrCtrl+4")
                .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id("nav-chat", "Go to Chat")
                .accelerator("CmdOrCtrl+5")
                .build(app)?,
        )
        .separator()
        .item(
            &MenuItemBuilder::with_id("toggle-sidebar", "Toggle Sidebar")
                .accelerator("CmdOrCtrl+Backslash")
                .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id("palette", "Command Palette…")
                .accelerator("CmdOrCtrl+K")
                .build(app)?,
        )
        .build()?;

    let window_menu = SubmenuBuilder::new(app, "Window")
        .item(&PredefinedMenuItem::minimize(app, None)?)
        .item(&PredefinedMenuItem::fullscreen(app, None)?)
        .separator()
        .item(&PredefinedMenuItem::close_window(app, None)?)
        .build()?;

    let help_menu = SubmenuBuilder::new(app, "Help")
        .item(
            &MenuItemBuilder::with_id("shortcuts", "Keyboard Shortcuts")
                .accelerator("CmdOrCtrl+Slash")
                .build(app)?,
        )
        .build()?;

    MenuBuilder::new(app)
        .items(&[
            &app_menu,
            &file_menu,
            &edit_menu,
            &view_menu,
            &window_menu,
            &help_menu,
        ])
        .build()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_the_panel_on_a_second_display_to_the_left() {
        // Points, as AppKit reports them: the second screen spans -1728..0.
        let work = (-1728.0, 0.0, 1728.0, 1085.0);
        let (x, y) = panel_origin(work, Some((-1502.0, 82.0)), None);
        assert!(
            x >= -1728.0 && x + PANEL_WIDTH <= 0.0,
            "panel at {x} leaves the second display"
        );
        assert_eq!(y, 6.0);
    }

    #[test]
    fn clamps_a_click_near_the_right_edge() {
        let work = (0.0, 0.0, 1920.0, 1050.0);
        let (x, _) = panel_origin(work, Some((1918.0, 20.0)), None);
        assert_eq!(x, 1920.0 - PANEL_WIDTH - 8.0);
    }

    #[test]
    fn prefers_the_tray_anchor_when_it_lies_on_that_screen() {
        let work = (0.0, 0.0, 1920.0, 1050.0);
        let (x, _) = panel_origin(work, Some((20.0, 20.0)), Some(1500.0));
        assert!((x - (1500.0 - PANEL_WIDTH / 2.0)).abs() < 0.01);
    }

    #[test]
    fn falls_back_to_the_bottom_when_the_top_has_no_room() {
        // A work area shorter than the panel cannot hold a top-anchored panel.
        let work = (0.0, 0.0, 1440.0, 400.0);
        let (_, y) = panel_origin(work, Some((700.0, 20.0)), None);
        assert_eq!(y, 400.0 - PANEL_HEIGHT - 8.0);
    }
}
