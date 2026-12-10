package main

// Application menus, tray menu, and the tray panel window. Port of
// src-tauri/src/menu.rs (panelOriginPort plus menu structure; panel window
// positioning uses the primary screen work area).

import (
	"math"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
)

const (
	panelWidth  = 344
	panelHeight = 468
)

// MenuCommandSink receives menu command ids ("settings", "new-recording", ...).
type MenuCommandSink func(command string)

// BuildAppMenu builds the application menu. Role items keep native behavior;
// custom items emit their id through onCommand.
func BuildAppMenu(onCommand MenuCommandSink) *application.Menu {
	click := func(id string) func(*application.Context) {
		return func(ctx *application.Context) {
			if onCommand != nil {
				onCommand(id)
			}
		}
	}
	item := func(menu *application.Menu, label, id, accelerator string) {
		entry := menu.Add(label).OnClick(click(id))
		if accelerator != "" {
			entry.SetAccelerator(accelerator)
		}
	}

	root := application.NewMenu()

	appMenu := root.AddSubmenu("Muesli")
	appMenu.AddRole(application.About)
	appMenu.AddSeparator()
	item(appMenu, "Settings…", "settings", "CmdOrCtrl+,")
	appMenu.AddSeparator()
	// Services submenu holds system services on macOS.
	services := appMenu.AddSubmenu("Services")
	services.AddRole(application.NoRole)
	appMenu.AddSeparator()
	appMenu.AddRole(application.Hide)
	appMenu.AddRole(application.HideOthers)
	// Show All has no dedicated role constant pair with Hide; use Unhide role.
	appMenu.AddRole(application.ShowAll)
	appMenu.AddSeparator()
	appMenu.AddRole(application.Quit)

	fileMenu := root.AddSubmenu("File")
	item(fileMenu, "New Recording", "new-recording", "CmdOrCtrl+Shift+N")
	item(fileMenu, "Stop Recording", "stop-recording", "CmdOrCtrl+.")
	fileMenu.AddSeparator()
	fileMenu.AddRole(application.CloseWindow)

	editMenu := root.AddSubmenu("Edit")
	editMenu.AddRole(application.Undo)
	editMenu.AddRole(application.Redo)
	editMenu.AddSeparator()
	editMenu.AddRole(application.Cut)
	editMenu.AddRole(application.Copy)
	editMenu.AddRole(application.Paste)
	editMenu.AddRole(application.SelectAll)

	viewMenu := root.AddSubmenu("View")
	item(viewMenu, "Go to Record", "nav-record", "CmdOrCtrl+1")
	item(viewMenu, "Go to Meetings", "nav-meetings", "CmdOrCtrl+2")
	item(viewMenu, "Go to Settings", "nav-settings", "CmdOrCtrl+3")
	item(viewMenu, "Go to Notes", "nav-notes", "CmdOrCtrl+4")
	item(viewMenu, "Go to Chat", "nav-chat", "CmdOrCtrl+5")
	viewMenu.AddSeparator()
	item(viewMenu, "Toggle Sidebar", "toggle-sidebar", "CmdOrCtrl+\\")
	item(viewMenu, "Command Palette…", "palette", "CmdOrCtrl+K")

	windowMenu := root.AddSubmenu("Window")
	windowMenu.AddRole(application.Minimise)
	windowMenu.AddRole(application.FullScreen)
	windowMenu.AddSeparator()
	windowMenu.AddRole(application.CloseWindow)

	helpMenu := root.AddSubmenu("Help")
	item(helpMenu, "Keyboard Shortcuts", "shortcuts", "CmdOrCtrl+/")

	return root
}

// TrayMenu builds the tray menu. Stop is only enabled while recording.
func TrayMenu(recording bool, onCommand MenuCommandSink) *application.Menu {
	click := func(id string) func(*application.Context) {
		return func(ctx *application.Context) {
			if onCommand != nil {
				onCommand(id)
			}
		}
	}
	menu := application.NewMenu()
	menu.Add("Open Muesli").OnClick(click("open-app"))
	menu.Add("Quick Panel").OnClick(click("panel"))
	menu.AddSeparator()
	menu.Add("New Recording").OnClick(click("new-recording"))
	menu.Add("Stop Recording").OnClick(click("stop-recording")).SetEnabled(recording)
	menu.Add("Settings…").OnClick(click("settings"))
	menu.AddSeparator()
	menu.Add("Quit Muesli").OnClick(click("tray-quit"))
	return menu
}

// PanelOrigin places the panel inside one screen work area. Work values are
// logical points (x, y, width, height); centerX is the click anchor, or -1
// to fall back to the top-right tray corner.
func PanelOrigin(workX, workY, workW, workH, centerX float64) (float64, float64) {
	if centerX < 0 {
		centerX = workX + workW - 28.0
	}
	left := workX + 8.0
	right := workX + workW - panelWidth - 8.0
	lo := math.Min(left, right)
	hi := math.Max(left, right)
	x := math.Min(math.Max(centerX-panelWidth/2.0, lo), hi)

	top := workY + 6.0
	bottom := workY + workH - panelHeight - 8.0
	y := bottom
	if top+panelHeight <= workY+workH {
		y = top
	}
	return x, y
}

// PanelController owns the tray panel window.
type PanelController struct {
	app   *application.App
	panel *application.WebviewWindow
}

// CreatePanel builds the hidden popover window once.
func CreatePanel(app *application.App) *PanelController {
	panel := app.Window.NewWithOptions(application.WebviewWindowOptions{
		Title:         "Muesli",
		Name:          "panel",
		Width:         panelWidth,
		Height:        panelHeight,
		Frameless:     true,
		DisableResize: true,
		AlwaysOnTop:   true,
		Hidden:        true,
		URL:           "/",
	})
	controller := &PanelController{app: app, panel: panel}
	panel.RegisterHook(events.Common.WindowLostFocus, func(event *application.WindowEvent) {
		panel.Hide()
	})
	return controller
}

// TogglePanel shows or hides the panel under the tray.
func (p *PanelController) TogglePanel() {
	if p.panel.IsVisible() {
		p.panel.Hide()
		return
	}
	p.ShowPanel()
}

// ShowPanel positions and shows the panel on the primary screen.
func (p *PanelController) ShowPanel() {
	if screen := p.app.Screen.GetPrimary(); screen != nil {
		work := screen.WorkArea
		x, y := PanelOrigin(float64(work.X), float64(work.Y), float64(work.Width), float64(work.Height), -1)
		p.panel.SetPosition(int(math.Round(x)), int(math.Round(y)))
	}
	p.panel.SetSize(panelWidth, panelHeight)
	p.panel.Show()
	p.panel.Focus()
	p.app.Event.Emit("panel:opened", "")
}

// HidePanel hides the popover after an action.
func (p *PanelController) HidePanel() {
	p.panel.Hide()
}

// SetupTray creates the system tray with its menu and click behavior.
func SetupTray(app *application.App, icon []byte, panel *PanelController, recording func() bool, onCommand MenuCommandSink) *application.SystemTray {
	tray := app.SystemTray.New()
	if len(icon) > 0 {
		tray.SetIcon(icon)
	}
	tray.SetTooltip("Muesli")
	tray.SetMenu(TrayMenu(recording != nil && recording(), onCommand))
	tray.OnClick(func() {
		if panel != nil {
			panel.TogglePanel()
		}
	})
	return tray
}

// RefreshTrayMenu swaps the tray menu after recording state changes.
func RefreshTrayMenu(tray *application.SystemTray, recording bool, onCommand MenuCommandSink) {
	if tray != nil {
		tray.SetMenu(TrayMenu(recording, onCommand))
	}
}
