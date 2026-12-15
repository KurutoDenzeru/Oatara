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
	"sync"
	"sync/atomic"
	"time"

	"com.oatara.app/internal/app"
	"com.oatara.app/internal/audio"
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
			dir := filepath.Join(meetingsRoot, id)
			target := audio.SourcePath(dir, "mixed")
			srcInfo, err := os.Stat(target)
			if err != nil {
				http.NotFound(w, r)
				return
			}
			// WKWebView cannot decode FLAC in the player. Serve a cached
			// WAV transcode instead; the FLAC archive stays untouched.
			if filepath.Ext(target) == ".flac" {
				cache := filepath.Join(dir, "mixed.playback.wav")
				stale := true
				if cacheInfo, err := os.Stat(cache); err == nil && !cacheInfo.ModTime().Before(srcInfo.ModTime()) {
					stale = false
				}
				if stale {
					tmp := cache + ".tmp"
					if err := audio.TranscodeFlacToWav(target, tmp); err == nil {
						_ = os.Rename(tmp, cache)
					} else {
						_ = os.Remove(tmp)
					}
				}
				if _, err := os.Stat(cache); err == nil {
					target = cache
				}
			}
			if filepath.Ext(target) == ".flac" {
				w.Header().Set("Content-Type", "audio/flac")
			} else {
				w.Header().Set("Content-Type", "audio/wav")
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
	appState.RecoverDictation()
	go app.ConvertLibraryAudio(filepath.Join(dataDir, "meetings"))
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

	// Floating recording pill: brand icon only, visible while recording
	// runs and the main window lacks focus. Near the top or bottom edge
	// it rotates horizontal; elsewhere it stays vertical.
	pillWindow := wailsApp.Window.NewWithOptions(application.WebviewWindowOptions{
		Title:            "Oatara recording",
		Name:             "pill",
		Width:            48,
		Height:           136,
		Frameless:        true,
		AlwaysOnTop:      true,
		DisableResize:    true,
		URL:              "/?pill=1",
		BackgroundColour: application.NewRGBA(0, 0, 0, 0),
		Mac: application.MacWindow{
			Backdrop:      application.MacBackdropTransparent,
			DisableShadow: true,
			CornerRadius:  24,
			WindowClass:   application.MacWindowClassPanel,
			PanelPreferences: application.MacPanelPreferences{
				FloatingPanel:          true,
				NonActivating:          true,
				BecomesKeyOnlyIfNeeded: true,
			},
			CollectionBehavior: application.MacWindowCollectionBehaviorCanJoinAllSpaces | application.MacWindowCollectionBehaviorStationary | application.MacWindowCollectionBehaviorFullScreenAuxiliary | application.MacWindowCollectionBehaviorIgnoresCycle,
		},
	})
	pillWindow.RegisterHook(events.Common.WindowClosing, func(event *application.WindowEvent) {
		event.Cancel()
		pillWindow.Hide()
	})
	pillWindow.Hide()

	// Snapshot panel: a separate floating overlay beside the pill. The
	// pill window never resizes, so no plate shows behind the panel.
	panelWindow := wailsApp.Window.NewWithOptions(application.WebviewWindowOptions{
		Title:            "Oatara snapshots",
		Name:             "snapshot-panel",
		Width:            320,
		Height:           340,
		Frameless:        true,
		AlwaysOnTop:      true,
		DisableResize:    true,
		URL:              "/?panel=1",
		BackgroundColour: application.NewRGBA(0, 0, 0, 0),
		Mac: application.MacWindow{
			Backdrop:      application.MacBackdropTransparent,
			DisableShadow: true,
			CornerRadius:  16,
			WindowClass:   application.MacWindowClassPanel,
			PanelPreferences: application.MacPanelPreferences{
				FloatingPanel:          true,
				NonActivating:          true,
				BecomesKeyOnlyIfNeeded: true,
			},
			CollectionBehavior: application.MacWindowCollectionBehaviorCanJoinAllSpaces | application.MacWindowCollectionBehaviorStationary | application.MacWindowCollectionBehaviorFullScreenAuxiliary | application.MacWindowCollectionBehaviorIgnoresCycle,
		},
	})
	panelWindow.RegisterHook(events.Common.WindowClosing, func(event *application.WindowEvent) {
		event.Cancel()
		panelWindow.Hide()
	})
	panelWindow.Hide()

	// Floating dictation status: visible while system-wide dictation runs
	// outside the main window.
	const dictationW, dictationH = 360, 88
	dictationWindow := wailsApp.Window.NewWithOptions(application.WebviewWindowOptions{
		Title:            "Oatara dictation",
		Name:             "dictation",
		Width:            dictationW,
		Height:           dictationH,
		Frameless:        true,
		AlwaysOnTop:      true,
		DisableResize:    true,
		URL:              "/?dictation=1",
		BackgroundColour: application.NewRGBA(0, 0, 0, 0),
		Mac: application.MacWindow{
			Backdrop:      application.MacBackdropTransparent,
			DisableShadow: true,
			CornerRadius:  22,
			WindowClass:   application.MacWindowClassPanel,
			PanelPreferences: application.MacPanelPreferences{
				FloatingPanel:          true,
				NonActivating:          true,
				BecomesKeyOnlyIfNeeded: true,
			},
			CollectionBehavior: application.MacWindowCollectionBehaviorCanJoinAllSpaces | application.MacWindowCollectionBehaviorStationary | application.MacWindowCollectionBehaviorFullScreenAuxiliary | application.MacWindowCollectionBehaviorIgnoresCycle,
		},
	})
	dictationWindow.RegisterHook(events.Common.WindowClosing, func(event *application.WindowEvent) {
		event.Cancel()
		dictationWindow.Hide()
	})
	dictationWindow.Hide()
	recording := false
	var mainFocused atomic.Bool
	mainFocused.Store(true)
	pillW, pillH := 48, 136
	pillCX, pillCY, havePillPos := 0, 0, false
	edge := "side"
	expectX, expectY, expectSet := 0, 0, false
	lastPlace := time.Time{}
	placePill := func(width, height int) {
		x, y := 0, 0
		placed := false
		if havePillPos {
			x, y = pillCX-width/2, pillCY-height/2
			placed = true
		} else if screen := wailsApp.Screen.GetPrimary(); screen != nil {
			area := screen.WorkArea
			x = area.X + area.Width - width - 16
			y = area.Y + (area.Height-height)/2
			placed = true
		}
		if placed {
			if screen := wailsApp.Screen.GetPrimary(); screen != nil {
				area := screen.WorkArea
				if x < area.X {
					x = area.X
				}
				if y < area.Y {
					y = area.Y
				}
				if x+width > area.X+area.Width {
					x = area.X + area.Width - width
				}
				if y+height > area.Y+area.Height {
					y = area.Y + area.Height - height
				}
			}
			expectX, expectY, expectSet = x, y, true
			lastPlace = time.Now()
			pillWindow.SetPosition(x, y)
		}
	}
	placeDictation := func() {
		screen := wailsApp.Screen.GetPrimary()
		if screen == nil {
			return
		}
		area := screen.WorkArea
		x := area.X + (area.Width-dictationW)/2
		y := area.Y + 20
		dictationWindow.SetPosition(x, y)
	}
	emitPillOrientation := func() {
		orientation := "vertical"
		if pillW > pillH {
			orientation = "horizontal"
		}
		wailsApp.Event.Emit("pill:orientation", map[string]any{"orientation": orientation, "edge": edge})
	}
	panelOpen := false
	panelH := 340
	emitPanelState := func() {
		wailsApp.Event.Emit("pill:panel", map[string]any{"open": panelOpen})
	}
	dictationActive := false
	dictationMode := ""
	var dictationHideTimer *time.Timer
	syncDictationOverlay := func() {
		if dictationActive && dictationMode == "system" && !mainFocused.Load() {
			placeDictation()
			dictationWindow.Show()
		} else {
			dictationWindow.Hide()
		}
	}
	syncPill := func() {
		if recording && !mainFocused.Load() {
			pillWindow.SetSize(pillW, pillH)
			placePill(pillW, pillH)
			pillWindow.Show()
			emitPillOrientation()
		} else {
			pillWindow.Hide()
			if panelOpen {
				panelOpen = false
				panelWindow.Hide()
				emitPanelState()
			}
		}
	}
	placePanel := func() {
		screen := wailsApp.Screen.GetPrimary()
		if screen == nil {
			return
		}
		area := screen.WorkArea
		x, y := pillWindow.Position()
		w, h := pillWindow.Size()
		px, py := x-320-12, y+h/2-panelH/2
		if pillW > pillH {
			px = x + w/2 - 160
			if edge == "bottom" {
				py = y - panelH - 12
			} else {
				py = y + h + 12
			}
		}
		if px < area.X {
			px = area.X
		}
		if py < area.Y {
			py = area.Y
		}
		if px+320 > area.X+area.Width {
			px = area.X + area.Width - 320
		}
		if py+panelH > area.Y+area.Height {
			py = area.Y + area.Height - panelH
		}
		panelWindow.SetPosition(px, py)
	}
	// A double-click on the drag region zooms the window. Both overlay
	// windows keep fixed sizes, so any other size snaps back at once.
	pillWindow.RegisterHook(events.Common.WindowDidResize, func(*application.WindowEvent) {
		w, h := pillWindow.Size()
		if w != pillW || h != pillH {
			pillWindow.SetSize(pillW, pillH)
			placePill(pillW, pillH)
		}
	})
	panelWindow.RegisterHook(events.Common.WindowDidResize, func(*application.WindowEvent) {
		w, h := panelWindow.Size()
		if w != 320 || h != panelH {
			panelWindow.SetSize(320, panelH)
			if panelOpen {
				placePanel()
			}
		}
	})
	var orientTimer *time.Timer
	near := func(a, b int) bool {
		d := a - b
		if d < 0 {
			d = -d
		}
		return d <= 2
	}
	pillWindow.RegisterHook(events.Common.WindowDidMove, func(*application.WindowEvent) {
		// Programmatic placements also fire DidMove. Trust only a settled
		// position away from the expected spot as a user drag. Zoom and
		// snap-back events settle back at the expected spot and no-op.
		x, y := pillWindow.Position()
		if expectSet && near(x, expectX) && near(y, expectY) {
			expectSet = false
			return
		}
		if time.Since(lastPlace) < 300*time.Millisecond {
			return
		}
		if orientTimer != nil {
			orientTimer.Stop()
		}
		orientTimer = time.AfterFunc(250*time.Millisecond, func() {
			x, y := pillWindow.Position()
			if expectSet && near(x, expectX) && near(y, expectY) {
				return
			}
			screen := wailsApp.Screen.GetPrimary()
			if screen == nil {
				return
			}
			area := screen.WorkArea
			cw, ch := pillWindow.Size()
			if cw != pillW || ch != pillH {
				return
			}
			pillCX, pillCY, havePillPos = x+cw/2, y+ch/2, true
			newEdge := "side"
			if y <= area.Y+24 {
				newEdge = "top"
			} else if y+ch >= area.Y+area.Height-24 {
				newEdge = "bottom"
			}
			edge = newEdge
			horizontal := cw > ch
			if (newEdge != "side") == horizontal {
				emitPillOrientation()
				if panelOpen {
					placePanel()
				}
				return
			}
			if newEdge != "side" {
				pillW, pillH = 136, 48
			} else {
				pillW, pillH = 48, 136
			}
			pillWindow.SetSize(pillW, pillH)
			placePill(pillW, pillH)
			emitPillOrientation()
			if panelOpen {
				placePanel()
			}
		})
	})
	mainWindow.RegisterHook(events.Common.WindowLostFocus, func(*application.WindowEvent) {
		mainFocused.Store(false)
		syncPill()
		syncDictationOverlay()
	})
	mainWindow.RegisterHook(events.Common.WindowFocus, func(*application.WindowEvent) {
		mainFocused.Store(true)
		syncPill()
		syncDictationOverlay()
	})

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
	appState.ClipboardSet = func(text string) bool { return wailsApp.Clipboard.SetText(text) }
	appState.ClipboardGet = func() (string, bool) { return wailsApp.Clipboard.Text() }
	appState.OnDictationActive = func(active bool, mode string) {
		if dictationHideTimer != nil {
			dictationHideTimer.Stop()
			dictationHideTimer = nil
		}
		if active {
			dictationActive = true
			dictationMode = mode
			syncDictationOverlay()
			return
		}
		if dictationActive && dictationMode == "system" && !mainFocused.Load() {
			// Keep the overlay briefly so the final text or clipboard fallback
			// message is visible before the panel disappears.
			dictationHideTimer = time.AfterFunc(2600*time.Millisecond, func() {
				dictationActive = false
				dictationMode = ""
				dictationWindow.Hide()
			})
			return
		}
		dictationActive = false
		dictationMode = ""
		syncDictationOverlay()
	}
	appState.Quit = wailsApp.Quit
	appState.MainWindow = func() {
		mainWindow.Show()
		mainWindow.Focus()
	}
	appState.PillExpand = func(open bool) {
		panelOpen = open
		emitPanelState()
		if open {
			placePanel()
			panelWindow.Show()
		} else {
			panelWindow.Hide()
		}
	}
	appState.PillPanelHeight = func(height int) {
		if height < 140 {
			height = 140
		}
		if height > 400 {
			height = 400
		}
		panelH = height
		panelWindow.SetSize(320, panelH)
		if panelOpen {
			placePanel()
		}
	}
	appState.TrayRefresh = func(active bool) {
		recording = active
		syncPill()
		if tray != nil {
			app.RefreshTrayMenu(tray, active, onMenuCommand)
		}
	}
	var shortcutMu sync.Mutex
	registeredShortcut := ""
	syncDictationShortcut := func() error {
		shortcutMu.Lock()
		defer shortcutMu.Unlock()
		settings := appState.GetSettings()
		next := ""
		if settings.DictationEnabled && settings.DictationSystem {
			next = strings.TrimSpace(settings.DictationShortcut)
		}
		if next == registeredShortcut {
			return nil
		}
		if registeredShortcut != "" && wailsApp.GlobalShortcut != nil {
			_ = wailsApp.GlobalShortcut.Unregister(registeredShortcut)
			registeredShortcut = ""
		}
		if next == "" {
			return nil
		}
		if wailsApp.GlobalShortcut == nil {
			return fmt.Errorf("Global shortcuts are not supported on this system")
		}
		err := wailsApp.GlobalShortcut.Register(next, func() {
			if mainFocused.Load() {
				return
			}
			appState.ToggleSystemDictation()
		})
		if err != nil {
			return err
		}
		registeredShortcut = next
		return nil
	}
	appState.OnDictationConfigChanged = syncDictationShortcut
	if err := syncDictationShortcut(); err != nil {
		appState.SetDictationShortcutError(err.Error())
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
