package app

import (
	"strings"
	"testing"

	storepkg "com.oatara.app/internal/store"
)

func newChatToolsTestState(t *testing.T) *AppState {
	t.Helper()
	dir := t.TempDir()
	st, err := storepkg.OpenMemory()
	if err != nil {
		t.Fatal(err)
	}
	state := NewAppState(st, defaultSettings(), dir+"/settings.json", dir+"/models", dir+"/meetings", dir)
	if err := state.withStore(func(st *Store) error {
		return st.InsertMeeting(NewMeeting{
			ID: "m1", Title: "Standup", StartedAt: nowRFC3339(),
			Language: "en", Dir: dir + "/meetings/m1",
		})
	}); err != nil {
		t.Fatal(err)
	}
	return state
}

func TestChatSQLGuard(t *testing.T) {
	if err := ChatSQLGuard("SELECT id, title FROM meetings LIMIT 5"); err != nil {
		t.Fatalf("select rejected: %v", err)
	}
	if err := ChatSQLGuard("SELECT 1;"); err != nil {
		t.Fatalf("trailing semicolon rejected: %v", err)
	}
	for _, bad := range []string{
		"",
		"DELETE FROM meetings",
		"UPDATE meetings SET title = 'x'",
		"SELECT 1; DROP TABLE meetings",
		"PRAGMA table_info(meetings)",
		"INSERT INTO notes VALUES (1)",
		"select 1 union select * from pragma_table_info('meetings')",
	} {
		if err := ChatSQLGuard(bad); err == nil {
			t.Fatalf("accepted bad query %q", bad)
		}
	}
}

func TestChatSQLQueryRuns(t *testing.T) {
	state := newChatToolsTestState(t)
	out, err := state.ChatSQLQuery("SELECT id, title FROM meetings")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(out, "Standup") || !strings.Contains(out, "id | title") {
		t.Fatalf("query output = %q", out)
	}
	if _, err := state.ChatSQLQuery("DROP TABLE meetings"); err == nil {
		t.Fatal("drop through ChatSQLQuery was allowed")
	}
}

func TestChatHistorySkillTrigger(t *testing.T) {
	state := newChatToolsTestState(t)
	if _, ok := state.ChatHistorySkill("summarize the last meeting"); ok {
		t.Fatal("plain question triggered the history skill")
	}
	result, ok := state.ChatHistorySkill("what did we discuss about history today")
	if !ok {
		t.Fatal("history keyword did not trigger the skill")
	}
	if result.Text == "" {
		t.Fatal("history skill returned no text")
	}
}

func TestConversationMemoryIncludesOlderTurns(t *testing.T) {
	state := newChatToolsTestState(t)
	conv, err := state.Store.CreateConversation("library", "Long chat")
	if err != nil {
		t.Fatal(err)
	}
	for range 8 {
		if _, err := state.Store.AppendChatTurn(conv.ID, "user", "old question", nil); err != nil {
			t.Fatal(err)
		}
	}
	memory := state.conversationMemory(conv.ID)
	if !strings.Contains(memory, "Earlier conversation summary") || !strings.Contains(memory, "old question") {
		t.Fatalf("conversation memory = %q", memory)
	}
}

func TestPrivateChatRejectsPersistentAcpAgent(t *testing.T) {
	state := newChatToolsTestState(t)
	state.mutSettings(func(settings *Settings) {
		settings.ChatPrivateMode = true
		settings.ActiveAgentID = "codex"
	})
	if _, err := state.ChatCmd(nil, "What did we decide?", nil, nil, nil); err == nil || !strings.Contains(err.Error(), "ephemeral") {
		t.Fatalf("private chat error = %v, want ephemeral agent error", err)
	}
}

func TestChatSettingApply(t *testing.T) {
	dir := t.TempDir()
	st, err := storepkg.OpenMemory()
	if err != nil {
		t.Fatal(err)
	}
	state := NewAppState(st, defaultSettings(), dir+"/settings.json", dir+"/models", dir+"/meetings", dir)
	if _, err := state.ChatSettingApply("secrets=none"); err == nil {
		t.Fatal("unknown key accepted")
	}
	message, err := state.ChatSettingApply("chatPrivateMode=on")
	if err != nil {
		t.Fatal(err)
	}
	if !state.currentSettings().ChatPrivateMode {
		t.Fatal("private mode not enabled")
	}
	if !strings.Contains(message, "on") {
		t.Fatalf("message = %q", message)
	}
}
