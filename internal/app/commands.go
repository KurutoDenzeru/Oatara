package app

// Application state and misc commands. Domain commands live in
// meetings_cmds.go, notes_cmds.go, templates_cmds.go, and os_cmds.go.

import (
	"com.oatara.app/internal/audio"
	"crypto/rand"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"os/exec"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"com.oatara.app/internal/osintegrate"

	"github.com/wailsapp/wails/v3/pkg/application"
)

// RecordingStatus mirrors the Rust payload.
type RecordingStatus struct {
	Active        bool    `json:"active"`
	MeetingID     *string `json:"meetingId"`
	ElapsedMs     uint64  `json:"elapsedMs"`
	MicLevel      float32 `json:"micLevel"`
	SystemLevel   float32 `json:"systemLevel"`
	MicStarted    bool    `json:"micStarted"`
	MicOn         bool    `json:"micOn"`
	SystemStarted bool    `json:"systemStarted"`
	SystemOn      bool    `json:"systemOn"`
	Paused        bool    `json:"paused"`
}

// StopResult returns the settled meeting plus warnings.
type StopResult struct {
	Meeting  MeetingDetail `json:"meeting"`
	Warnings []string      `json:"warnings"`
}

// ChatAnswer is one answered question.
type ChatAnswer struct {
	Answer       string       `json:"answer"`
	Sources      []ChatSource `json:"sources"`
	Conversation string       `json:"conversation"`
}

// StartOptions mirrors the frontend start payload.
type StartOptions struct {
	Title    *string `json:"title"`
	App      *string `json:"app"`
	Language *string `json:"language"`
	Mic      *bool   `json:"mic"`
	System   *bool   `json:"system"`
}

// UpdateCheck mirrors the GitHub release check payload.
type UpdateCheck struct {
	Newer   bool   `json:"newer"`
	Current string `json:"current"`
	Latest  string `json:"latest"`
	URL     string `json:"url"`
}

// AppState holds the live app state the commands share.
type AppState struct {
	Store        *Store
	SettingsPath string
	ModelsRoot   string
	MeetingsRoot string
	DataDir      string
	Semantic     *Semantic

	storeMu    sync.Mutex
	settingsMu sync.Mutex
	settings   Settings

	recorderMu sync.Mutex
	recorder   *Recorder
	activeID   *string

	// Emit sends frontend events; nil drops them.
	Emit func(event string, payload any)
	// TrayRefresh swaps the tray menu after recording changes.
	TrayRefresh func(recording bool)
	// MainWindow shows the main window; set from main.
	MainWindow func()
	// PillExpand grows or shrinks the recording pill window; set from main.
	PillExpand func(expanded bool)
	// PillPanelHeight resizes the snapshot panel window to fit content.
	PillPanelHeight func(height int)
	// OnOnboarded closes onboarding, shows the main window, and enables
	// the tray and app menu. Set from main.
	OnOnboarded func()
	// OnOpenOnboarding shows the onboarding window; set from main.
	OnOpenOnboarding func()
	// Quit exits the app; set from main.
	Quit func()
	// Dialog shows save dialogs; set from main.
	Dialog *application.DialogManager

	chatCancelsMu sync.Mutex
	chatCancels   map[string]*atomic.Bool
	indexRunning  atomic.Bool
	icsMu         sync.Mutex
	icsCache      map[string]icsCacheEntry
	snapMu        sync.Mutex
	snapStop      chan struct{}
	screenMu      sync.Mutex
	screenRec     *screenRecording
	indexMu       sync.Mutex
	indexTimer    *time.Timer
	backupRunning atomic.Bool
	downloadDone  atomic.Int64

	dictationMu          sync.Mutex
	dictation            *dictationSession
	dictationCfgMu       sync.Mutex
	dictationShortcut    string // registration error, empty when healthy
	historyMu            sync.Mutex
	dictationTelemetryMu sync.Mutex
	dictationTapMu       sync.Mutex
	dictationLastTap     time.Time
	dictationHoldSeq     atomic.Uint64
	chatPrivateMu        sync.Mutex
	chatPrivateConvs     []Conversation
	chatPrivateTurns     map[string][]StoredTurn
	chatPrivateTurnID    int64

	// ClipboardSet and ClipboardGet are wired by the desktop shell.
	ClipboardSet func(text string) bool
	ClipboardGet func() (string, bool)
	// OnDictationConfigChanged rebinds the global shortcut after settings save.
	OnDictationConfigChanged func() error
	// OnDictationActive drives the floating system overlay.
	OnDictationActive func(active bool, mode string)
}

// NewAppState builds state from loaded settings and the store.
func NewAppState(store *Store, settings Settings, settingsPath, modelsRoot, meetingsRoot, dataDir string) *AppState {
	pruneLegacyCacheFiles(modelsRoot)
	semantic := NewSemantic(dataDir)
	if store != nil {
		semantic.AttachDB(store.DB())
	}
	return &AppState{
		Store:        store,
		SettingsPath: settingsPath,
		ModelsRoot:   modelsRoot,
		MeetingsRoot: meetingsRoot,
		DataDir:      dataDir,
		settings:     settings,
		Semantic:     semantic,
		chatCancels:  map[string]*atomic.Bool{},
	}
}

func (s *AppState) emit(event string, payload any) {
	if s.Emit != nil {
		s.Emit(event, payload)
	}
}

// reportDownloadProgress emits the event. The Dock bar stays out of
// model downloads: the OS icon must keep the app identity.
func (s *AppState) reportDownloadProgress(family string, done, total uint64, phase ...string) {
	payload := map[string]any{"family": family, "done": done, "total": total}
	if len(phase) > 0 && phase[0] != "" {
		payload["phase"] = phase[0]
	}
	s.emit("model:progress", payload)
}

// finishDownload bumps the badge and emits the done event.
func (s *AppState) finishDownload(name string) {
	count := int(s.downloadDone.Add(1))
	SetDockBadgeCount(count)
	s.emit("model:done", map[string]any{"name": name, "count": count})
}

// ClearDownloadBadge clears the Dock badge after a Models visit.
func (s *AppState) ClearDownloadBadge() {
	s.downloadDone.Store(0)
	SetDockBadgeCount(0)
}

// DownloadBadgeCount returns the pending download count.
func (s *AppState) DownloadBadgeCount() int64 {
	return s.downloadDone.Load()
}

func newUUIDv4() string {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		panic(err)
	}
	b[6] = (b[6] & 0x0f) | 0x40
	b[8] = (b[8] & 0x3f) | 0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:16])
}

func fileExists(path string) bool {
	if _, err := os.Stat(path); err == nil {
		return true
	}
	return false
}

func isAlphaNum(r rune) bool {
	return (r >= '0' && r <= '9') || (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || r > 127
}

func (s *AppState) currentSettings() Settings {
	s.settingsMu.Lock()
	defer s.settingsMu.Unlock()
	return s.settings
}

// mutSettings applies a settings mutation and persists it.
func (s *AppState) mutSettings(change func(*Settings)) {
	s.settingsMu.Lock()
	change(&s.settings)
	full := s.settings
	s.settingsMu.Unlock()
	_ = saveSettingsFile(s.SettingsPath, full)
}

func (s *AppState) withStore(run func(*Store) error) error {
	s.storeMu.Lock()
	defer s.storeMu.Unlock()
	return run(s.Store)
}

// --- Settings ---

// GetSettings returns masked settings for the UI.
func (s *AppState) GetSettings() Settings {
	return masked(s.currentSettings())
}

// SaveSettings persists settings and broadcasts the masked copy.
func (s *AppState) SaveSettings(next Settings) (Settings, error) {
	previous := s.currentSettings()
	if err := saveSettingsFile(s.SettingsPath, next); err != nil {
		return Settings{}, err
	}
	full := next
	HydrateSecrets(&full)
	s.settingsMu.Lock()
	s.settings = full
	s.settingsMu.Unlock()
	if previous.LaunchAtLogin != full.LaunchAtLogin {
		if err := osintegrate.SetLaunchAtLogin(full.LaunchAtLogin); err != nil {
			return Settings{}, err
		}
	}
	out := masked(full)
	s.emit("settings:changed", out)
	if s.OnDictationConfigChanged != nil {
		err := s.OnDictationConfigChanged()
		message := ""
		if err != nil {
			message = err.Error()
		}
		s.SetDictationShortcutError(message)
	}
	return out, nil
}

// --- Misc commands ---

func (s *AppState) Platform() string {
	// The frontend compares against the public platform names: macos, not darwin.
	if runtime.GOOS == "darwin" {
		return "macos"
	}
	return runtime.GOOS
}

// appVersion is the running build version.
const appVersion = "0.1.0"

func (s *AppState) AppVersion() string {
	return appVersion
}

func (s *AppState) LanguagesCmd() []Language {
	return LanguagesV1
}

func (s *AppState) OpenURL(url string) error {
	trimmed := strings.TrimSpace(url)
	if !strings.HasPrefix(trimmed, "https://") && !strings.HasPrefix(trimmed, "http://") {
		return fmt.Errorf("Only http links can be opened")
	}
	var program string
	var args []string
	switch runtime.GOOS {
	case "darwin":
		program = "open"
		args = []string{trimmed}
	case "windows":
		program = "rundll32"
		args = []string{"url.dll,FileProtocolHandler", trimmed}
	default:
		program = "xdg-open"
		args = []string{trimmed}
	}
	if err := exec.Command(program, args...).Start(); err != nil {
		return fmt.Errorf("Could not open the link: %s", err)
	}
	return nil
}

func newerThanVersion(latest, current string) bool {
	parse := func(text string) []int64 {
		parts := strings.Split(text, ".")
		out := make([]int64, len(parts))
		for i, part := range parts {
			value, err := strconv.ParseUint(part, 10, 64)
			if err != nil {
				value = 0
			}
			out[i] = int64(value)
		}
		return out
	}
	a := parse(latest)
	b := parse(current)
	length := len(a)
	if len(b) > length {
		length = len(b)
	}
	for i := 0; i < length; i++ {
		var left, right int64
		if i < len(a) {
			left = a[i]
		}
		if i < len(b) {
			right = b[i]
		}
		if left != right {
			return left > right
		}
	}
	return false
}

func (s *AppState) CheckUpdate() (UpdateCheck, error) {
	current := appVersion
	client := &http.Client{Timeout: 8 * time.Second}
	req, err := http.NewRequest(http.MethodGet, "https://api.github.com/repos/KurutoDenzeru/Oatara/releases/latest", nil)
	if err != nil {
		return UpdateCheck{}, err
	}
	req.Header.Set("User-Agent", "Oatara/"+current)
	req.Header.Set("Accept", "application/vnd.github+json")
	resp, err := client.Do(req)
	if err != nil {
		return UpdateCheck{}, err
	}
	defer resp.Body.Close()
	if resp.StatusCode/100 != 2 {
		return UpdateCheck{}, fmt.Errorf("GitHub answered HTTP %s", resp.Status)
	}
	var value map[string]any
	if err := json.NewDecoder(resp.Body).Decode(&value); err != nil {
		return UpdateCheck{}, err
	}
	latest := strings.TrimPrefix(jsonStr(value["tag_name"]), "v")
	url := jsonStr(value["html_url"])
	if url == "" {
		url = "https://github.com/KurutoDenzeru/Oatara/releases"
	}
	return UpdateCheck{Newer: newerThanVersion(latest, current), Current: current, Latest: latest, URL: url}, nil
}

func (s *AppState) ModelsRootPath() string {
	return s.ModelsRoot
}

func (s *AppState) ListMicrophones() []string {
	return audio.InputDevices()
}

// SwitchMicCmd swaps the microphone source mid-recording.
func (s *AppState) SwitchMicCmd(device *string) error {
	s.recorderMu.Lock()
	recorder := s.recorder
	s.recorderMu.Unlock()
	if recorder == nil {
		return fmt.Errorf("No recording active")
	}
	return recorder.SwitchMicDevice(device)
}

func (s *AppState) InstalledAgents(commands []string) []bool {
	out := make([]bool, len(commands))
	for i, command := range commands {
		out[i] = AcpCommandInstalled(command)
	}
	return out
}

func defaultTitle(startedAt string) string {
	stamp := startedAt
	if parsed, err := time.Parse(time.RFC3339, startedAt); err == nil {
		stamp = parsed.Format("Mon 02 Jan, 15:04")
	}
	return "Meeting " + stamp
}

func slugify(title, fallback string) string {
	var b strings.Builder
	for _, r := range title {
		if isAlphaNum(r) {
			b.WriteRune(r)
		} else {
			b.WriteRune('-')
		}
	}
	slug := strings.ToLower(strings.Trim(b.String(), "-"))
	if slug == "" {
		return fallback
	}
	return slug
}
