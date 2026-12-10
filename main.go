package main

import (
	"embed"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
)

// Wails uses Go's `embed` package to embed the frontend files into the binary.
// Any files in the frontend/dist folder will be embedded into the binary and
// made available to the frontend.
// See https://pkg.go.dev/embed for more information.

//go:embed all:frontend/dist
var assets embed.FS

//go:embed build/darwin/tray-template.png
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

// meetingAudioMiddleware serves recorded meeting audio at
// /meeting-audio/<meetingId>, replacing the Tauri asset protocol scope.
func meetingAudioMiddleware(meetingsRoot string) application.Middleware {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' ws: wss: https://api.github.com; media-src 'self' blob:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'")
			id, ok := strings.CutPrefix(r.URL.Path, "/meeting-audio/")
			if !ok || id == "" || strings.ContainsAny(id, "/\\") || id == "." || id == ".." {
				next.ServeHTTP(w, r)
				return
			}
			target := filepath.Join(meetingsRoot, id, "mixed.wav")
			if _, err := os.Stat(target); err != nil {
				http.NotFound(w, r)
				return
			}
			http.ServeFile(w, r, target)
		})
	}
}
func main() {
	if code := MaybeRunMCP(os.Args[1:]); code >= 0 {
		os.Exit(code)
	}
	dataDir := appDataDir()
	if err := os.MkdirAll(dataDir, 0o700); err != nil {
		log.Fatal(err)
	}
	if !acquireInstanceLock(dataDir) {
		log.Println("another Muesli instance is running; exiting")
		return
	}
	migrateDataDir(dataDir)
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
			Handler:    application.AssetFileServerFS(assets),
			Middleware: meetingAudioMiddleware(filepath.Join(dataDir, "meetings")),
		},
		Mac: application.MacOptions{
			// macOS hides the main window on close (tray keeps the app alive),
			// so the app must not terminate when the last window closes.
			ApplicationShouldTerminateAfterLastWindowClosed: false,
		},
	})

	// Create a new window with the necessary options.
	// 'Title' is the title of the window.
	// 'Mac' options tailor the window when running on macOS.
	// 'BackgroundColour' is the background colour of the window.
	// 'URL' is the URL that will be loaded into the webview.
	mainWindow := app.Window.NewWithOptions(application.WebviewWindowOptions{
		Title:  "Muesli",
		Name:   "main",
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

	// macOS parity with the Tauri shell: closing the main window hides it and
	// the tray keeps the app reachable. The panel closes normally.
	if runtime.GOOS == "darwin" {
		mainWindow.RegisterHook(events.Common.WindowClosing, func(event *application.WindowEvent) {
			event.Cancel()
			mainWindow.Hide()
		})
	}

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
	appState.Dialog = app.Dialog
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
	go recoverUnfinished(appState)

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
