package app

// Settings persistence. Secrets move to the OS keychain.

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"github.com/zalando/go-keyring"
)

const keyringService = "com.oatara.app"

const secretPreserve = "__oatara_keychain__"

type Template struct {
	ID           string `json:"id"`
	Name         string `json:"name"`
	Instructions string `json:"instructions"`
	Builtin      bool   `json:"builtin"`
	Favorite     bool   `json:"favorite"`
}
type FavoriteModel struct {
	Source string `json:"source"`
	ID     string `json:"id"`
	Name   string `json:"name"`
}

type CustomProvider struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	BaseURL string `json:"baseUrl"`
	APIKey  string `json:"apiKey"`
	Shape   string `json:"shape"`
}

// DictationSnippet maps a spoken phrase to expanded text.
type DictationSnippet struct {
	Trigger   string `json:"trigger"`
	Expansion string `json:"expansion"`
}

type BackupSettings struct {
	Destination      string  `json:"destination"`
	Folder           string  `json:"folder"`
	IncludeAudio     bool    `json:"includeAudio"`
	WebDAVURL        string  `json:"webdavUrl"`
	WebDAVUsername   string  `json:"webdavUsername"`
	WebDAVPassword   string  `json:"webdavPassword"`
	WebDAVPath       string  `json:"webdavPath"`
	S3Endpoint       string  `json:"s3Endpoint"`
	S3Region         string  `json:"s3Region"`
	S3Bucket         string  `json:"s3Bucket"`
	S3AccessKey      string  `json:"s3AccessKey"`
	S3Secret         string  `json:"s3Secret"`
	S3Prefix         string  `json:"s3Prefix"`
	S3PathStyle      bool    `json:"s3PathStyle"`
	GithubOwner      string  `json:"githubOwner"`
	GithubRepo       string  `json:"githubRepo"`
	GithubBranch     string  `json:"githubBranch"`
	GithubToken      string  `json:"githubToken"`
	GithubPath       string  `json:"githubPath"`
	LastBackupAt     *string `json:"lastBackupAt"`
	LastBackupDetail *string `json:"lastBackupDetail"`
	Passphrase       string  `json:"passphrase"`
	PassphraseHint   string  `json:"passphraseHint"`
	Schedule         string  `json:"schedule"`
}

func defaultBackup() BackupSettings {
	return BackupSettings{
		Destination:  "folder",
		Schedule:     "manual",
		WebDAVPath:   "oatara",
		S3Endpoint:   "https://s3.amazonaws.com",
		S3Region:     "us-east-1",
		S3Prefix:     "oatara",
		GithubBranch: "main",
		GithubPath:   "oatara/backups",
	}
}

// ICSCalendar is one subscribed ICS feed. The secret URL stays in the
// OS keychain under "ics:<id>"; settings carry only id and name.
type ICSCalendar struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

// Introduction maps a spoken phrase to a speaker name the user confirmed.
type Introduction struct {
	Phrase string `json:"phrase"`
	Name   string `json:"name"`
}

type Settings struct {
	UILanguage              string             `json:"uiLanguage"`
	MeetingLanguage         string             `json:"meetingLanguage"`
	SummaryLanguage         string             `json:"summaryLanguage"`
	Jargon                  []string           `json:"jargon"`
	Introductions           []Introduction     `json:"introductions"`
	ForceFamily             *string            `json:"forceFamily"`
	ICSCalendars            []ICSCalendar      `json:"icsCalendars"`
	OllamaURL               string             `json:"ollamaUrl"`
	OllamaModel             string             `json:"ollamaModel"`
	AIProvider              string             `json:"aiProvider"`
	AIBaseURL               string             `json:"aiBaseUrl"`
	LMStudioURL             string             `json:"lmStudioUrl"`
	AIAPIKey                string             `json:"aiApiKey"`
	AIModel                 string             `json:"aiModel"`
	AIACPCommand            string             `json:"aiAcpCommand"`
	CustomProviders         []CustomProvider   `json:"customProviders"`
	ActiveCustomProviderID  *string            `json:"activeCustomProviderId"`
	EnabledAgents           []string           `json:"enabledAgents"`
	AgentsConfigured        bool               `json:"agentsConfigured"`
	FavoriteModels          []FavoriteModel    `json:"favoriteModels"`
	ThinkingEffort          string             `json:"thinkingEffort"`
	RecordMic               bool               `json:"recordMic"`
	RecordSystem            bool               `json:"recordSystem"`
	AutoRecord              bool               `json:"autoRecord"`
	MicDevice               *string            `json:"micDevice"`
	ConsentSeen             bool               `json:"consentSeen"`
	Onboarded               bool               `json:"onboarded"`
	LiveTranscript          bool               `json:"liveTranscript"`
	TranscriptQA            bool               `json:"transcriptQA"`
	CaptureSharedScreens    bool               `json:"captureSharedScreens"`
	CapturePausedApps       []string           `json:"capturePausedApps"`
	Templates               []Template         `json:"templates"`
	DefaultTemplate         string             `json:"defaultTemplate"`
	FavoriteTemplates       []string           `json:"favoriteTemplates"`
	WindowStyle             string             `json:"windowStyle"`
	Accent                  string             `json:"accent"`
	FontSize                string             `json:"fontSize"`
	ChatWidth               string             `json:"chatWidth"`
	DyslexicFont            bool               `json:"dyslexicFont"`
	HighContrast            bool               `json:"highContrast"`
	ReduceMotion            bool               `json:"reduceMotion"`
	Backup                  BackupSettings     `json:"backup"`
	CalendarEnabled         bool               `json:"calendarEnabled"`
	CalendarIDs             []string           `json:"calendarIds"`
	CalendarReminderMinutes int64              `json:"calendarReminderMinutes"`
	TrashRetentionDays      int                `json:"trashRetentionDays"`
	DictationEnabled        bool               `json:"dictationEnabled"`
	DictationSystem         bool               `json:"dictationSystem"`
	DictationShortcut       string             `json:"dictationShortcut"`
	DictationLanguage       string             `json:"dictationLanguage"`
	DictationFamily         *string            `json:"dictationFamily"`
	DictationHistory        bool               `json:"dictationHistory"`
	DictationHistoryDays    int                `json:"dictationHistoryDays"`
	DictationSnippets       []DictationSnippet `json:"dictationSnippets"`
	DictationTone           string             `json:"dictationTone"`
}

func defaultSettings() Settings {
	def := "default"
	return Settings{
		UILanguage:      "en",
		MeetingLanguage: "en",
		SummaryLanguage: "auto",
		Jargon:          []string{},
		Introductions:   []Introduction{},
		OllamaURL:       "http://127.0.0.1:11434",
		OllamaModel:     "llama3.2",
		AIProvider:      "openai",
		AIBaseURL:       "https://api.openai.com/v1",
		AIModel:         "gpt-4o-mini",
		LMStudioURL:     "http://127.0.0.1:1234/v1",
		AIACPCommand:    "npx -y @agentclientprotocol/claude-agent-acp",
		CustomProviders: []CustomProvider{{
			ID:      "default",
			Name:    "Custom provider",
			BaseURL: "https://api.openai.com/v1",
			APIKey:  "",
			Shape:   "openai",
		}},
		ActiveCustomProviderID:  &def,
		EnabledAgents:           []string{"pi", "codex", "claude", "omp", "deepseek"},
		FavoriteModels:          []FavoriteModel{},
		ThinkingEffort:          "medium",
		RecordMic:               true,
		RecordSystem:            true,
		LiveTranscript:          true,
		TranscriptQA:            true,
		CaptureSharedScreens:    false,
		CapturePausedApps:       []string{},
		Templates:               []Template{},
		FavoriteTemplates:       []string{},
		WindowStyle:             "glass",
		Accent:                  "sage",
		FontSize:                "default",
		ChatWidth:               "narrow",
		Backup:                  defaultBackup(),
		CalendarEnabled:         true,
		CalendarReminderMinutes: 5,
		TrashRetentionDays:      30,
		DictationEnabled:        true,
		DictationSystem:         true,
		DictationShortcut:       "CmdOrCtrl+Shift+Space",
		DictationHistory:        true,
		DictationHistoryDays:    30,
		DictationSnippets:       []DictationSnippet{},
	}
}

func keychainGet(account string) string {
	v, err := keyring.Get(keyringService, account)
	if err != nil {
		return ""
	}
	return v
}

func keychainSet(account, secret string) error {
	if secret == "" {
		_ = keyring.Delete(keyringService, account)
		return nil
	}
	return keyring.Set(keyringService, account, secret)
}

// extractSecrets moves secret fields to the keychain. The sentinel keeps
// an existing entry untouched.
func extractSecrets(s Settings) Settings {
	store := func(account, value string) {
		if value != secretPreserve {
			_ = keychainSet(account, value)
		}
	}
	store("ai-api-key", s.AIAPIKey)
	store("backup-webdav-password", s.Backup.WebDAVPassword)
	store("backup-s3-access-key", s.Backup.S3AccessKey)
	store("backup-s3-secret", s.Backup.S3Secret)
	store("backup-github-token", s.Backup.GithubToken)
	store("backup-passphrase", s.Backup.Passphrase)
	for _, p := range s.CustomProviders {
		store("custom-provider-"+p.ID, p.APIKey)
	}
	out := s
	out.AIAPIKey = ""
	out.Backup.WebDAVPassword = ""
	out.Backup.S3AccessKey = ""
	out.Backup.S3Secret = ""
	out.Backup.GithubToken = ""
	out.Backup.Passphrase = ""
	for i := range out.CustomProviders {
		out.CustomProviders[i].APIKey = ""
	}
	return out
}

func HydrateSecrets(s *Settings) {
	fill := func(slot *string, account string) {
		if *slot == "" || *slot == secretPreserve {
			*slot = keychainGet(account)
		}
	}
	fill(&s.AIAPIKey, "ai-api-key")
	fill(&s.Backup.WebDAVPassword, "backup-webdav-password")
	fill(&s.Backup.S3AccessKey, "backup-s3-access-key")
	fill(&s.Backup.S3Secret, "backup-s3-secret")
	fill(&s.Backup.GithubToken, "backup-github-token")
	fill(&s.Backup.Passphrase, "backup-passphrase")
	for i := range s.CustomProviders {
		fill(&s.CustomProviders[i].APIKey, "custom-provider-"+s.CustomProviders[i].ID)
	}
}

// masked returns a copy with secrets replaced by the sentinel.
func masked(s Settings) Settings {
	out := s
	mark := func(slot *string) {
		if *slot != "" {
			*slot = secretPreserve
		}
	}
	mark(&out.AIAPIKey)
	mark(&out.Backup.WebDAVPassword)
	mark(&out.Backup.S3AccessKey)
	mark(&out.Backup.S3Secret)
	mark(&out.Backup.GithubToken)
	mark(&out.Backup.Passphrase)
	for i := range out.CustomProviders {
		mark(&out.CustomProviders[i].APIKey)
	}
	return out
}

func restrictFile(path string) {
	_ = os.Chmod(path, 0o600)
}

func restrictDir(path string) {
	_ = os.Chmod(path, 0o700)
}

func saveSettingsFile(path string, s Settings) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	restrictDir(filepath.Dir(path))
	stored := extractSecrets(s)
	data, err := json.MarshalIndent(stored, "", "  ")
	if err != nil {
		return err
	}
	if err := os.WriteFile(path, data, 0o600); err != nil {
		return err
	}
	restrictFile(path)
	return nil
}

func LoadSettings(path string) Settings {
	data, err := os.ReadFile(path)
	if err != nil {
		return defaultSettings()
	}
	// Old "cli" provider values rewrite to "acp" before parse.
	var raw map[string]any
	if err := json.Unmarshal(data, &raw); err == nil {
		changed := false
		if v, _ := raw["aiProvider"].(string); v == "cli" {
			raw["aiProvider"] = "acp"
			changed = true
		}
		// Old template keys used the recipe name before the rename.
		for _, pair := range [][2]string{{"recipes", "templates"}, {"defaultRecipe", "defaultTemplate"}, {"favoriteRecipes", "favoriteTemplates"}} {
			if _, ok := raw[pair[1]]; ok {
				continue
			}
			if value, ok := raw[pair[0]]; ok {
				raw[pair[1]] = value
				changed = true
			}
		}
		if changed {
			data, _ = json.Marshal(raw)
		}
	}
	var s Settings
	if err := json.Unmarshal(data, &s); err != nil {
		return defaultSettings()
	}
	if !s.AgentsConfigured && len(s.EnabledAgents) == 0 {
		s.EnabledAgents = []string{"pi", "codex", "claude", "omp", "deepseek"}
	}
	if s.SummaryLanguage == "" {
		s.SummaryLanguage = "auto"
	}
	if s.Templates == nil {
		s.Templates = []Template{}
	}
	if s.FavoriteTemplates == nil {
		s.FavoriteTemplates = []string{}
	}
	if s.Backup.Schedule != "daily" && s.Backup.Schedule != "weekly" {
		s.Backup.Schedule = "manual"
	}
	if _, ok := raw["transcriptQA"]; !ok {
		s.TranscriptQA = true
	}
	if _, ok := raw["trashRetentionDays"]; !ok {
		s.TrashRetentionDays = 30
	}
	if _, ok := raw["dictationEnabled"]; !ok {
		s.DictationEnabled = true
	}
	if _, ok := raw["dictationSystem"]; !ok {
		s.DictationSystem = true
	}
	if _, ok := raw["dictationHistory"]; !ok {
		s.DictationHistory = true
	}
	if s.DictationShortcut == "" {
		s.DictationShortcut = "CmdOrCtrl+Shift+Space"
	}
	if s.DictationFamily != nil {
		name := strings.TrimSpace(*s.DictationFamily)
		if _, ok := FamilyFromName(name); ok {
			s.DictationFamily = &name
		} else {
			s.DictationFamily = nil
		}
	}
	if s.DictationHistoryDays <= 0 {
		s.DictationHistoryDays = 30
	}
	// Old dictation dictionaries move into the shared jargon list.
	if legacy, ok := raw["dictationDictionary"].([]any); ok {
		for _, item := range legacy {
			term, ok := item.(string)
			term = strings.TrimSpace(term)
			if !ok || term == "" {
				continue
			}
			found := false
			for _, existing := range s.Jargon {
				if strings.TrimSpace(existing) == term {
					found = true
					break
				}
			}
			if !found {
				s.Jargon = append(s.Jargon, term)
			}
		}
	}
	if s.DictationSnippets == nil {
		s.DictationSnippets = []DictationSnippet{}
	}
	if _, ok := raw["onboarded"]; !ok && s.ConsentSeen {
		s.Onboarded = true
	}
	normalizeProviders(&s)
	return s
}

func normalizeProviders(s *Settings) {
	if len(s.CustomProviders) == 0 {
		id := "default"
		s.CustomProviders = []CustomProvider{{
			ID:      id,
			Name:    "Custom provider",
			BaseURL: s.AIBaseURL,
			APIKey:  s.AIAPIKey,
			Shape:   s.AIProvider,
		}}
		s.ActiveCustomProviderID = &id
		return
	}
	found := false
	if s.ActiveCustomProviderID != nil {
		for _, p := range s.CustomProviders {
			if p.ID == *s.ActiveCustomProviderID {
				found = true
				break
			}
		}
	}
	if !found {
		first := s.CustomProviders[0].ID
		s.ActiveCustomProviderID = &first
	}
	for i := range s.FavoriteModels {
		if s.FavoriteModels[i].Source == "p:lmStudio" {
			s.FavoriteModels[i].Source = "p:lm-studio"
		}
	}
}

// SettingsService exposes settings to the webview. GetSettings returns
// masked secrets. SaveSettings accepts masked or real values.
type SettingsService struct {
	mu   sync.Mutex
	path string
	cur  Settings
}

func NewSettingsService(path string) *SettingsService {
	s := LoadSettings(path)
	HydrateSecrets(&s)
	return &SettingsService{path: path, cur: s}
}

func (svc *SettingsService) GetSettings() Settings {
	svc.mu.Lock()
	defer svc.mu.Unlock()
	return masked(svc.cur)
}

func (svc *SettingsService) SaveSettings(next Settings) (Settings, error) {
	svc.mu.Lock()
	defer svc.mu.Unlock()
	if err := saveSettingsFile(svc.path, next); err != nil {
		return Settings{}, fmt.Errorf("save settings: %w", err)
	}
	full := next
	HydrateSecrets(&full)
	svc.cur = full
	return masked(full), nil
}
