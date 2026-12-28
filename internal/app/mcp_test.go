package app

import (
	"bytes"
	"encoding/json"
	"strings"
	"testing"

	"com.oatara.app/internal/mcpserver"
)

func seededMCPStore(t *testing.T) *Store {
	t.Helper()
	st, err := openStoreMemory()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.CloseDB() })
	meeting := NewMeeting{
		ID: "m1", Title: "Design review", StartedAt: "2026-03-04T09:30:00Z",
		Language: "en", Dir: "/tmp/m1",
	}
	app := "Zoom"
	meeting.App = &app
	if err := st.InsertMeeting(meeting); err != nil {
		t.Fatal(err)
	}
	if err := st.ExecForTest(
		"INSERT INTO segments (meeting_id, idx, start_ms, end_ms, speaker, text) VALUES ('m1', 0, 0, 4000, 'Speaker 1', 'We ship the beta on Friday.')",
	); err != nil {
		t.Fatal(err)
	}
	if err := st.ExecForTest("UPDATE meetings SET summary = 'The team ships on Friday.' WHERE id = 'm1'"); err != nil {
		t.Fatal(err)
	}
	if err := st.ExecForTest(
		"INSERT INTO notes (id, title, body, created_at, updated_at, pinned) VALUES ('n1', 'Idea', 'Try hallway demos', '2026-03-04T10:00:00Z', '2026-03-04T11:00:00Z', 0)",
	); err != nil {
		t.Fatal(err)
	}
	return st
}

func mcpCall(t *testing.T, store *Store, name string, args map[string]any) map[string]any {
	t.Helper()
	params := map[string]any{"name": name, "arguments": args}
	result, rpcErr := mcpserver.Handle(store, "tools/call", params)
	if rpcErr != nil {
		t.Fatalf("rpc error: %+v", rpcErr)
	}
	out, _ := result.(map[string]any)
	return out
}

func mcpContentText(t *testing.T, result map[string]any) string {
	t.Helper()
	content, _ := result["content"].([]map[string]any)
	if len(content) != 1 {
		t.Fatalf("content = %v", result["content"])
	}
	text, _ := content[0]["text"].(string)
	return text
}

func TestMCPInitializeReportsCapabilities(t *testing.T) {
	result, rpcErr := mcpserver.Handle(seededMCPStore(t), "initialize", map[string]any{})
	if rpcErr != nil {
		t.Fatal(rpcErr)
	}
	obj := result.(map[string]any)
	if obj["protocolVersion"] != mcpserver.ProtocolVersion {
		t.Fatalf("protocolVersion = %v", obj["protocolVersion"])
	}
	caps := obj["capabilities"].(map[string]any)
	if _, ok := caps["tools"].(map[string]any); !ok {
		t.Fatalf("capabilities = %v", caps)
	}
	info := obj["serverInfo"].(map[string]any)
	if info["name"] != "oatara" {
		t.Fatalf("serverInfo = %v", info)
	}
}

func TestMCPListsTools(t *testing.T) {
	result, _ := mcpserver.Handle(seededMCPStore(t), "tools/list", map[string]any{})
	tools := result.(map[string]any)["tools"].([]map[string]any)
	names := []string{}
	for _, tool := range tools {
		names = append(names, tool["name"].(string))
	}
	want := "list_meetings,search_meetings,get_meeting,list_notes,search_transcripts,get_transcript,get_meeting_notes,get_chapters"
	if strings.Join(names, ",") != want {
		t.Fatalf("tools = %v", names)
	}
}

func TestMCPTranscriptAndNotesTools(t *testing.T) {
	store := seededMCPStore(t)
	transcript := mcpCall(t, store, "get_transcript", map[string]any{"id": "m1"})
	text := mcpContentText(t, transcript)
	if !strings.Contains(text, "[00:00] Speaker 1: We ship the beta on Friday.") {
		t.Fatalf("transcript = %q", text)
	}
	filtered := mcpCall(t, store, "get_transcript", map[string]any{"id": "m1", "speaker": "Nobody"})
	if mcpContentText(t, filtered) != "" {
		t.Fatalf("speaker filter = %q, want empty", mcpContentText(t, filtered))
	}
	notes := mcpCall(t, store, "get_meeting_notes", map[string]any{"id": "m1"})
	notesText := mcpContentText(t, notes)
	if !strings.Contains(notesText, "Design review") || !strings.Contains(notesText, "The team ships on Friday.") {
		t.Fatalf("notes = %q", notesText)
	}
	search := mcpCall(t, store, "search_transcripts", map[string]any{"query": "Friday"})
	if !strings.Contains(mcpContentText(t, search), "m1") {
		t.Fatalf("search_transcripts = %q", mcpContentText(t, search))
	}
	chapters := mcpCall(t, store, "get_chapters", map[string]any{"id": "m1"})
	if !strings.Contains(mcpContentText(t, chapters), "We ship the beta") {
		t.Fatalf("get_chapters = %q", mcpContentText(t, chapters))
	}
}

func TestMCPMeetingResource(t *testing.T) {
	store := seededMCPStore(t)
	list, rpcErr := mcpserver.Handle(store, "resources/list", map[string]any{})
	if rpcErr != nil {
		t.Fatal(rpcErr)
	}
	resources := list.(map[string]any)["resources"].([]map[string]any)
	if len(resources) != 1 || resources[0]["uri"] != "oatara-meeting://m1" {
		t.Fatalf("resources = %v", resources)
	}
	read, rpcErr := mcpserver.Handle(store, "resources/read", map[string]any{"uri": "oatara-meeting://m1"})
	if rpcErr != nil {
		t.Fatal(rpcErr)
	}
	contents := read.(map[string]any)["contents"].([]map[string]any)
	body := contents[0]["text"].(string)
	if !strings.Contains(body, "# Design review") || !strings.Contains(body, "We ship the beta on Friday.") {
		t.Fatalf("resource body = %q", body)
	}
}

func TestMCPListAndSearchMeetings(t *testing.T) {
	store := seededMCPStore(t)
	list := mcpCall(t, store, "list_meetings", map[string]any{})
	if list["isError"] != false {
		t.Fatalf("list isError = %v", list["isError"])
	}
	if !strings.Contains(mcpContentText(t, list), "Design review") {
		t.Fatal("list missing meeting title")
	}
	found := mcpCall(t, store, "search_meetings", map[string]any{"query": "Friday"})
	if !strings.Contains(mcpContentText(t, found), "m1") {
		t.Fatalf("search = %s", mcpContentText(t, found))
	}
	missing := mcpCall(t, store, "search_meetings", map[string]any{"query": "absent"})
	if mcpContentText(t, missing) != "[]" {
		t.Fatalf("missing = %q, want []", mcpContentText(t, missing))
	}
}

func TestMCPGetMeetingAndNotes(t *testing.T) {
	store := seededMCPStore(t)
	detail := mcpCall(t, store, "get_meeting", map[string]any{"id": "m1"})
	text := mcpContentText(t, detail)
	if !strings.Contains(text, "The team ships on Friday.") {
		t.Fatalf("detail missing summary: %s", text)
	}
	if !strings.Contains(text, "We ship the beta on Friday.") {
		t.Fatalf("detail missing transcript: %s", text)
	}
	notes := mcpCall(t, store, "list_notes", map[string]any{})
	if !strings.Contains(mcpContentText(t, notes), "hallway demos") {
		t.Fatalf("notes = %s", mcpContentText(t, notes))
	}
}

func TestMCPMissingMeetingIsToolError(t *testing.T) {
	result := mcpCall(t, seededMCPStore(t), "get_meeting", map[string]any{"id": "nope"})
	if result["isError"] != true {
		t.Fatalf("isError = %v", result["isError"])
	}
}

func TestMCPUnknownToolAndMethod(t *testing.T) {
	store := seededMCPStore(t)
	result := mcpCall(t, store, "nope", map[string]any{})
	if result["isError"] != true {
		t.Fatalf("unknown tool isError = %v", result["isError"])
	}
	_, rpcErr := mcpserver.Handle(store, "nope", map[string]any{})
	if rpcErr == nil || rpcErr.Code != -32601 {
		t.Fatalf("rpcErr = %+v, want -32601", rpcErr)
	}
	_, rpcErr = mcpserver.Handle(store, "tools/call", map[string]any{})
	if rpcErr == nil || rpcErr.Code != -32602 {
		t.Fatalf("nameless call rpcErr = %+v, want -32602", rpcErr)
	}
}

func TestMCPLimitClamps(t *testing.T) {
	store := seededMCPStore(t)
	result := mcpCall(t, store, "list_meetings", map[string]any{"limit": float64(500)})
	if result["isError"] != false {
		t.Fatalf("isError = %v", result["isError"])
	}
}

func TestMCPServeLoop(t *testing.T) {
	store := seededMCPStore(t)
	input := strings.Join([]string{
		`{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}`,
		`{"jsonrpc":"2.0","method":"notifications/initialized","params":{}}`,
		`{"jsonrpc":"2.0","id":2,"method":"ping"}`,
		`not json`,
		`{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"get_meeting","arguments":{"id":"m1"}}}`,
		``,
	}, "\n")
	var out bytes.Buffer
	if err := serveMCPStore(store, strings.NewReader(input), &out); err != nil {
		t.Fatal(err)
	}
	lines := strings.Split(strings.TrimSpace(out.String()), "\n")
	if len(lines) != 4 {
		t.Fatalf("responses = %d, want 4 (notification skipped):\n%s", len(lines), out.String())
	}
	var first map[string]any
	if err := json.Unmarshal([]byte(lines[0]), &first); err != nil {
		t.Fatal(err)
	}
	if first["id"] != float64(1) {
		t.Fatalf("first id = %v", first["id"])
	}
	var badJSON map[string]any
	if err := json.Unmarshal([]byte(lines[2]), &badJSON); err != nil {
		t.Fatal(err)
	}
	errObj := badJSON["error"].(map[string]any)
	if errObj["code"] != float64(-32700) {
		t.Fatalf("parse error code = %v", errObj["code"])
	}
	var last map[string]any
	if err := json.Unmarshal([]byte(lines[3]), &last); err != nil {
		t.Fatal(err)
	}
	result := last["result"].(map[string]any)
	content := result["content"].([]any)[0].(map[string]any)
	if !strings.Contains(content["text"].(string), "Design review") {
		t.Fatalf("last result = %v", result)
	}
}

func TestMaybeRunMCPWithoutFlag(t *testing.T) {
	if code := MaybeRunMCP([]string{"--other"}); code != -1 {
		t.Fatalf("code = %d, want -1 (run the app)", code)
	}
}
