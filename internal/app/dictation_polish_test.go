package app

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"com.oatara.app/internal/osintegrate"
)

func TestApplyAppFormatting(t *testing.T) {
	focus := osintegrate.FocusContext{App: "Slack", BundleID: "com.tinyspeck.slackmacgap"}
	rules := []DictationAppFormat{{App: "slack", Style: "sentence"}}
	if got := ApplyAppFormatting("hello world", focus, rules); got != "Hello world." {
		t.Fatalf("sentence = %q", got)
	}
	if got := ApplyAppFormatting("Hello!", focus, rules); got != "Hello!" {
		t.Fatalf("existing punctuation = %q", got)
	}
	if got := ApplyAppFormatting("Hello World", focus, []DictationAppFormat{{App: "com.tinyspeck.slackmacgap", Style: "lower"}}); got != "hello world" {
		t.Fatalf("bundle lower = %q", got)
	}
	if got := ApplyAppFormatting("hello", focus, []DictationAppFormat{{App: "Slack", Style: "upper"}}); got != "HELLO" {
		t.Fatalf("upper = %q", got)
	}
	if got := ApplyAppFormatting("hello", osintegrate.FocusContext{}, rules); got != "hello" {
		t.Fatalf("empty focus = %q", got)
	}
	if got := ApplyAppFormatting("hello", focus, []DictationAppFormat{{App: "Mail", Style: "lower"}}); got != "hello" {
		t.Fatalf("non-match = %q", got)
	}
}

func TestApplyDictationOutputStepsAndScriptTrust(t *testing.T) {
	focus := osintegrate.FocusContext{App: "Notes"}
	rules := []DictationAppFormat{
		{App: "Notes", Style: "upper"},
		{App: "Notes", Style: "lower"},
	}
	settings := Settings{DictationAppFormats: rules}
	if got := ApplyDictationOutput("Hello", focus, settings); got != "hello" {
		t.Fatalf("ordered steps = %q, want hello", got)
	}
	if runtime.GOOS == "windows" {
		return
	}
	script := filepath.Join(t.TempDir(), "upper.sh")
	if err := os.WriteFile(script, []byte("#!/bin/sh\ntr 'a-z' 'A-Z'\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	hash, err := HashDictationScript(script)
	if err != nil {
		t.Fatal(err)
	}
	settings.DictationAppFormats = []DictationAppFormat{{App: "Notes", Style: "script", Script: script}}
	if got := ApplyDictationOutput("Hello", focus, settings); got != "Hello" {
		t.Fatalf("untrusted script ran: %q", got)
	}
	settings.DictationScriptTrust = map[string]string{script: hash}
	if got := ApplyDictationOutput("Hello", focus, settings); got != "HELLO" {
		t.Fatalf("trusted script = %q, want HELLO", got)
	}
	if err := os.WriteFile(script, []byte("#!/bin/sh\ntr 'a-z' 'A-Z'\n# changed\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	if got := ApplyDictationOutput("Hello", focus, settings); got != "Hello" {
		t.Fatalf("changed script ran: %q", got)
	}
}

func TestVocabularyTermsUsesDictionaryRightSide(t *testing.T) {
	terms := VocabularyTerms([]string{"git hub=GitHub", "Oatara", "github=GitHub", "  "})
	if len(terms) != 2 || terms[0] != "GitHub" || terms[1] != "Oatara" {
		t.Fatalf("terms = %q", terms)
	}
	if prompt := vocabularyPrompt(terms); prompt != "Names and terms: GitHub, Oatara" {
		t.Fatalf("prompt = %q", prompt)
	}
}

func TestDictationCorrectionHints(t *testing.T) {
	settings := Settings{
		Jargon: []string{"git hub=GitHub"},
		DictationSnippets: []DictationSnippet{
			{Trigger: "brb", Expansion: "be right back"},
		},
	}
	hints := DictationCorrectionHints("um git hub brb", settings)
	if len(hints) != 2 || !strings.Contains(hints[0], "git hub → GitHub") || !strings.Contains(hints[1], "brb → be right back") {
		t.Fatalf("hints = %q", hints)
	}
	if got := DictationCorrectionHints("nothing to correct", settings); len(got) != 0 {
		t.Fatalf("unexpected hints = %q", got)
	}
}

func TestDictationDoubleTapWindow(t *testing.T) {
	state := &AppState{}
	first := time.Unix(1000, 0)
	if state.isDoubleTap(first) {
		t.Fatal("single tap treated as double tap")
	}
	if !state.isDoubleTap(first.Add(300 * time.Millisecond)) {
		t.Fatal("double tap missed")
	}
	if state.isDoubleTap(first.Add(600 * time.Millisecond)) {
		t.Fatal("third tap treated as double tap")
	}
}

func TestDictationTelemetryIsLocalAndBounded(t *testing.T) {
	dir := t.TempDir()
	state := &AppState{DataDir: dir}
	state.recordDictationStartup(true, "ready", 250*time.Millisecond)
	state.recordDictationStartup(false, "timeout", 15000*time.Millisecond)
	state.recordDictationSession(true)
	state.recordDictationSession(false)
	state.recordDictationReconnect()
	got := state.DictationTelemetryCmd()
	if got.Starts != 2 || got.Ready != 1 || got.StartupFailures != 1 ||
		got.Sessions != 2 || got.Successes != 1 || got.Failures != 1 ||
		got.Reconnects != 1 || got.LastOutcome != "timeout" || got.LastStartupMs != 15000 {
		t.Fatalf("telemetry = %+v", got)
	}
	info, err := os.Stat(filepath.Join(dir, "dictation-telemetry.json"))
	if err != nil {
		t.Fatal(err)
	}
	if info.Mode().Perm() != 0o600 {
		t.Fatalf("mode = %o, want 600", info.Mode().Perm())
	}
}

func TestLoadSettingsDictationActivationDefaults(t *testing.T) {
	dir := t.TempDir()
	empty := filepath.Join(dir, "empty.json")
	if err := os.WriteFile(empty, []byte(`{}`), 0o600); err != nil {
		t.Fatal(err)
	}
	s := LoadSettings(empty)
	if s.DictationActivation != "toggle" || s.DictationOutput != "paste" || len(s.DictationAppFormats) != 0 {
		t.Fatalf("defaults = %+v", s)
	}
	invalid := filepath.Join(dir, "invalid.json")
	if err := os.WriteFile(invalid, []byte(`{"dictationActivation":"bogus","dictationOutput":"bogus"}`), 0o600); err != nil {
		t.Fatal(err)
	}
	s = LoadSettings(invalid)
	if s.DictationActivation != "toggle" || s.DictationOutput != "paste" {
		t.Fatalf("normalized = %+v", s)
	}
}

func TestSaveDictationNote(t *testing.T) {
	st, err := openStoreMemory()
	if err != nil {
		t.Fatal(err)
	}
	defer st.CloseDB()
	dir := t.TempDir()
	state := NewAppState(st, defaultSettings(), filepath.Join(dir, "settings.json"),
		filepath.Join(dir, "models"), filepath.Join(dir, "meetings"), dir)
	note, err := state.saveDictationNote("First line of the voice note\nSecond line")
	if err != nil {
		t.Fatal(err)
	}
	if note.Title != "First line of the voice note" || !strings.Contains(note.Body, "Second line") {
		t.Fatalf("note = %+v", note)
	}
	notes, err := st.ListNotes()
	if err != nil || len(notes) != 1 || notes[0].ID != note.ID {
		t.Fatalf("notes = %+v err=%v", notes, err)
	}
}
