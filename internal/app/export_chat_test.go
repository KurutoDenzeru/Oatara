package app

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestBuildSimplePDF(t *testing.T) {
	body := "# Weekly sync\n\n**Summary:** We shipped the release.\n\n" + strings.Repeat("Long transcript line for pagination. ", 250)
	pdf := BuildSimplePDF("Weekly sync", body)
	text := string(pdf)
	if !strings.HasPrefix(text, "%PDF-1.4") || !strings.HasSuffix(text, "%%EOF\n") {
		t.Fatalf("invalid PDF envelope")
	}
	if !strings.Contains(text, "Weekly sync") || !strings.Contains(text, "We shipped the release.") {
		t.Fatalf("missing PDF text")
	}
	if strings.Count(text, "/Type /Page /Parent") < 2 {
		t.Fatalf("expected multiple pages")
	}
}

func TestAutoExportMeetingMarkdown(t *testing.T) {
	state := dictationTestState(t)
	dir := filepath.Join(state.DataDir, "auto-export")
	state.mutSettings(func(s *Settings) { s.AutoExportMarkdownDir = dir })
	summary := "We shipped."
	state.autoExportMeetingMarkdown(MeetingDetail{
		ID: "m1", Title: "Weekly sync", StartedAt: "2026-12-18T10:00:00Z",
		Summary: &summary,
	})
	path := filepath.Join(dir, slugify("Weekly sync", "meeting")+".md")
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(data), "# Weekly sync") || !strings.Contains(string(data), "We shipped.") {
		t.Fatalf("export = %s", data)
	}
}

func TestExtractAttachmentTextPDF(t *testing.T) {
	pdf := BuildSimplePDF("Attachment title", "# Heading\n\nReadable PDF body.")
	state := dictationTestState(t)
	text, err := state.ExtractAttachmentTextCmd("doc.pdf", pdf)
	if err != nil {
		if strings.Contains(err.Error(), "available on macOS") {
			t.Skip(err)
		}
		t.Fatal(err)
	}
	if !strings.Contains(text, "Attachment title") || !strings.Contains(text, "Readable PDF body.") {
		t.Fatalf("extracted = %q", text)
	}
}

func TestPrivateChatModeSkipsDatabaseWrites(t *testing.T) {
	st, err := openStoreMemory()
	if err != nil {
		t.Fatal(err)
	}
	defer st.CloseDB()
	dir := t.TempDir()
	state := NewAppState(st, defaultSettings(), filepath.Join(dir, "settings.json"),
		filepath.Join(dir, "models"), filepath.Join(dir, "meetings"), dir)
	state.Emit = func(string, any) {}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprint(w, `{"choices":[{"message":{"content":"Private answer"}}]}`)
	}))
	defer srv.Close()
	state.mutSettings(func(s *Settings) {
		useProvider(s, "openai", srv.URL+"/v1", "", "gpt-4o-mini")
		s.ChatPrivateMode = true
	})

	answer, err := state.ChatCmd(nil, "What did we decide?", nil, nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(answer.Conversation, "private-") || answer.Answer != "Private answer" {
		t.Fatalf("answer = %+v", answer)
	}
	history, err := state.ChatHistoryCmd(answer.Conversation)
	if err != nil || len(history) != 2 {
		t.Fatalf("history = %+v err=%v", history, err)
	}
	follow, err := state.ChatCmd(nil, "Follow up", []ChatTurn{
		{Role: "user", Content: "What did we decide?"},
		{Role: "assistant", Content: "Private answer"},
	}, nil, &answer.Conversation)
	if err != nil {
		t.Fatal(err)
	}
	if follow.Conversation != answer.Conversation {
		t.Fatalf("follow conversation = %q, want %q", follow.Conversation, answer.Conversation)
	}
	if history, _ = state.ChatHistoryCmd(answer.Conversation); len(history) != 4 {
		t.Fatalf("follow history len = %d, want 4", len(history))
	}
	conversations, err := state.ChatConversationsCmd(nil, nil)
	if err != nil || len(conversations) != 1 || conversations[0].ID != answer.Conversation {
		t.Fatalf("conversations = %+v err=%v", conversations, err)
	}
	var convCount, turnCount int
	if err := st.DB().QueryRow("SELECT COUNT(*) FROM chat_conversations").Scan(&convCount); err != nil {
		t.Fatal(err)
	}
	if err := st.DB().QueryRow("SELECT COUNT(*) FROM chat_turns").Scan(&turnCount); err != nil {
		t.Fatal(err)
	}
	if convCount != 0 || turnCount != 0 {
		t.Fatalf("private chat wrote db: conversations=%d turns=%d", convCount, turnCount)
	}
	if err := state.RenameChatConversationCmd(answer.Conversation, "Renamed"); err != nil {
		t.Fatal(err)
	}
	conversations, _ = state.ChatConversationsCmd(nil, nil)
	if conversations[0].Title != "Renamed" {
		t.Fatalf("renamed = %q", conversations[0].Title)
	}
	if err := state.DeleteChatConversationCmd(answer.Conversation); err != nil {
		t.Fatal(err)
	}
	if conversations, _ = state.ChatConversationsCmd(nil, nil); len(conversations) != 0 {
		t.Fatalf("after delete = %+v", conversations)
	}
}
