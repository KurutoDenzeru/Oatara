package main

import (
	"embed"
	"fmt"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"runtime/debug"
	"strings"
	"time"

	"com.oatara.app/internal/app"
	"com.oatara.app/internal/osintegrate"
	storepkg "com.oatara.app/internal/store"
	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
)

// Wails uses Go's `embed` package to embed the frontend files into the binary.
// Any files in the frontend/dist folder will be embedded into the binary and
// made available to the frontend.
// See https://pkg.go.dev/embed for more information.

//go:embed all:frontend/dist
var assets embed.FS

//go:embed build/tray/icon.png
var trayColorIcon []byte

//go:embed build/darwin/tray-template.png
var trayTemplateIcon []byte

func init() {
	application.RegisterEvent[string]("time")
}

// meetingAudioMiddleware serves recorded meeting audio at /meeting-audio/<meetingId>.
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

// noteAssetsMiddleware serves pasted note images at /note-assets/<uuid>.<ext>.
func noteAssetsMiddleware(assetsRoot string) application.Middleware {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			name, ok := strings.CutPrefix(r.URL.Path, "/note-assets/")
			if !ok {
				next.ServeHTTP(w, r)
				return
			}
			if !validNoteAssetName(name) {
				http.NotFound(w, r)
				return
			}
			http.ServeFile(w, r, filepath.Join(assetsRoot, name))
		})
	}
}

func validNoteAssetName(name string) bool {
	ext := strings.ToLower(filepath.Ext(name))
	switch ext {
	case ".png", ".jpg", ".jpeg", ".gif", ".webp":
	default:
		return false
	}
	base := strings.TrimSuffix(name, filepath.Ext(name))
	base = strings.TrimPrefix(base, "snap-")
	if len(base) != 36 {
		return false
	}
	for _, c := range base {
		if c != '-' && !(c >= '0' && c <= '9') && !(c >= 'a' && c <= 'f') {
			return false
		}
	}
	return true
}

func withStaticAssets(meetingsRoot, assetsRoot string) application.Middleware {
	return func(next http.Handler) http.Handler {
		return meetingAudioMiddleware(meetingsRoot)(noteAssetsMiddleware(assetsRoot)(next))
	}
}

func main() {
	defer func() {
		if recovered := recover(); recovered != nil {
			_ = app.WriteCrashReportFile(
				app.DataDir(),
				"go-panic",
				fmt.Sprint(recovered),
				string(debug.Stack()),
			)
			panic(recovered)
		}
	}()
	if code := app.MaybeRunMCP(os.Args[1:]); code >= 0 {
		os.Exit(code)
	}
	dataDir := app.DataDir()
	if err := os.MkdirAll(dataDir, 0o700); err != nil {
		log.Fatal(err)
	}
	if !osintegrate.AcquireInstanceLock(dataDir) {
		log.Println("another Oatara instance is running; exiting")
		return
	}
	app.MigrateDataDir(dataDir)
	settingsPath := filepath.Join(dataDir, "settings.json")
	dbStore, err := storepkg.Open(filepath.Join(dataDir, "oatara.db"))
	if err != nil {
		log.Fatal(err)
	}
	defer dbStore.CloseDB()
	storeSvc := storepkg.NewStoreService(dbStore)
	initialSettings := app.LoadSettings(settingsPath)
	app.HydrateSecrets(&initialSettings)
	appState := app.NewAppState(dbStore, initialSettings, settingsPath,
		filepath.Join(dataDir, "models"),
		filepath.Join(dataDir, "meetings"),
		dataDir)
	// Memory catches up in the background when a model already sits on disk.
	appState.StartBackgroundIndex()
	appState.StartScheduledBackup()
	appState.PurgeTrashNow()
	appState.ImportSystemCrashReports()

	// Create a new Wails application by providing the necessary options.
	// Variables 'Name' and 'Description' are for application metadata.
	// 'Assets' configures the asset server with the 'FS' variable pointing to the frontend files.
	// 'Bind' is a list of Go struct instances. The frontend has access to the methods of these instances.
	// 'Mac' options tailor the application when running an macOS.
	wailsApp := application.New(application.Options{
		Name:        "Oatara",
		Description: "Private, on-device meeting notes",
		Services: []application.Service{
			application.NewService(storeSvc),
			application.NewService(appState),
		},
		Assets: application.AssetOptions{
			Handler:    application.AssetFileServerFS(assets),
			Middleware: withStaticAssets(filepath.Join(dataDir, "meetings"), filepath.Join(dataDir, "note-assets")),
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
	needsOnboarding := !initialSettings.Onboarded
	mainWindow := wailsApp.Window.NewWithOptions(application.WebviewWindowOptions{
		Title:  "Oatara",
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
		Hidden:           false,
	})

	// macOS parity with the Tauri shell: closing the main window hides it and
	// the tray keeps the app reachable. The panel closes normally.
	if runtime.GOOS == "darwin" {
		mainWindow.RegisterHook(events.Common.WindowClosing, func(event *application.WindowEvent) {
			event.Cancel()
			mainWindow.Hide()
		})
	}

	onMenuCommand := func(id string) {
		if id == "tray-quit" {
			wailsApp.Quit()
			return
		}
		wailsApp.Event.Emit("menu", id)
	}
	// The tray and the full app menu exist only after onboarding. Until
	// then the menu bar holds an empty menu and no tray icon shows.
	var tray *application.SystemTray
	enableChrome := func() {
		wailsApp.Menu.SetApplicationMenu(app.BuildAppMenu(onMenuCommand))
		if tray == nil {
			tray = app.SetupTray(wailsApp, trayColorIcon, trayTemplateIcon, func() bool { return false }, onMenuCommand)
		}
	}
	if needsOnboarding {
		wailsApp.Menu.SetApplicationMenu(app.MinimalAppMenu())
	} else {
		enableChrome()
	}
	appState.OnOpenOnboarding = func() {
		wailsApp.Event.Emit("onboarding:open", nil)
	}
	appState.OnOnboarded = func() {
		enableChrome()
	}
	appState.Dialog = wailsApp.Dialog
	appState.Emit = func(event string, payload any) {
		wailsApp.Event.Emit(event, payload)
	}
	appState.Quit = wailsApp.Quit
	appState.MainWindow = func() {
		mainWindow.Show()
		mainWindow.Focus()
	}
	appState.TrayRefresh = func(recording bool) {
		if tray != nil {
			app.RefreshTrayMenu(tray, recording, onMenuCommand)
		}
	}
	go app.RecoverUnfinished(appState)

	// Create a goroutine that emits an event containing the current time every second.
	// The frontend can listen to this event and update the UI accordingly.
	go func() {
		for {
			now := time.Now().Format(time.RFC1123)
			wailsApp.Event.Emit("time", now)
			time.Sleep(time.Second)
		}
	}()

	// Run the application. This blocks until the application has been exited.
	runErr := wailsApp.Run()

	// If an error occurred while running the application, log it and exit.
	if runErr != nil {
		log.Fatal(runErr)
	}
}
