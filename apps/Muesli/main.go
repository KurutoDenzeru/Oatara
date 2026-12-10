package main

import (
	"embed"
	"log"
	"os"
	"path/filepath"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"
)

// Wails uses Go's `embed` package to embed the frontend files into the binary.
// Any files in the frontend/dist folder will be embedded into the binary and
// made available to the frontend.
// See https://pkg.go.dev/embed for more information.

//go:embed all:frontend/dist
var assets embed.FS

//go:embed build/appicon.png
var trayIcon []byte

func init() {
	application.RegisterEvent[string]("time")
}

// appDataDir mirrors the Tauri data folder so existing libraries migrate.
func appDataDir() string {
	if override := os.Getenv("MUESLI_DATA_DIR"); override != "" {
		return override
	}
	home, _ := os.UserHomeDir()
	return filepath.Join(home, "Library", "Application Support", "com.muesli.app")
}

func main() {
	if code := MaybeRunMCP(os.Args[1:]); code >= 0 {
		os.Exit(code)
	}
	dataDir := appDataDir()
	if err := os.MkdirAll(dataDir, 0o700); err != nil {
		log.Fatal(err)
	}
	settingsPath := filepath.Join(dataDir, "settings.json")
	store, err := openStore(filepath.Join(dataDir, "muesli.db"))
	if err != nil {
		log.Fatal(err)
	}
	defer store.db.Close()
	storeSvc := &StoreService{store: store}
	initialSettings := loadSettings(settingsPath)
	hydrateSecrets(&initialSettings)
	appState := NewAppState(store, initialSettings, settingsPath,
		filepath.Join(dataDir, "models"),
		filepath.Join(dataDir, "meetings"),
		dataDir)

	// Create a new Wails application by providing the necessary options.
	// Variables 'Name' and 'Description' are for application metadata.
	// 'Assets' configures the asset server with the 'FS' variable pointing to the frontend files.
	// 'Bind' is a list of Go struct instances. The frontend has access to the methods of these instances.
	// 'Mac' options tailor the application when running an macOS.
	app := application.New(application.Options{
		Name:        "Muesli",
		Description: "Local meeting notes",
		Services: []application.Service{
			application.NewService(&GreetService{}),
			application.NewService(storeSvc),
			application.NewService(appState),
		},
		Assets: application.AssetOptions{
			Handler: application.AssetFileServerFS(assets),
		},
		Mac: application.MacOptions{
			ApplicationShouldTerminateAfterLastWindowClosed: true,
		},
	})

	// Create a new window with the necessary options.
	// 'Title' is the title of the window.
	// 'Mac' options tailor the window when running on macOS.
	// 'BackgroundColour' is the background colour of the window.
	// 'URL' is the URL that will be loaded into the webview.
	mainWindow := app.Window.NewWithOptions(application.WebviewWindowOptions{
		Title:  "Muesli",
		Width:  1280,
		Height: 840,
		Mac: application.MacWindow{
			InvisibleTitleBarHeight: 50,
			Backdrop:                application.MacBackdropTranslucent,
			TitleBar:                application.MacTitleBarHiddenInset,
		},
		BackgroundColour: application.NewRGB(6, 7, 15),
		URL:              "/",
	})

	panel := CreatePanel(app)
	onMenuCommand := func(id string) {
		switch id {
		case "tray-quit":
			app.Quit()
		case "panel":
			panel.TogglePanel()
		case "open-app":
			panel.HidePanel()
			app.Event.Emit("menu", id)
		default:
			panel.HidePanel()
			app.Event.Emit("menu", id)
		}
	}
	app.Menu.SetApplicationMenu(BuildAppMenu(onMenuCommand))
	tray := SetupTray(app, trayIcon, panel, func() bool { return false }, onMenuCommand)
	appState.Emit = func(event string, payload any) {
		app.Event.Emit(event, payload)
	}
	appState.Panel = panel
	appState.MainWindow = func() {
		mainWindow.Show()
		mainWindow.Focus()
	}
	appState.TrayRefresh = func(recording bool) {
		RefreshTrayMenu(tray, recording, onMenuCommand)
	}

	// Create a goroutine that emits an event containing the current time every second.
	// The frontend can listen to this event and update the UI accordingly.
	go func() {
		for {
			now := time.Now().Format(time.RFC1123)
			app.Event.Emit("time", now)
			time.Sleep(time.Second)
		}
	}()

	// Run the application. This blocks until the application has been exited.
	runErr := app.Run()

	// If an error occurred while running the application, log it and exit.
	if runErr != nil {
		log.Fatal(runErr)
	}
}
