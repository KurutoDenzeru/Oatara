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

// playbackTranscodeMu serializes cache writes so concurrent audio and
// waveform requests do not transcode into the same temporary file.
var playbackTranscodeMu sync.Mutex

//go:embed build/darwin/tray-template.png
var trayTemplateIcon []byte

func init() {
	application.RegisterEvent[string]("time")
}

// configureLinuxDisplay lets WebKitGTK pick Wayland when the session is
// Wayland and the user has not chosen a GDK backend.
func configureLinuxDisplay() {
	if runtime.GOOS != "linux" {
		return
	}
	if os.Getenv("WAYLAND_DISPLAY") != "" && os.Getenv("GDK_BACKEND") == "" {
		_ = os.Setenv("GDK_BACKEND", "wayland")
	}
}

// meetingAudioMiddleware serves recorded meeting audio at /meeting-audio/<meetingId>.
func meetingAudioMiddleware(meetingsRoot string) application.Middleware {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Security-Policy", contentSecurityPolicy)
			id, ok := strings.CutPrefix(r.URL.Path, "/meeting-audio/")
			if !ok || id == "" || strings.ContainsAny(id, "/\\") || id == "." || id == ".." {
				next.ServeHTTP(w, r)
				return
			}
			dir := filepath.Join(meetingsRoot, id)
			target := audio.SourcePath(dir, "mixed")
			_, err := os.Stat(target)
			if err != nil {
				http.NotFound(w, r)
				return
			}
			// WKWebView cannot decode FLAC in the player. Serve a cached
			// WAV transcode instead; the FLAC archive stays untouched.
			if filepath.Ext(target) == ".flac" {
				cache := filepath.Join(dir, "mixed.playback.wav")
				func() {
					playbackTranscodeMu.Lock()
					defer playbackTranscodeMu.Unlock()
					info, err := os.Stat(target)
					if err != nil {
						return
					}
					stale := true
					if cacheInfo, err := os.Stat(cache); err == nil && !cacheInfo.ModTime().Before(info.ModTime()) {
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
				}()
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
			if !validNoteAssetPath(name) {
				http.NotFound(w, r)
				return
			}
			http.ServeFile(w, r, filepath.Join(assetsRoot, filepath.FromSlash(name)))
		})
	}
}

func validNoteAssetPath(name string) bool {
	if strings.Contains(name, "\\") {
		return false
	}
	parts := strings.Split(name, "/")
	if len(parts) == 1 {
		return validNoteAssetName(parts[0])
	}
	if len(parts) != 3 || parts[0] != "snapshots" || !validNoteAssetSegment(parts[1]) {
		return false
	}
	return strings.HasPrefix(parts[2], "snap-") && validNoteAssetName(parts[2])
}

func validNoteAssetSegment(value string) bool {
	if value == "" || value == "." || value == ".." {
		return false
	}
	for _, c := range value {
		if !(c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' || c == '-' || c == '_') {
			return false
		}
	}
	return true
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

func validDictationFileID(id string) bool {
	if len(id) != 36 {
		return false
	}
	for i := range len(id) {
		c := id[i]
		if i == 8 || i == 13 || i == 18 || i == 23 {
			if c != '-' {
				return false
			}
			continue
		}
		if (c < '0' || c > '9') && (c < 'a' || c > 'f') && (c < 'A' || c > 'F') {
			return false
		}
	}
	return true
}

// dictationAudioMiddleware serves retained and failed dictation audio.
func dictationAudioMiddleware(dictationRoot string) application.Middleware {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			id, ok := strings.CutPrefix(r.URL.Path, "/dictation-audio/")
			if !ok {
				next.ServeHTTP(w, r)
				return
			}
			if !validDictationFileID(id) {
				http.NotFound(w, r)
				return
			}
			for _, sub := range []string{"kept", "recovery"} {
				target := filepath.Join(dictationRoot, sub, id+".wav")
				info, err := os.Stat(target)
				if err != nil || info.IsDir() {
					continue
				}
				w.Header().Set("Content-Type", "audio/wav")
				http.ServeFile(w, r, target)
				return
			}
			http.NotFound(w, r)
		})
	}
}

func withStaticAssets(meetingsRoot, assetsRoot, dictationRoot string) application.Middleware {
	return func(next http.Handler) http.Handler {
		return meetingAudioMiddleware(meetingsRoot)(
			noteAssetsMiddleware(assetsRoot)(dictationAudioMiddleware(dictationRoot)(next)),
		)
	}
}

func main() {
	configureLinuxDisplay()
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
	app.MigrateAppData(dataDir)
	settingsPath := filepath.Join(dataDir, "settings.json")
	dbStore, err := storepkg.Open(filepath.Join(dataDir, "oatara.db"))
	if err != nil {
		log.Fatal(err)
	}
	defer dbStore.CloseDB()
	app.MigrateNoteAssets(dataDir, dbStore)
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
			Middleware: withStaticAssets(filepath.Join(dataDir, "meetings"), filepath.Join(dataDir, "note-assets"), filepath.Join(dataDir, "dictation")),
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
	startHidden := false
	for _, arg := range os.Args[1:] {
		if arg == "--hidden" {
			startHidden = true
			break
		}
	}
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
		Hidden:           startHidden && !needsOnboarding,
	})

	// macOS parity with the Tauri shell: closing the main window hides it and
	// the tray keeps the app reachable. The panel closes normally.
	if runtime.GOOS == "darwin" {
		mainWindow.RegisterHook(events.Common.WindowClosing, func(event *application.WindowEvent) {
			event.Cancel()
			mainWindow.Hide()
		})
	}

	// Overlay webviews cost about 30 MB each while they exist. Create them
	// only when visible, and close them when hidden so background use keeps
	// only the main window and the Go process.
	var (
		pillWindow      application.Window
		panelWindow     application.Window
		dictationWindow application.Window
	)
	recording := false
	var mainFocused atomic.Bool
	mainFocused.Store(true)
	pillW, pillH := 48, 136
	pillCX, pillCY, havePillPos := 0, 0, false
	edge := "side"
	expectX, expectY, expectSet := 0, 0, false
	lastPlace := time.Time{}
	var orientTimer *time.Timer
	panelOpen := false
	panelH := 340
	dictationActive := false
	dictationMode := ""
	var dictationHideTimer *time.Timer
	const dictationW, dictationH = 360, 88

	var placePill func(application.Window, int, int)
	var placePanel func(application.Window, application.Window)
	var emitPillOrientation func()
	var ensurePill func() application.Window
	var ensurePanel func() application.Window
	near := func(a, b int) bool {
		d := a - b
		if d < 0 {
			d = -d
		}
		return d <= 2
	}

	ensurePill = func() application.Window {
		if pillWindow != nil {
			return pillWindow
		}
		if existing, ok := wailsApp.Window.GetByName("pill"); ok {
			pillWindow = existing
			return existing
		}
		// Floating recording pill: brand icon only, visible while recording
		// runs and the main window lacks focus. Near the top or bottom edge
		// it rotates horizontal; elsewhere it stays vertical.
		w := wailsApp.Window.NewWithOptions(application.WebviewWindowOptions{
			Title:            "Oatara recording",
			Name:             "pill",
			Width:            48,
			Height:           136,
			Frameless:        true,
			AlwaysOnTop:      true,
			DisableResize:    true,
			Hidden:           true,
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
		w.RegisterHook(events.Common.WindowClosing, func(*application.WindowEvent) {
			if pillWindow == w {
				pillWindow = nil
			}
		})
		// A double-click on the drag region zooms the window. Both overlay
		// windows keep fixed sizes, so any other size snaps back at once.
		w.RegisterHook(events.Common.WindowDidResize, func(*application.WindowEvent) {
			width, height := w.Size()
			if width != pillW || height != pillH {
				w.SetSize(pillW, pillH)
				placePill(w, pillW, pillH)
			}
		})
		w.RegisterHook(events.Common.WindowDidMove, func(*application.WindowEvent) {
			// Programmatic placements also fire DidMove. Trust only a settled
			// position away from the expected spot as a user drag. Zoom and
			// snap-back events settle back at the expected spot and no-op.
			x, y := w.Position()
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
				x, y := w.Position()
				if expectSet && near(x, expectX) && near(y, expectY) {
					return
				}
				screen := wailsApp.Screen.GetPrimary()
				if screen == nil {
					return
				}
				area := screen.WorkArea
				cw, ch := w.Size()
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
						placePanel(w, ensurePanel())
					}
					return
				}
				if newEdge != "side" {
					pillW, pillH = 136, 48
				} else {
					pillW, pillH = 48, 136
				}
				w.SetSize(pillW, pillH)
				placePill(w, pillW, pillH)
				emitPillOrientation()
				if panelOpen {
					placePanel(w, ensurePanel())
				}
			})
		})
		pillWindow = w
		return w
	}

	ensurePanel = func() application.Window {
		if panelWindow != nil {
			return panelWindow
		}
		if existing, ok := wailsApp.Window.GetByName("snapshot-panel"); ok {
			panelWindow = existing
			return existing
		}
		// Snapshot panel: a separate floating overlay beside the pill. The
		// pill window never resizes, so no plate shows behind the panel.
		w := wailsApp.Window.NewWithOptions(application.WebviewWindowOptions{
			Title:            "Oatara snapshots",
			Name:             "snapshot-panel",
			Width:            320,
			Height:           panelH,
			Frameless:        true,
			AlwaysOnTop:      true,
			DisableResize:    true,
			Hidden:           true,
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
		w.RegisterHook(events.Common.WindowClosing, func(*application.WindowEvent) {
			if panelWindow == w {
				panelWindow = nil
			}
		})
		w.RegisterHook(events.Common.WindowDidResize, func(*application.WindowEvent) {
			width, height := w.Size()
			if width != 320 || height != panelH {
				w.SetSize(320, panelH)
				if panelOpen {
					placePanel(ensurePill(), w)
				}
			}
		})
		panelWindow = w
		return w
	}

	ensureDictation := func() application.Window {
		if dictationWindow != nil {
			return dictationWindow
		}
		if existing, ok := wailsApp.Window.GetByName("dictation"); ok {
			dictationWindow = existing
			return existing
		}
		// Floating dictation status: visible while system-wide dictation runs
		// outside the main window.
		w := wailsApp.Window.NewWithOptions(application.WebviewWindowOptions{
			Title:            "Oatara dictation",
			Name:             "dictation",
			Width:            dictationW,
			Height:           dictationH,
			Frameless:        true,
			AlwaysOnTop:      true,
			DisableResize:    true,
			Hidden:           true,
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
		w.RegisterHook(events.Common.WindowClosing, func(*application.WindowEvent) {
			if dictationWindow == w {
				dictationWindow = nil
			}
		})
		dictationWindow = w
		return w
	}

	hidePill := func() {
		if pillWindow == nil {
			return
		}
		w := pillWindow
		pillWindow = nil
		w.Close()
	}
	hidePanel := func() {
		if panelWindow == nil {
			return
		}
		w := panelWindow
		panelWindow = nil
		w.Close()
	}
	hideDictation := func() {
		if dictationWindow == nil {
			return
		}
		w := dictationWindow
		dictationWindow = nil
		w.Close()
	}

	placePill = func(w application.Window, width, height int) {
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
			w.SetPosition(x, y)
		}
	}
	placeDictation := func(w application.Window) {
		screen := wailsApp.Screen.GetPrimary()
		if screen == nil {
			return
		}
		area := screen.WorkArea
		x := area.X + (area.Width-dictationW)/2
		y := area.Y + 20
		w.SetPosition(x, y)
	}
	emitPillOrientation = func() {
		orientation := "vertical"
		if pillW > pillH {
			orientation = "horizontal"
		}
		wailsApp.Event.Emit("pill:orientation", map[string]any{"orientation": orientation, "edge": edge})
	}
	emitPanelState := func() {
		wailsApp.Event.Emit("pill:panel", map[string]any{"open": panelOpen})
	}
	syncDictationOverlay := func() {
		if dictationActive && dictationMode == "system" && !mainFocused.Load() {
			w := ensureDictation()
			placeDictation(w)
			w.Show()
		} else {
			hideDictation()
		}
	}
	syncPill := func() {
		if recording && !mainFocused.Load() {
			w := ensurePill()
			w.SetSize(pillW, pillH)
			placePill(w, pillW, pillH)
			w.Show()
			emitPillOrientation()
		} else {
			hidePill()
			if panelOpen {
				panelOpen = false
				hidePanel()
				emitPanelState()
			}
		}
	}
	placePanel = func(pill, panel application.Window) {
		screen := wailsApp.Screen.GetPrimary()
		if screen == nil {
			return
		}
		area := screen.WorkArea
		x, y := pill.Position()
		w, h := pill.Size()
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
		panel.SetPosition(px, py)
	}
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
	trayUpcoming := func() []app.CalendarEvent {
		limit := 6
		return appState.UpcomingEvents(&limit)
	}
	enableChrome := func() {
		wailsApp.Menu.SetApplicationMenu(app.BuildAppMenu(onMenuCommand))
		if tray == nil {
			tray = app.SetupTray(wailsApp, trayColorIcon, trayTemplateIcon, func() bool { return false }, trayUpcoming, onMenuCommand)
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
				hideDictation()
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
			pill := ensurePill()
			panel := ensurePanel()
			placePanel(pill, panel)
			panel.Show()
		} else {
			hidePanel()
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
		if panelWindow == nil {
			return
		}
		// Keep the top edge fixed when the panel resizes so it does not slide.
		panelWindow.SetSize(320, panelH)
	}
	appState.TrayRefresh = func(active bool) {
		recording = active
		syncPill()
		if tray != nil {
			app.RefreshTrayMenu(tray, active, trayUpcoming, onMenuCommand)
		}
	}
	var shortcutMu sync.Mutex
	registeredShortcut := ""
	registeredPasteLast := ""
	syncDictationShortcut := func() error {
		shortcutMu.Lock()
		defer shortcutMu.Unlock()
		settings := appState.GetSettings()
		next := ""
		if settings.DictationMode == "system" {
			next = strings.TrimSpace(settings.DictationShortcut)
		}
		nextPasteLast := strings.TrimSpace(settings.DictationPasteLastShortcut)
		if next == registeredShortcut && nextPasteLast == registeredPasteLast {
			return nil
		}
		if wailsApp.GlobalShortcut == nil {
			if next == "" && nextPasteLast == "" {
				return nil
			}
			return fmt.Errorf("Global shortcuts are not supported on this system")
		}
		if next != registeredShortcut {
			if registeredShortcut != "" {
				_ = wailsApp.GlobalShortcut.Unregister(registeredShortcut)
				registeredShortcut = ""
			}
			if next != "" {
				shortcut := next
				if err := wailsApp.GlobalShortcut.Register(next, func() {
					if mainFocused.Load() {
						return
					}
					appState.HandleSystemDictationShortcut(shortcut)
				}); err != nil {
					return err
				}
				registeredShortcut = next
			}
		}
		if nextPasteLast != registeredPasteLast {
			if registeredPasteLast != "" {
				_ = wailsApp.GlobalShortcut.Unregister(registeredPasteLast)
				registeredPasteLast = ""
			}
			if nextPasteLast != "" {
				if err := wailsApp.GlobalShortcut.Register(nextPasteLast, func() {
					appState.PasteLastDictation()
				}); err != nil {
					return err
				}
				registeredPasteLast = nextPasteLast
			}
		}
		return nil
	}
	appState.OnDictationConfigChanged = syncDictationShortcut
	if err := syncDictationShortcut(); err != nil {
		appState.SetDictationShortcutError(err.Error())
	}
	go func() {
		// Convert legacy WAV files before crash recovery touches the same folders.
		app.ConvertLibraryAudio(filepath.Join(dataDir, "meetings"))
		app.RecoverUnfinished(appState)
	}()

	// Run the application. This blocks until the application has been exited.
	runErr := wailsApp.Run()

	// If an error occurred while running the application, log it and exit.
	if runErr != nil {
		log.Fatal(runErr)
	}
}
