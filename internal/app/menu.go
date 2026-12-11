package app

// Application menus, tray menu, and the tray panel window. Port of
// src-tauri/src/menu.rs (panelOriginPort plus menu structure; panel window
// positioning uses the primary screen work area).

import (
	"math"
	"runtime"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
)

// PanelController owns the tray panel window.
type PanelController struct {
	app   *application.App
	panel *application.WebviewWindow
	tray  *application.SystemTray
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
		URL:           "/?window=panel",
		// Transparent so only the card and caret paint over the desktop.
		BackgroundColour: application.NewRGBA(0, 0, 0, 0),
		Mac:              application.MacWindow{DisableShadow: true},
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

// ShowPanel positions and shows the panel under the tray icon.
func (p *PanelController) ShowPanel() {
	height := panelHeight
	if screen := p.app.Screen.GetPrimary(); screen != nil {
		height = screen.WorkArea.Height - 16
		if height > 720 {
			height = 720
		}
		if height < 360 {
			height = 360
		}
	}
	p.panel.SetSize(panelWidth, height)
	positioned := false
	if p.tray != nil {
		positioned = p.tray.PositionWindow(p.panel, 2) == nil
	}
	if !positioned {
		if screen := p.app.Screen.GetPrimary(); screen != nil {
			work := screen.WorkArea
			x, y := PanelOrigin(float64(work.X), float64(work.Y), float64(work.Width), float64(work.Height), -1)
			p.panel.SetPosition(int(math.Round(x)), int(math.Round(y)))
		}
	}
	p.panel.Show()
	p.panel.Focus()
	p.app.Event.Emit("panel:opened", "")
}

// HidePanel hides the popover after an action.
func (p *PanelController) HidePanel() {
	p.panel.Hide()
}

// trayIconFor picks the tray glyph for the OS. macOS recolors template
// icons with the menu bar, so a black glyph stays visible on a dark bar;
// Windows and Linux take the flat color icon instead.
func trayIconFor(goos string, templateIcon, colorIcon []byte) ([]byte, bool) {
	if goos == "darwin" && len(templateIcon) > 0 {
		return templateIcon, true
	}
	return colorIcon, false
}

// SetupTray creates the system tray with its menu and click behavior.
func SetupTray(wailsApp *application.App, templateIcon, colorIcon []byte, panel *PanelController, recording func() bool, onCommand MenuCommandSink) *application.SystemTray {
	tray := wailsApp.SystemTray.New()
	if panel != nil {
		panel.tray = tray
	}
	if icon, template := trayIconFor(runtime.GOOS, templateIcon, colorIcon); len(icon) > 0 {
		if template {
			tray.SetTemplateIcon(icon)
		} else {
			tray.SetIcon(icon)
		}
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
