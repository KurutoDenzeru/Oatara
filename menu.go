package main

// Application menus, tray menu, and the tray panel window. Port of
// src-tauri/src/menu.rs (panelOriginPort plus menu structure; panel window
// positioning uses the primary screen work area).

import (
	"math"

	"com.muesli.app/internal/app"
	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
)

const (
	panelWidth  = 344
	panelHeight = 468
)

// MenuCommandSink receives menu command ids ("settings", "new-recording", ...).
type MenuCommandSink = app.MenuCommandSink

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
		x, y := app.PanelOrigin(float64(work.X), float64(work.Y), float64(work.Width), float64(work.Height), -1)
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
func SetupTray(wailsApp *application.App, icon []byte, panel *PanelController, recording func() bool, onCommand MenuCommandSink) *application.SystemTray {
	tray := wailsApp.SystemTray.New()
	if len(icon) > 0 {
		tray.SetIcon(icon)
	}
	tray.SetTooltip("Muesli")
	tray.SetMenu(app.TrayMenu(recording != nil && recording(), onCommand))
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
		tray.SetMenu(app.TrayMenu(recording, onCommand))
	}
}
