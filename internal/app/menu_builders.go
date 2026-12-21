package app

import (
	"strings"

	"github.com/wailsapp/wails/v3/pkg/application"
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

	appMenu := root.AddSubmenu("Oatara")
	appMenu.AddRole(application.About)
	appMenu.AddSeparator()
	item(appMenu, "Settings…", "settings", "CmdOrCtrl+,")
	item(appMenu, "Check for Updates", "check-updates", "")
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

// MinimalAppMenu holds only About and Quit. The shell uses it while
// onboarding runs, so recording and navigation commands stay hidden.
func MinimalAppMenu() *application.Menu {
	root := application.NewMenu()
	appMenu := root.AddSubmenu("Oatara")
	appMenu.AddRole(application.About)
	appMenu.AddSeparator()
	appMenu.AddRole(application.Quit)
	return root
}

// TrayMenu builds the tray menu. Stop is only enabled while recording.
// Upcoming events add a Record submenu entry per meeting.
func TrayMenu(recording bool, upcoming func() []CalendarEvent, onCommand MenuCommandSink) *application.Menu {
	click := func(id string) func(*application.Context) {
		return func(ctx *application.Context) {
			if onCommand != nil {
				onCommand(id)
			}
		}
	}
	menu := application.NewMenu()
	menu.Add("Open Oatara").OnClick(click("open-app"))
	menu.AddSeparator()
	menu.Add("New Recording").OnClick(click("new-recording"))
	menu.Add("Stop Recording").OnClick(click("stop-recording")).SetEnabled(recording)
	if upcoming != nil {
		events := upcoming()
		if len(events) > 0 {
			menu.AddSeparator()
			recordMenu := menu.AddSubmenu("Record")
			for _, event := range events {
				if strings.TrimSpace(event.Title) == "" {
					continue
				}
				title := event.Title
				if len([]rune(title)) > 32 {
					title = string([]rune(title)[:32]) + "…"
				}
				recordMenu.Add(title).OnClick(click("record-event:" + event.ID))
			}
		}
	}
	menu.Add("Settings…").OnClick(click("settings"))
	menu.Add("Check for Updates").OnClick(click("check-updates"))
	menu.AddSeparator()
	menu.Add("Quit Oatara").OnClick(click("tray-quit"))
	return menu
}
