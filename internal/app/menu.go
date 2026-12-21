package app

// Application menus and the tray menu.

import (
	"runtime"

	"github.com/wailsapp/wails/v3/pkg/application"
)

// SetupTray creates the system tray. Right click opens the tray menu; a
// left click does nothing. On macOS the template icon follows the menu
// bar appearance instead of the app accent.
func SetupTray(wailsApp *application.App, icon []byte, templateIcon []byte, recording func() bool, upcoming func() []CalendarEvent, onCommand MenuCommandSink) *application.SystemTray {
	tray := wailsApp.SystemTray.New()
	if runtime.GOOS == "darwin" && len(templateIcon) > 0 {
		tray.SetTemplateIcon(templateIcon)
	} else if len(icon) > 0 {
		tray.SetIcon(icon)
	}
	tray.SetTooltip("Oatara")
	tray.SetMenu(TrayMenu(recording != nil && recording(), upcoming, onCommand))
	return tray
}

// RefreshTrayMenu swaps the tray menu after recording state changes.
func RefreshTrayMenu(tray *application.SystemTray, recording bool, upcoming func() []CalendarEvent, onCommand MenuCommandSink) {
	if tray != nil {
		tray.SetMenu(TrayMenu(recording, upcoming, onCommand))
	}
}
