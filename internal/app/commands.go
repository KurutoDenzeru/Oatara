package app

// Application command flows (state,
// settings, meetings, folders, notes, recipes, calendar passthrough).
// Recording and chat flows live in flows.go.

import (
	"com.muesli.app/internal/audio"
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

	"path/filepath"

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
	indexMu       sync.Mutex
	indexTimer    *time.Timer
	backupRunning atomic.Bool
	downloadDone  atomic.Int64
}

// NewAppState builds state from loaded settings and the store.
func NewAppState(store *Store, settings Settings, settingsPath, modelsRoot, meetingsRoot, dataDir string) *AppState {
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
func (s *AppState) reportDownloadProgress(family string, done, total uint64) {
	s.emit("model:progress", map[string]any{
		"family": family, "done": done, "total": total,
	})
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
	if err := saveSettingsFile(s.SettingsPath, next); err != nil {
		return Settings{}, err
	}
	full := next
	HydrateSecrets(&full)
	s.settingsMu.Lock()
	s.settings = full
	s.settingsMu.Unlock()
	out := masked(full)
	s.emit("settings:changed", out)
	return out, nil
}

// --- Permissions and calendar passthrough ---

func (s *AppState) Permissions() Permissions {
	return permissionStatus()
}

// RequestMicrophoneAccess asks for microphone access and reports the decision.
func (s *AppState) RequestMicrophoneAccess() bool {
	return requestMicrophone()
}

func (s *AppState) OpenScreenRecordingSettings() Permissions {
	return openScreenRecordingSettings()
}

func (s *AppState) OpenCalendarSettings() {
	openCalendarSettings()
}

func (s *AppState) OpenInternetAccounts() {
	openInternetAccounts()
}

func (s *AppState) CalendarStatus() CalendarStatus {
	return calendarStatusNow()
}

func (s *AppState) RequestCalendarAccess() CalendarStatus {
	return calendarRequestAccess()
}

func (s *AppState) UpcomingEvents(limit *int) []CalendarEvent {
	settings := s.currentSettings()
	if !settings.CalendarEnabled {
		return []CalendarEvent{}
	}
	n := 4
	if limit != nil {
		n = *limit
	}
	if n < 1 {
		n = 1
	}
	if n > 50 {
		n = 50
	}
	return calendarUpcoming(n, settings.CalendarIDs)
}

func (s *AppState) CalendarCalendars() []CalendarInfo {
	return calendarList()
}

func (s *AppState) CreateCalendarEvent(event NewCalendarEvent) (CalendarEvent, error) {
	return calendarCreate(event)
}

func (s *AppState) UpdateCalendarEvent(id string, edit CalendarEventEdit) (CalendarEvent, error) {
	return calendarUpdate(id, edit)
}

func (s *AppState) DeleteCalendarEvent(id string) error {
	return calendarRemove(id)
}

func (s *AppState) DetectMeeting() *DetectedMeeting {
	return detectMeeting()
}

// --- Meetings and folders ---

func (s *AppState) ListMeetingsCmd(query string, folder *string) ([]MeetingListItem, error) {
	var out []MeetingListItem
	err := s.withStore(func(st *Store) error {
		items, err := st.ListMeetings(query, folder)
		out = items
		return err
	})
	return out, err
}

func (s *AppState) ListFoldersCmd() ([]Folder, error) {
	var out []Folder
	err := s.withStore(func(st *Store) error {
		folders, err := st.ListFolders()
		out = folders
		return err
	})
	return out, err
}

func (s *AppState) CreateFolderCmd(name, color string, parent *string) (Folder, error) {
	var folder Folder
	err := s.withStore(func(st *Store) error {
		created, err := st.CreateFolder(name, color, parent)
		folder = created
		return err
	})
	return folder, err
}

func (s *AppState) SetFolderColorCmd(id, color string) error {
	return s.withStore(func(st *Store) error { return st.SetFolderColor(id, color) })
}

func (s *AppState) MoveFolderCmd(id string, up bool) error {
	err := s.withStore(func(st *Store) error { return st.MoveFolder(id, up) })
	if err == nil {
		s.emit("meetings:changed", nil)
	}
	return err
}

func (s *AppState) ReorderFoldersCmd(ids []string) error {
	err := s.withStore(func(st *Store) error { return st.ReorderFolders(ids) })
	if err == nil {
		s.emit("meetings:changed", nil)
	}
	return err
}

func (s *AppState) RenameFolderCmd(id, name string) error {
	return s.withStore(func(st *Store) error { return st.RenameFolder(id, name) })
}

func (s *AppState) SetFolderParentCmd(id string, parent *string) error {
	return s.withStore(func(st *Store) error { return st.SetFolderParent(id, parent) })
}

func (s *AppState) DeleteFolderCmd(id string) error {
	err := s.withStore(func(st *Store) error { return st.DeleteFolder(id) })
	if err == nil {
		s.emit("meetings:changed", nil)
	}
	return err
}

// SetFolderShareCmd marks a folder shared or private.
func (s *AppState) SetFolderShareCmd(id string, shared bool, mode string) error {
	err := s.withStore(func(st *Store) error { return st.SetFolderShare(id, shared, mode) })
	if err == nil {
		s.emit("meetings:changed", nil)
	}
	return err
}
func (s *AppState) SetMeetingFolderCmd(id string, folder *string) (MeetingDetail, error) {
	var detail MeetingDetail
	err := s.withStore(func(st *Store) error {
		if err := st.SetFolder(id, folder); err != nil {
			return err
		}
		loaded, err := st.Detail(id)
		detail = loaded
		return err
	})
	if err == nil {
		s.refreshSemantics(id)
	}
	return detail, err
}

func (s *AppState) GetMeetingCmd(id string) (MeetingDetail, error) {
	var detail MeetingDetail
	err := s.withStore(func(st *Store) error {
		loaded, err := st.Detail(id)
		detail = loaded
		return err
	})
	if err != nil {
		return detail, err
	}
	s.recorderMu.Lock()
	active := s.activeID
	s.recorderMu.Unlock()
	if active != nil && *active == id {
		detail.CanRecover = false
	}
	return detail, nil
}

func (s *AppState) DashboardStatsCmd() (DashboardStats, error) {
	var stats DashboardStats
	err := s.withStore(func(st *Store) error {
		loaded, err := st.Stats()
		stats = loaded
		return err
	})
	return stats, err
}

func (s *AppState) RenameMeetingCmd(id, title string) (MeetingDetail, error) {
	var detail MeetingDetail
	err := s.withStore(func(st *Store) error {
		if err := st.RenameMeeting(id, title); err != nil {
			return err
		}
		loaded, err := st.Detail(id)
		detail = loaded
		return err
	})
	if err == nil {
		s.refreshSemantics(id)
	}
	return detail, err
}

func (s *AppState) SetItemDoneCmd(id string, itemID int64, done bool) (MeetingDetail, error) {
	var detail MeetingDetail
	err := s.withStore(func(st *Store) error {
		if err := st.SetItemDone(id, itemID, done); err != nil {
			return err
		}
		loaded, err := st.Detail(id)
		detail = loaded
		return err
	})
	return detail, err
}

func (s *AppState) DeleteMeetingCmd(id string) error {
	return s.withStore(func(st *Store) error { return st.TrashMeeting(id) })
}
func (s *AppState) hardDeleteMeeting(id string) error {
	var dir *string
	var stale []int64
	err := s.withStore(func(st *Store) error {
		found, err := st.MeetingDir(id)
		if err != nil {
			return err
		}
		dir = found
		staleIDs, err := st.InvalidateChunks(id)
		if err != nil {
			return err
		}
		stale = staleIDs
		return st.DeleteMeeting(id)
	})
	if err != nil {
		return err
	}
	if len(stale) > 0 {
		_ = s.Semantic.Remove(stale)
	}
	if dir != nil {
		if _, err := removeMeetingDir(s.MeetingsRoot, *dir); err != nil {
			return err
		}
	}
	return nil
}

// TrashMeetingCmd moves one meeting to the trash.
func (s *AppState) TrashMeetingCmd(id string) error {
	return s.withStore(func(st *Store) error { return st.TrashMeeting(id) })
}

// RestoreMeetingCmd brings one trashed meeting back.
func (s *AppState) RestoreMeetingCmd(id string) error {
	return s.withStore(func(st *Store) error { return st.RestoreMeeting(id) })
}

// DeleteMeetingForeverCmd permanently deletes one trashed meeting.
func (s *AppState) DeleteMeetingForeverCmd(id string) error {
	return s.hardDeleteMeeting(id)
}

// TrashNoteCmd moves one standalone note to the trash.
func (s *AppState) TrashNoteCmd(id string) error {
	return s.withStore(func(st *Store) error { return st.TrashNote(id) })
}

// RestoreNoteCmd brings one trashed note back.
func (s *AppState) RestoreNoteCmd(id string) error {
	return s.withStore(func(st *Store) error { return st.RestoreNote(id) })
}

// DeleteNoteForeverCmd permanently deletes one trashed note.
func (s *AppState) DeleteNoteForeverCmd(id string) error {
	return s.withStore(func(st *Store) error { return st.DeleteNote(id) })
}

// ListTrashCmd lists trashed meetings and notes.
func (s *AppState) ListTrashCmd() ([]TrashedItem, error) {
	var out []TrashedItem
	err := s.withStore(func(st *Store) error {
		items, err := st.ListTrash()
		out = items
		return err
	})
	return out, err
}

// PurgeTrashNow removes trash past the retention window.
func (s *AppState) PurgeTrashNow() {
	var ids []string
	err := s.withStore(func(st *Store) error {
		found, err := st.PurgeTrashOlder(30 * 24 * time.Hour)
		ids = found
		return err
	})
	if err != nil {
		return
	}
	for _, id := range ids {
		dir := filepath.Join(s.MeetingsRoot, id)
		_, _ = removeMeetingDir(s.MeetingsRoot, dir)
	}
}

func (s *AppState) SetMeetingNotesCmd(id, notes string) error {
	err := s.withStore(func(st *Store) error { return st.SetUserNotes(id, notes) })
	if err == nil {
		s.refreshSemantics(id)
	}
	return err
}

// SetMeetingSummaryCmd restores a summary after a chat edit undo.
func (s *AppState) SetMeetingSummaryCmd(id, summary string) error {
	err := s.withStore(func(st *Store) error { return st.SetSummary(id, summary) })
	if err == nil {
		s.refreshSemantics(id)
	}
	return err
}

// SetEnhancedSummaryCmd restores enhanced notes after a chat edit undo.
func (s *AppState) SetEnhancedSummaryCmd(id, summary string) error {
	err := s.withStore(func(st *Store) error { return st.SetEnhancedSummary(id, summary) })
	if err == nil {
		s.refreshSemantics(id)
	}
	return err
}

func (s *AppState) SetSpeakersCmd(id string, speakers map[string]string) (MeetingDetail, error) {
	var detail MeetingDetail
	err := s.withStore(func(st *Store) error {
		if err := st.SetSpeakers(id, speakers); err != nil {
			return err
		}
		loaded, err := st.Detail(id)
		detail = loaded
		return err
	})
	if err == nil {
		s.refreshSemantics(id)
	}
	return detail, err
}

// EnrollSpeakerCmd stores one consented voice print from a meeting clip.
// The clip comes from this meeting audio. Consent must be true.
func (s *AppState) EnrollSpeakerCmd(meetingID, name string, consent bool) error {
	if !consent {
		return fmt.Errorf("voice enrollment needs consent")
	}
	var dir string
	err := s.withStore(func(st *Store) error {
		found, err := st.MeetingDir(meetingID)
		if err != nil {
			return err
		}
		if found == nil {
			return fmt.Errorf("Meeting %s does not exist", meetingID)
		}
		dir = *found
		return nil
	})
	if err != nil {
		return err
	}
	clip := filepath.Join(dir, "mic.wav")
	if !fileExists(clip) {
		clip = filepath.Join(dir, "mixed.wav")
	}
	return EnrollSpeaker(s.ModelsRoot, clip, name, consent)
}

// EnrolledSpeakersCmd lists enrolled voice names for the speakers dialog.
func (s *AppState) EnrolledSpeakersCmd() ([]string, error) {
	speakers, err := LoadVoiceprints(s.ModelsRoot)
	if err != nil {
		return nil, err
	}
	names := make([]string, 0, len(speakers))
	for _, speaker := range speakers {
		names = append(names, speaker.Name)
	}
	return names, nil
}

func (s *AppState) refreshSemantics(meetingID string) {
	var ids []int64
	_ = s.withStore(func(st *Store) error {
		found, err := st.InvalidateChunks(meetingID)
		ids = found
		return err
	})
	if len(ids) > 0 {
		_ = s.Semantic.Remove(ids)
	}
	s.scheduleSemanticIndex()
}

// --- Notes ---

func (s *AppState) ListNotesCmd() ([]Note, error) {
	var out []Note
	err := s.withStore(func(st *Store) error {
		notes, err := st.ListNotes()
		out = notes
		return err
	})
	return out, err
}

// SearchNotesCmd returns notes matching a term in title or body.
func (s *AppState) SearchNotesCmd(query string) ([]Note, error) {
	var out []Note
	err := s.withStore(func(st *Store) error {
		notes, err := st.SearchNotes(query)
		out = notes
		return err
	})
	return out, err
}

func (s *AppState) SaveNoteCmd(note Note) (Note, error) {
	var out Note
	err := s.withStore(func(st *Store) error {
		saved, err := st.UpsertNote(note)
		out = saved
		return err
	})
	return out, err
}

func (s *AppState) RenameNoteCmd(id, title string) error {
	return s.withStore(func(st *Store) error { return st.SetNoteTitle(id, title) })
}

func (s *AppState) PinNoteCmd(id string, pinned bool) error {
	return s.withStore(func(st *Store) error { return st.SetNotePinned(id, pinned) })
}

func (s *AppState) SetNoteFolderCmd(id string, folderID *string) error {
	return s.withStore(func(st *Store) error { return st.SetNoteFolder(id, folderID) })
}

// SaveNoteAssetCmd stores one pasted or dropped note image and
// returns the URL the editor embeds for it.
func (s *AppState) SaveNoteAssetCmd(data []byte, ext string) (string, error) {
	ext = strings.TrimPrefix(strings.ToLower(strings.TrimSpace(ext)), ".")
	switch ext {
	case "png", "jpg", "jpeg", "gif", "webp":
	default:
		return "", fmt.Errorf("That image type is not supported")
	}
	if len(data) == 0 {
		return "", fmt.Errorf("That image is empty")
	}
	if len(data) > 5<<20 {
		return "", fmt.Errorf("That image is too large")
	}
	dir := filepath.Join(s.DataDir, "note-assets")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", err
	}
	name := newUUIDv4() + "." + ext
	if err := os.WriteFile(filepath.Join(dir, name), data, 0o644); err != nil {
		return "", err
	}
	return "/note-assets/" + name, nil
}

func (s *AppState) DeleteNoteCmd(id string) error {
	return s.withStore(func(st *Store) error { return st.DeleteNote(id) })
}

// --- Recipes ---

func (s *AppState) ListRecipesCmd() []Recipe {
	settings := s.currentSettings()
	return ListRecipes(settings.Recipes, settings.FavoriteRecipes)
}

// SaveRecipeCmd stores a custom recipe. Saving under a builtin id
// stores a local override that shadows the builtin everywhere.
func (s *AppState) SaveRecipeCmd(recipe Recipe) ([]Recipe, error) {
	recipe.Builtin = false
	name := strings.TrimSpace(recipe.Name)
	if name == "" {
		return nil, fmt.Errorf("A recipe needs a name")
	}
	if strings.TrimSpace(recipe.Instructions) == "" {
		return nil, fmt.Errorf("A recipe needs instructions")
	}
	s.settingsMu.Lock()
	defer s.settingsMu.Unlock()
	settings := s.settings
	existing := false
	for _, entry := range settings.Recipes {
		if entry.ID == recipe.ID && strings.TrimSpace(recipe.ID) != "" {
			existing = true
			break
		}
	}
	if len(settings.Recipes) >= 20 && !existing {
		return nil, fmt.Errorf("The recipe list is full")
	}
	recipe.Name = name
	recipe.Favorite = false
	if strings.TrimSpace(recipe.ID) == "" {
		recipe.ID = newUUIDv4()
	}
	replaced := false
	for i := range settings.Recipes {
		if settings.Recipes[i].ID == recipe.ID {
			settings.Recipes[i] = recipe
			replaced = true
			break
		}
	}
	if !replaced {
		settings.Recipes = append(settings.Recipes, recipe)
	}
	if err := saveSettingsFile(s.SettingsPath, settings); err != nil {
		return nil, err
	}
	s.settings = settings
	return ListRecipes(settings.Recipes, settings.FavoriteRecipes), nil
}

func (s *AppState) DeleteRecipeCmd(id string) ([]Recipe, error) {
	s.settingsMu.Lock()
	defer s.settingsMu.Unlock()
	settings := s.settings
	hasOverride := false
	isBuiltin := false
	for _, entry := range builtinRecipes {
		if entry.id == id {
			isBuiltin = true
		}
	}
	for _, entry := range settings.Recipes {
		if entry.ID == id {
			hasOverride = true
		}
	}
	if isBuiltin && !hasOverride {
		return nil, fmt.Errorf("Builtin recipes cannot be deleted")
	}
	kept := []Recipe{}
	for _, entry := range settings.Recipes {
		if entry.ID != id {
			kept = append(kept, entry)
		}
	}
	settings.Recipes = kept
	favorites := []string{}
	for _, fav := range settings.FavoriteRecipes {
		if fav != id {
			favorites = append(favorites, fav)
		}
	}
	settings.FavoriteRecipes = favorites
	if settings.DefaultRecipe == id && !isBuiltin {
		settings.DefaultRecipe = ""
	}
	if err := saveSettingsFile(s.SettingsPath, settings); err != nil {
		return nil, err
	}
	s.settings = settings
	return ListRecipes(settings.Recipes, settings.FavoriteRecipes), nil
}

// SetRecipeFavoriteCmd toggles a recipe in the favorite lists.
func (s *AppState) SetRecipeFavoriteCmd(id string, favorite bool) ([]Recipe, error) {
	s.settingsMu.Lock()
	defer s.settingsMu.Unlock()
	settings := s.settings
	found := false
	for _, fav := range settings.FavoriteRecipes {
		if fav == id {
			found = true
		}
	}
	if favorite && !found {
		settings.FavoriteRecipes = append(settings.FavoriteRecipes, id)
	}
	if !favorite && found {
		kept := []string{}
		for _, fav := range settings.FavoriteRecipes {
			if fav != id {
				kept = append(kept, fav)
			}
		}
		settings.FavoriteRecipes = kept
	}
	if err := saveSettingsFile(s.SettingsPath, settings); err != nil {
		return nil, err
	}
	s.settings = settings
	return ListRecipes(settings.Recipes, settings.FavoriteRecipes), nil
}

// SetMeetingRecipeCmd stores the template picked for one meeting.
func (s *AppState) SetMeetingRecipeCmd(id string, recipeID *string) error {
	return s.withStore(func(st *Store) error {
		return st.SetMeetingRecipe(id, recipeID)
	})
}

// ListChatRecipesCmd returns saved chat prompts.
func (s *AppState) ListChatRecipesCmd() ([]ChatRecipe, error) {
	var out []ChatRecipe
	err := s.withStore(func(st *Store) error {
		recipes, err := st.ListChatRecipes()
		out = recipes
		return err
	})
	return out, err
}

// SaveChatRecipeCmd stores one saved chat prompt.
func (s *AppState) SaveChatRecipeCmd(recipe ChatRecipe) ([]ChatRecipe, error) {
	recipe.Name = strings.TrimSpace(recipe.Name)
	recipe.Prompt = strings.TrimSpace(recipe.Prompt)
	if recipe.Name == "" {
		return nil, fmt.Errorf("A chat recipe needs a name")
	}
	if recipe.Prompt == "" {
		return nil, fmt.Errorf("A chat recipe needs a prompt")
	}
	if recipe.ScopeMode != "single" {
		recipe.ScopeMode = "multiple"
	}
	if strings.TrimSpace(recipe.ID) == "" {
		recipe.ID = newUUIDv4()
		recipe.CreatedAt = nowRFC3339()
	}
	err := s.withStore(func(st *Store) error { return st.UpsertChatRecipe(recipe) })
	if err != nil {
		return nil, err
	}
	return s.ListChatRecipesCmd()
}

// DeleteChatRecipeCmd removes one saved chat prompt.
func (s *AppState) DeleteChatRecipeCmd(id string) ([]ChatRecipe, error) {
	err := s.withStore(func(st *Store) error { return st.DeleteChatRecipe(id) })
	if err != nil {
		return nil, err
	}
	return s.ListChatRecipesCmd()
}

// --- Misc commands ---

func (s *AppState) Platform() string {
	// The frontend compares against the public platform names: macos, not darwin.
	if runtime.GOOS == "darwin" {
		return "macos"
	}
	return runtime.GOOS
}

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
	req, err := http.NewRequest(http.MethodGet, "https://api.github.com/repos/KurutoDenzeru/Muesli/releases/latest", nil)
	if err != nil {
		return UpdateCheck{}, err
	}
	req.Header.Set("User-Agent", "Muesli/"+current)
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
		url = "https://github.com/KurutoDenzeru/Muesli/releases"
	}
	return UpdateCheck{Newer: newerThanVersion(latest, current), Current: current, Latest: latest, URL: url}, nil
}

func (s *AppState) ModelsRootPath() string {
	return s.ModelsRoot
}

func (s *AppState) ListMicrophones() []string {
	return audio.InputDevices()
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
