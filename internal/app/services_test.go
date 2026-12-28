package app

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/zalando/go-keyring"
)

func TestSettingsRoundTripMasksSecrets(t *testing.T) {
	keyring.MockInit()
	dir := t.TempDir()
	path := filepath.Join(dir, "settings.json")
	svc := NewSettingsService(path)

	next := defaultSettings()
	next.UILanguage = "fr"
	next.CustomProviders[0].APIKey = "key-custom"
	next.AcpAgents = map[string]AcpAgentConfig{
		"codex": {
			Command: "codex app-server",
			Env: []AcpEnvVar{
				{Key: "OPENAI_API_KEY", Value: "sk-acp-secret"},
			},
		},
	}
	got, err := svc.SaveSettings(next)
	if err != nil {
		t.Fatal(err)
	}
	if got.UILanguage != "fr" {
		t.Fatalf("language = %q, want fr", got.UILanguage)
	}
	if got.CustomProviders[0].APIKey != secretPreserve {
		t.Fatalf("custom key leaked: %q", got.CustomProviders[0].APIKey)
	}
	if got.AcpAgents["codex"].Env[0].Value != secretPreserve {
		t.Fatalf("agent env leaked: %q", got.AcpAgents["codex"].Env[0].Value)
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if string(raw) == "" || contains(string(raw), "sk-test-secret") || contains(string(raw), "sk-acp-secret") {
		t.Fatal("secret value written to settings.json")
	}
	fresh := NewSettingsService(path)
	fresh.mu.Lock()
	full := fresh.cur
	fresh.mu.Unlock()
	if full.CustomProviders[0].APIKey != "key-custom" {
		t.Fatalf("hydrated custom key = %q", full.CustomProviders[0].APIKey)
	}
	if full.AcpAgents["codex"].Env[0].Value != "sk-acp-secret" {
		t.Fatalf("hydrated agent env = %q", full.AcpAgents["codex"].Env[0].Value)
	}
}

func contains(s, sub string) bool {
	return len(s) >= len(sub) && (func() bool {
		for i := 0; i+len(sub) <= len(s); i++ {
			if s[i:i+len(sub)] == sub {
				return true
			}
		}
		return false
	})()
}

func TestStoreInsertListDetail(t *testing.T) {
	st, err := openStoreMemory()
	if err != nil {
		t.Fatal(err)
	}
	defer st.CloseDB()
	_ = st.DeleteFolder("00000000-0000-4000-8000-000000000001")
	m := NewMeeting{
		ID:        "m1",
		Title:     "Weekly sync",
		StartedAt: "2026-12-10T10:00:00Z",
		Language:  "en",
		Dir:       "/tmp/m1",
	}
	if err := st.InsertMeeting(m); err != nil {
		t.Fatal(err)
	}
	if err := st.FinishRecording("m1", "2026-12-10T10:30:00Z", 1_800_000); err != nil {
		t.Fatal(err)
	}
	list, err := st.ListMeetings("", nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(list) != 1 || list[0].ID != "m1" || list[0].Status != statusRecorded {
		t.Fatalf("list = %+v", list)
	}
	d, err := st.Detail("m1")
	if err != nil {
		t.Fatal(err)
	}
	if d.Title != "Weekly sync" || d.DurationMs != 1_800_000 {
		t.Fatalf("detail = %+v", d)
	}
	folders, err := st.ListFolders()
	if err != nil {
		t.Fatal(err)
	}
	if len(folders) != 0 {
		t.Fatalf("folders = %+v", folders)
	}
}

func TestLoadOldCliProviderAsAcp(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "settings.json")
	if err := os.WriteFile(path, []byte(`{"aiProvider":"cli","aiCliCommand":"claude -p","meetingLanguage":"es"}`), 0o600); err != nil {
		t.Fatal(err)
	}
	s := LoadSettings(path)
	if s.ActiveAgentID != "claude" {
		t.Fatalf("active agent = %q, want claude", s.ActiveAgentID)
	}
	if route := s.aiRoute(); route.shape != "acp" || route.agentCommand == "" {
		t.Fatalf("route = %+v, want acp agent", route)
	}
	if s.MeetingLanguage != "es" {
		t.Fatalf("language = %q, want es", s.MeetingLanguage)
	}
}

func TestLoadMovesLegacyDictationDictionaryToJargon(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "settings.json")
	data := `{"jargon":["Oatara"],"dictationDictionary":["Oatara"," GitHub ",""]}`
	if err := os.WriteFile(path, []byte(data), 0o600); err != nil {
		t.Fatal(err)
	}
	s := LoadSettings(path)
	if len(s.Jargon) != 2 || s.Jargon[0] != "Oatara" || s.Jargon[1] != "GitHub" {
		t.Fatalf("jargon = %q, want [Oatara GitHub]", s.Jargon)
	}
}

func TestManagedPolicyLocksSettings(t *testing.T) {
	keyring.MockInit()
	dir := t.TempDir()
	policy := filepath.Join(dir, "policy.json")
	if err := os.WriteFile(policy, []byte(`{"meetingLanguage":"fr","dictationMode":"off"}`), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("OATARA_POLICY_PATH", policy)
	path := filepath.Join(dir, "settings.json")
	if err := os.WriteFile(path, []byte(`{"meetingLanguage":"en","dictationMode":"system"}`), 0o600); err != nil {
		t.Fatal(err)
	}
	loaded := LoadSettings(path)
	if loaded.MeetingLanguage != "fr" || loaded.DictationMode != "off" {
		t.Fatalf("policy not applied: %+v", loaded)
	}
	loaded.MeetingLanguage = "es"
	loaded.DictationMode = "system"
	if err := saveSettingsFile(path, loaded); err != nil {
		t.Fatal(err)
	}
	saved := LoadSettings(path)
	if saved.MeetingLanguage != "fr" || saved.DictationMode != "off" {
		t.Fatalf("policy not locked on save: %+v", saved)
	}
}

func TestLoadSummaryLanguageDefaultsAuto(t *testing.T) {
	dir := t.TempDir()
	emptyPath := filepath.Join(dir, "empty.json")
	if err := os.WriteFile(emptyPath, []byte(`{"summaryLanguage":""}`), 0o600); err != nil {
		t.Fatal(err)
	}
	if got := LoadSettings(emptyPath).SummaryLanguage; got != "auto" {
		t.Fatalf("empty summary language = %q, want auto", got)
	}
	if got := LoadSettings(emptyPath).Backup.Schedule; got != "manual" {
		t.Fatalf("empty backup schedule = %q, want manual", got)
	}
	if got := LoadSettings(emptyPath).TranscriptQA; !got {
		t.Fatalf("missing transcriptQA = %v, want true", got)
	}
	frPath := filepath.Join(dir, "fr.json")
	if err := os.WriteFile(frPath, []byte(`{"summaryLanguage":"fr"}`), 0o600); err != nil {
		t.Fatal(err)
	}
	if got := LoadSettings(frPath).SummaryLanguage; got != "fr" {
		t.Fatalf("summary language = %q, want fr", got)
	}
}
