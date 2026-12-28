package app

// Settings persistence. Secrets move to the OS keychain.

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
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
	Favorite     bool   `json:"favorite,omitempty"` // response-only; storage uses FavoriteTemplates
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

// AcpEnvVar is one environment variable passed to an ACP agent process.
type AcpEnvVar struct {
	Key   string `json:"key"`
	Value string `json:"value"`
}

// AcpAgentConfig overrides how one ACP agent starts.
type AcpAgentConfig struct {
	Name    string      `json:"name,omitempty"`
	Command string      `json:"command,omitempty"`
	Args    []string    `json:"args,omitempty"`
	Env     []AcpEnvVar `json:"env,omitempty"`
}

// DictationSnippet maps a spoken phrase to expanded text.
type DictationSnippet struct {
	Trigger   string `json:"trigger"`
	Expansion string `json:"expansion"`
}

// DictationAppFormat is one ordered output step for an app name or bundle id.
// Style is lower, upper, sentence, raw, or script. Script runs the file at
// Script when its content hash matches DictationScriptTrust.
type DictationAppFormat struct {
	App    string `json:"app"`
	Style  string `json:"style"`
	Script string `json:"script,omitempty"`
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
	UILanguage                 string                    `json:"uiLanguage"`
	MeetingLanguage            string                    `json:"meetingLanguage"`
	SummaryLanguage            string                    `json:"summaryLanguage"`
	Jargon                     []string                  `json:"jargon"`
	Introductions              []Introduction            `json:"introductions"`
	ForceFamily                *string                   `json:"forceFamily"`
	ICSCalendars               []ICSCalendar             `json:"icsCalendars"`
	AIModel                    string                    `json:"aiModel"`
	CustomProviders            []CustomProvider          `json:"customProviders"`
	ActiveCustomProviderID     *string                   `json:"activeCustomProviderId"`
	ActiveAgentID              string                    `json:"activeAgentId"`
	EnabledAgents              []string                  `json:"enabledAgents"`
	AgentsConfigured           bool                      `json:"agentsConfigured"`
	AcpAgents                  map[string]AcpAgentConfig `json:"acpAgents,omitempty"`
	FavoriteModels             []FavoriteModel           `json:"favoriteModels"`
	ThinkingEffort             string                    `json:"thinkingEffort"`
	RecordMic                  bool                      `json:"recordMic"`
	RecordSystem               bool                      `json:"recordSystem"`
	AutoRecord                 bool                      `json:"autoRecord"`
	MicDevice                  *string                   `json:"micDevice"`
	ConsentSeen                bool                      `json:"consentSeen"`
	Onboarded                  bool                      `json:"onboarded"`
	LiveTranscript             bool                      `json:"liveTranscript"`
	TranscriptQA               bool                      `json:"transcriptQA"`
	CaptureSharedScreens       bool                      `json:"captureSharedScreens"`
	CapturePausedApps          []string                  `json:"capturePausedApps"`
	Templates                  []Template                `json:"templates"`
	DefaultTemplate            string                    `json:"defaultTemplate"`
	FavoriteTemplates          []string                  `json:"favoriteTemplates"`
	Accent                     string                    `json:"accent"`
	FontSize                   string                    `json:"fontSize"`
	ChatPrivateMode            bool                      `json:"chatPrivateMode"`
	UserMemory                 string                    `json:"userMemory"`
	AutoExportMarkdownDir      string                    `json:"autoExportMarkdownDir"`
	MCPConnections             []MCPConnection           `json:"mcpConnections"`
	DyslexicFont               bool                      `json:"dyslexicFont"`
	HighContrast               bool                      `json:"highContrast"`
	ReduceMotion               bool                      `json:"reduceMotion"`
	Backup                     BackupSettings            `json:"backup"`
	CalendarEnabled            bool                      `json:"calendarEnabled"`
	LaunchAtLogin              bool                      `json:"launchAtLogin"`
	CalendarIDs                []string                  `json:"calendarIds"`
	CalendarReminderMinutes    int64                     `json:"calendarReminderMinutes"`
	TrashRetentionDays         int                       `json:"trashRetentionDays"`
	DictationMode              string                    `json:"dictationMode"`
	DictationShortcut          string                    `json:"dictationShortcut"`
	DictationPasteLastShortcut string                    `json:"dictationPasteLastShortcut"`
	DictationLanguage          string                    `json:"dictationLanguage"`
	DictationFamily            *string                   `json:"dictationFamily"`
	DictationHistory           bool                      `json:"dictationHistory"`
	DictationHistoryDays       int                       `json:"dictationHistoryDays"`
	DictationSnippets          []DictationSnippet        `json:"dictationSnippets"`
	DictationTone              string                    `json:"dictationTone"`
	DictationCleanup           bool                      `json:"dictationCleanup"`
	DictationDuckAudio         bool                      `json:"dictationDuckAudio"`
	DictationKeepAudio         bool                      `json:"dictationKeepAudio"`
	DictationKeepAudioMinutes  int                       `json:"dictationKeepAudioMinutes"`
	DictationActivation        string                    `json:"dictationActivation"`
	DictationOutput            string                    `json:"dictationOutput"`
	DictationAppFormats        []DictationAppFormat      `json:"dictationAppFormats"`
	DictationScriptTrust       map[string]string         `json:"dictationScriptTrust"`
	CustomGGUFPath             string                    `json:"customGgufPath,omitempty"`
	CustomModels               []CustomModel             `json:"customModels"`
	ActiveCustomModel          string                    `json:"activeCustomModel"`
	DeleteMeetingAudio         bool                      `json:"deleteMeetingAudioAfterTranscribe"`
}

func defaultSettings() Settings {
	def := "default"
	return Settings{
		UILanguage:      "en",
		MeetingLanguage: "en",
		SummaryLanguage: "auto",
		Jargon:          []string{},
		Introductions:   []Introduction{},
		AIModel:         "gpt-4o-mini",
		CustomProviders: []CustomProvider{{
			ID:      "default",
			Name:    "Custom provider",
			BaseURL: "https://api.openai.com/v1",
			APIKey:  "",
			Shape:   "openai",
		}},
		ActiveCustomProviderID:     &def,
		EnabledAgents:              []string{"pi", "codex", "claude", "omp", "deepseek"},
		FavoriteModels:             []FavoriteModel{},
		ThinkingEffort:             "medium",
		RecordMic:                  true,
		RecordSystem:               true,
		LiveTranscript:             true,
		TranscriptQA:               true,
		CaptureSharedScreens:       false,
		CapturePausedApps:          []string{},
		Templates:                  []Template{},
		FavoriteTemplates:          []string{},
		Accent:                     "sage",
		FontSize:                   "default",
		ChatPrivateMode:            false,
		AutoExportMarkdownDir:      "",
		MCPConnections:             []MCPConnection{},
		Backup:                     defaultBackup(),
		CalendarEnabled:            true,
		CalendarReminderMinutes:    5,
		TrashRetentionDays:         30,
		DictationMode:              "system",
		DictationShortcut:          "CmdOrCtrl+Shift+Space",
		DictationPasteLastShortcut: "Alt+Shift+V",
		DictationHistory:           true,
		DictationHistoryDays:       7,
		DictationSnippets:          []DictationSnippet{},
		DictationKeepAudioMinutes:  5,
		DictationActivation:        "toggle",
		DictationOutput:            "paste",
		DictationAppFormats:        []DictationAppFormat{},
		DictationScriptTrust:       map[string]string{},
		CustomModels:               []CustomModel{},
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
	store("backup-webdav-password", s.Backup.WebDAVPassword)
	store("backup-s3-access-key", s.Backup.S3AccessKey)
	store("backup-s3-secret", s.Backup.S3Secret)
	store("backup-github-token", s.Backup.GithubToken)
	store("backup-passphrase", s.Backup.Passphrase)
	for _, p := range s.CustomProviders {
		store("custom-provider-"+p.ID, p.APIKey)
	}
	_ = keyring.Delete(keyringService, "ai-api-key")
	out := s
	out.Backup.WebDAVPassword = ""
	out.Backup.S3AccessKey = ""
	out.Backup.S3Secret = ""
	out.Backup.GithubToken = ""
	out.Backup.Passphrase = ""
	for i := range out.CustomProviders {
		out.CustomProviders[i].APIKey = ""
	}
	if len(s.AcpAgents) > 0 {
		out.AcpAgents = make(map[string]AcpAgentConfig, len(s.AcpAgents))
		for id, cfg := range s.AcpAgents {
			env := append([]AcpEnvVar{}, cfg.Env...)
			for i := range env {
				key := strings.TrimSpace(env[i].Key)
				if key == "" {
					continue
				}
				store("acp-env-"+id+"-"+key, env[i].Value)
				env[i].Value = ""
			}
			cfg.Env = env
			out.AcpAgents[id] = cfg
		}
	}
	return out
}

func HydrateSecrets(s *Settings) {
	fill := func(slot *string, account string) {
		if *slot == "" || *slot == secretPreserve {
			*slot = keychainGet(account)
		}
	}
	fill(&s.Backup.WebDAVPassword, "backup-webdav-password")
	fill(&s.Backup.S3AccessKey, "backup-s3-access-key")
	fill(&s.Backup.S3Secret, "backup-s3-secret")
	fill(&s.Backup.GithubToken, "backup-github-token")
	fill(&s.Backup.Passphrase, "backup-passphrase")
	for i := range s.CustomProviders {
		fill(&s.CustomProviders[i].APIKey, "custom-provider-"+s.CustomProviders[i].ID)
	}
	for id, cfg := range s.AcpAgents {
		env := append([]AcpEnvVar{}, cfg.Env...)
		for i := range env {
			key := strings.TrimSpace(env[i].Key)
			if key == "" {
				continue
			}
			fill(&env[i].Value, "acp-env-"+id+"-"+key)
		}
		cfg.Env = env
		s.AcpAgents[id] = cfg
	}
	// Older builds stored one flat key. Move it to the stock provider on
	// first load; the next save deletes the legacy account.
	if legacy := keychainGet("ai-api-key"); legacy != "" {
		for i := range s.CustomProviders {
			if s.CustomProviders[i].ID == "default" && s.CustomProviders[i].APIKey == "" {
				s.CustomProviders[i].APIKey = legacy
			}
		}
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
	mark(&out.Backup.WebDAVPassword)
	mark(&out.Backup.S3AccessKey)
	mark(&out.Backup.S3Secret)
	mark(&out.Backup.GithubToken)
	mark(&out.Backup.Passphrase)
	for i := range out.CustomProviders {
		mark(&out.CustomProviders[i].APIKey)
	}
	if len(s.AcpAgents) > 0 {
		out.AcpAgents = make(map[string]AcpAgentConfig, len(s.AcpAgents))
		for id, cfg := range s.AcpAgents {
			env := append([]AcpEnvVar{}, cfg.Env...)
			for i := range env {
				mark(&env[i].Value)
			}
			cfg.Env = env
			out.AcpAgents[id] = cfg
		}
	}
	return out
}

func restrictFile(path string) {
	_ = os.Chmod(path, 0o600)
}

func restrictDir(path string) {
	_ = os.Chmod(path, 0o700)
}

func managedPolicyFile() string {
	if path := strings.TrimSpace(os.Getenv("OATARA_POLICY_PATH")); path != "" {
		return path
	}
	switch runtime.GOOS {
	case "darwin":
		return "/Library/Application Support/Oatara/policy.json"
	case "windows":
		if programData := os.Getenv("ProgramData"); programData != "" {
			return filepath.Join(programData, "Oatara", "policy.json")
		}
		return `C:\ProgramData\Oatara\policy.json`
	default:
		return "/etc/oatara/policy.json"
	}
}

func managedPolicyValues() map[string]any {
	data, err := os.ReadFile(managedPolicyFile())
	if err != nil {
		return nil
	}
	var values map[string]any
	if err := json.Unmarshal(data, &values); err != nil {
		return nil
	}
	return values
}

func applyManagedPolicy(stored *Settings) {
	policy := managedPolicyValues()
	if len(policy) == 0 {
		return
	}
	data, err := json.Marshal(stored)
	if err != nil {
		return
	}
	var raw map[string]any
	if err := json.Unmarshal(data, &raw); err != nil {
		return
	}
	for key, value := range policy {
		raw[key] = value
	}
	data, err = json.Marshal(raw)
	if err != nil {
		return
	}
	_ = json.Unmarshal(data, stored)
}

func saveSettingsFile(path string, s Settings) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	restrictDir(filepath.Dir(path))
	stored := extractSecrets(s)
	for i := range stored.Templates {
		stored.Templates[i].Favorite = false
	}
	applyManagedPolicy(&stored)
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
	} else {
		raw = map[string]any{}
	}
	for key, value := range managedPolicyValues() {
		raw[key] = value
	}
	if len(raw) > 0 {
		data, _ = json.Marshal(raw)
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
	// Older files stored favorites on each template. Move them to the
	// favorite id list and keep that list as the only source.
	seenFavorite := map[string]bool{}
	for _, id := range s.FavoriteTemplates {
		seenFavorite[id] = true
	}
	for i := range s.Templates {
		if s.Templates[i].Favorite && !seenFavorite[s.Templates[i].ID] {
			s.FavoriteTemplates = append(s.FavoriteTemplates, s.Templates[i].ID)
			seenFavorite[s.Templates[i].ID] = true
		}
		s.Templates[i].Favorite = false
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
	switch s.DictationMode {
	case "off", "in_app", "system":
	default:
		enabled := true
		if value, ok := raw["dictationEnabled"].(bool); ok {
			enabled = value
		}
		system := true
		if value, ok := raw["dictationSystem"].(bool); ok {
			system = value
		}
		switch {
		case !enabled:
			s.DictationMode = "off"
		case system:
			s.DictationMode = "system"
		default:
			s.DictationMode = "in_app"
		}
	}
	if _, ok := raw["dictationHistory"]; !ok {
		s.DictationHistory = true
	}
	if s.DictationShortcut == "" {
		s.DictationShortcut = "CmdOrCtrl+Shift+Space"
	}
	if s.DictationPasteLastShortcut == "" {
		s.DictationPasteLastShortcut = "Alt+Shift+V"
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
		s.DictationHistoryDays = 7
	}
	if s.DictationKeepAudioMinutes <= 0 {
		s.DictationKeepAudioMinutes = 5
	}
	if s.DictationKeepAudioMinutes > 120 {
		s.DictationKeepAudioMinutes = 120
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
	if s.DictationAppFormats == nil {
		s.DictationAppFormats = []DictationAppFormat{}
	}
	if s.DictationScriptTrust == nil {
		s.DictationScriptTrust = map[string]string{}
	}
	if s.CustomModels == nil {
		s.CustomModels = []CustomModel{}
	}
	if len(s.CustomModels) == 0 && strings.TrimSpace(s.CustomGGUFPath) != "" {
		if model, err := InspectCustomModel(s.CustomGGUFPath); err == nil {
			s.CustomModels = []CustomModel{model}
			s.ActiveCustomModel = model.ID
		}
	}
	s.CustomGGUFPath = ""
	if s.MCPConnections == nil {
		s.MCPConnections = []MCPConnection{}
	}
	cleanMCP := []MCPConnection{}
	seenMCP := map[string]bool{}
	for _, conn := range s.MCPConnections {
		conn.Name = strings.TrimSpace(conn.Name)
		conn.Command = strings.TrimSpace(conn.Command)
		if conn.Name == "" || conn.Command == "" {
			continue
		}
		key := strings.ToLower(conn.Name)
		if seenMCP[key] {
			continue
		}
		seenMCP[key] = true
		cleanMCP = append(cleanMCP, conn)
	}
	s.MCPConnections = cleanMCP
	switch s.DictationActivation {
	case "toggle", "hold", "double_tap":
	default:
		s.DictationActivation = "toggle"
	}
	switch s.DictationOutput {
	case "paste", "note":
	default:
		s.DictationOutput = "paste"
	}
	if _, ok := raw["onboarded"]; !ok && s.ConsentSeen {
		s.Onboarded = true
	}
	normalizeProviders(&s, raw)
	return s
}

func rawString(raw map[string]any, key string) string {
	value, _ := raw[key].(string)
	return strings.TrimSpace(value)
}

func defaultProviderBaseURL(shape string) string {
	switch shape {
	case "ollama":
		return "http://127.0.0.1:11434"
	case "anthropic":
		return "https://api.anthropic.com"
	case "gemini":
		return "https://generativelanguage.googleapis.com/v1beta"
	case "lmStudio":
		return "http://127.0.0.1:1234/v1"
	case "chatgpt":
		return "https://chatgpt.com/backend-api/codex/responses"
	default:
		return "https://api.openai.com/v1"
	}
}

func normalizeProviders(s *Settings, raw map[string]any) {
	legacyProvider := rawString(raw, "aiProvider")
	if legacyProvider == "cli" {
		legacyProvider = "acp"
	}
	legacyACP := rawString(raw, "aiAcpCommand")
	if legacyACP == "" {
		legacyACP = rawString(raw, "aiCliCommand")
	}
	if s.AcpAgents != nil {
		for id, cfg := range s.AcpAgents {
			cfg.Name = strings.TrimSpace(cfg.Name)
			cfg.Command = strings.TrimSpace(cfg.Command)
			args := make([]string, 0, len(cfg.Args))
			for _, arg := range cfg.Args {
				if arg != "" {
					args = append(args, arg)
				}
			}
			cfg.Args = args
			env := make([]AcpEnvVar, 0, len(cfg.Env))
			for _, pair := range cfg.Env {
				if strings.TrimSpace(pair.Key) != "" {
					env = append(env, pair)
				}
			}
			cfg.Env = env
			s.AcpAgents[id] = cfg
		}
	}
	if s.ActiveAgentID == "" && legacyProvider == "acp" {
		id := acpAgentIDForCommand(legacyACP)
		if id == "" {
			if strings.TrimSpace(legacyACP) != "" {
				id = "custom"
				if s.AcpAgents == nil {
					s.AcpAgents = map[string]AcpAgentConfig{}
				}
				s.AcpAgents["custom"] = AcpAgentConfig{
					Name:    "Custom ACP",
					Command: strings.TrimSpace(legacyACP),
				}
			} else {
				id = "claude"
			}
		}
		s.ActiveAgentID = id
	}
	if s.ActiveAgentID != "" && s.acpAgentCommandLine(s.ActiveAgentID) == "" {
		s.ActiveAgentID = ""
	}
	if s.ActiveAgentID != "" && !containsString(s.EnabledAgents, s.ActiveAgentID) {
		s.EnabledAgents = append(s.EnabledAgents, s.ActiveAgentID)
	}
	if len(s.CustomProviders) == 0 {
		shape := legacyProvider
		base := rawString(raw, "aiBaseUrl")
		switch shape {
		case "lmStudio":
			shape = "openai"
			base = rawString(raw, "lmStudioUrl")
		case "ollama":
			base = rawString(raw, "ollamaUrl")
		}
		if shape == "" || shape == "acp" {
			shape = "openai"
		}
		if base == "" {
			base = defaultProviderBaseURL(shape)
		}
		id := "default"
		s.CustomProviders = []CustomProvider{{
			ID:      id,
			Name:    "Custom provider",
			BaseURL: base,
			APIKey:  rawString(raw, "aiApiKey"),
			Shape:   shape,
		}}
		s.ActiveCustomProviderID = &id
		if legacyProvider == "ollama" {
			if model := rawString(raw, "ollamaModel"); model != "" && (s.AIModel == "" || s.AIModel == "gpt-4o-mini") {
				s.AIModel = model
			}
		}
	}
	for i := range s.CustomProviders {
		provider := &s.CustomProviders[i]
		if provider.Shape == "lmStudio" {
			if provider.BaseURL == "" {
				provider.BaseURL = rawString(raw, "lmStudioUrl")
			}
			provider.Shape = "openai"
		}
		if provider.Shape == "" || provider.Shape == "acp" {
			provider.Shape = "openai"
		}
		if provider.BaseURL == "" {
			provider.BaseURL = defaultProviderBaseURL(provider.Shape)
		}
		if provider.Name == "" {
			provider.Name = "Custom provider"
		}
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
	if s.AIModel == "" {
		s.AIModel = "gpt-4o-mini"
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
