package app

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync/atomic"
	"testing"
)

func TestMain(m *testing.M) {
	// httptest servers live on loopback. Keep them out of any proxy this
	// machine routes traffic through.
	os.Setenv("NO_PROXY", "127.0.0.1,localhost")
	os.Setenv("no_proxy", "127.0.0.1,localhost")
	os.Exit(m.Run())
}

func useProvider(s *Settings, shape, base, key, model string) {
	id := "test"
	s.CustomProviders = []CustomProvider{{
		ID: id, Name: "Test", BaseURL: base, APIKey: key, Shape: shape,
	}}
	s.ActiveCustomProviderID = &id
	s.ActiveAgentID = ""
	s.AIModel = model
}

func readBody(t *testing.T, r *http.Request) map[string]any {
	t.Helper()
	data, err := io.ReadAll(r.Body)
	if err != nil {
		t.Fatal(err)
	}
	var body map[string]any
	if err := json.Unmarshal(data, &body); err != nil {
		t.Fatalf("request body not JSON: %v (%s)", err, data)
	}
	return body
}

func TestOllamaSummarizeJSONMode(t *testing.T) {
	var gotBody map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotBody = readBody(t, r)
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprint(w, `{"message":{"content":"{\"summary\":\"Done.\",\"actions\":[{\"text\":\"Ship\",\"owner\":\"Ana\",\"quote\":\"We ship.\"}],\"decisions\":[]}"}}`)
	}))
	defer srv.Close()

	s := defaultSettings()
	useProvider(&s, "ollama", srv.URL, "", "llama3.2")
	summary, err := Summarize(s, "en", "Ana: We ship on Friday.", nil, "")
	if err != nil {
		t.Fatal(err)
	}
	if summary.Summary != "Done." {
		t.Fatalf("summary = %q", summary.Summary)
	}
	if len(summary.Actions) != 1 || summary.Actions[0].Text != "Ship" {
		t.Fatalf("actions = %+v", summary.Actions)
	}
	if summary.Actions[0].Owner == nil || *summary.Actions[0].Owner != "Ana" {
		t.Fatalf("owner = %v", summary.Actions[0].Owner)
	}
	if gotBody["format"] != "json" {
		t.Fatalf("format = %v, want json", gotBody["format"])
	}
	if gotBody["model"] != "llama3.2" {
		t.Fatalf("model = %v", gotBody["model"])
	}
}

func TestOpenAICompatibleSummarize(t *testing.T) {
	var gotPath string
	var gotAuth string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotPath = r.URL.Path
		gotAuth = r.Header.Get("Authorization")
		readBody(t, r)
		fmt.Fprint(w, `{"choices":[{"message":{"content":"{\"summary\":\"Shipped.\",\"actions\":[],\"decisions\":[\"Launch Friday\"]}"}}]}`)
	}))
	defer srv.Close()

	s := defaultSettings()
	useProvider(&s, "openai", srv.URL+"/v1", "sk-test", "gpt-4o-mini")
	summary, err := Summarize(s, "en", "Bo: Launch Friday.", nil, "")
	if err != nil {
		t.Fatal(err)
	}
	if summary.Summary != "Shipped." {
		t.Fatalf("summary = %q", summary.Summary)
	}
	if len(summary.Decisions) != 1 || summary.Decisions[0].Text != "Launch Friday" {
		t.Fatalf("decisions = %+v", summary.Decisions)
	}
	if gotPath != "/v1/chat/completions" {
		t.Fatalf("path = %s", gotPath)
	}
	if gotAuth != "Bearer sk-test" {
		t.Fatalf("auth = %q", gotAuth)
	}
}

func TestAnthropicChatShape(t *testing.T) {
	var gotBody map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("anthropic-version") != "2023-06-01" {
			t.Errorf("missing anthropic-version header")
		}
		gotBody = readBody(t, r)
		fmt.Fprint(w, `{"content":[{"type":"text","text":"Hello from Anthropic"}]}`)
	}))
	defer srv.Close()

	s := defaultSettings()
	useProvider(&s, "anthropic", srv.URL, "sk-ant", "claude-3-5-sonnet")
	answer, err := Ask(s, "Be brief.", nil, "Say hi")
	if err != nil {
		t.Fatal(err)
	}
	if answer != "Hello from Anthropic" {
		t.Fatalf("answer = %q", answer)
	}
	if gotBody["system"] != "Be brief." {
		t.Fatalf("system = %v", gotBody["system"])
	}
	msgs, _ := gotBody["messages"].([]any)
	if len(msgs) != 1 {
		t.Fatalf("messages = %v", gotBody["messages"])
	}
}

func TestGeminiChatShape(t *testing.T) {
	var gotPath string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotPath = r.URL.Path
		if r.URL.Query().Get("key") != "g-key" {
			t.Errorf("key query = %q", r.URL.Query().Get("key"))
		}
		readBody(t, r)
		fmt.Fprint(w, `{"candidates":[{"content":{"parts":[{"text":"Hello from Gemini"}]}}]}`)
	}))
	defer srv.Close()

	s := defaultSettings()
	useProvider(&s, "gemini", srv.URL, "g-key", "gemini-2.5-flash")
	answer, err := Ask(s, "Sys.", nil, "Hi")
	if err != nil {
		t.Fatal(err)
	}
	if answer != "Hello from Gemini" {
		t.Fatalf("answer = %q", answer)
	}
	if gotPath != "/models/gemini-2.5-flash:generateContent" {
		t.Fatalf("path = %s", gotPath)
	}
}

func TestResponsesChatShape(t *testing.T) {
	var gotPath string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotPath = r.URL.Path
		readBody(t, r)
		fmt.Fprint(w, `{"output":[{"content":[{"type":"output_text","text":"Resp "}]},{"content":[{"text":"answer"}]}]}`)
	}))
	defer srv.Close()

	s := defaultSettings()
	useProvider(&s, "openaiResponses", srv.URL+"/v1", "", "gpt-4o-mini")
	answer, err := Ask(s, "Sys.", nil, "Hi")
	if err != nil {
		t.Fatal(err)
	}
	if answer != "Resp answer" {
		t.Fatalf("answer = %q", answer)
	}
	if gotPath != "/v1/responses" {
		t.Fatalf("path = %s", gotPath)
	}
}

func TestProviderErrorSurfaces(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusBadGateway)
		fmt.Fprint(w, "upstream down")
	}))
	defer srv.Close()

	s := defaultSettings()
	useProvider(&s, "openai", srv.URL+"/v1", "", "gpt-4o-mini")
	_, err := Ask(s, "Sys.", nil, "Hi")
	if err == nil || !strings.Contains(err.Error(), "502") || !strings.Contains(err.Error(), "upstream down") {
		t.Fatalf("err = %v", err)
	}
}

func TestAskStreamOpenAIFragmentsInOrder(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		readBody(t, r)
		w.Header().Set("Content-Type", "text/event-stream")
		fmt.Fprint(w, "data: {\"choices\":[{\"delta\":{\"content\":\"Hel\"}}]}\n\n")
		fmt.Fprint(w, "data: {\"choices\":[{\"delta\":{\"content\":\"lo\"}}]}\n\n")
		fmt.Fprint(w, "data: [DONE]\n\n")
	}))
	defer srv.Close()

	s := defaultSettings()
	useProvider(&s, "openai", srv.URL+"/v1", "", "gpt-4o-mini")
	var seen strings.Builder
	var fragments atomic.Int32
	answer, err := AskStream(s, "Sys.", nil, "Say hello", func(text string) {
		fragments.Add(1)
		seen.WriteString(text)
	}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if answer != "Hello" || seen.String() != "Hello" {
		t.Fatalf("answer=%q seen=%q", answer, seen.String())
	}
	if fragments.Load() != 2 {
		t.Fatalf("fragments = %d, want 2", fragments.Load())
	}
}

func TestParseSummaryVariants(t *testing.T) {
	summary, err := ParseSummary("Here you go:\n```json\n{\"summary\":\"Done\"}\n```")
	if err != nil {
		t.Fatal(err)
	}
	if summary.Summary != "Done" || len(summary.Actions) != 0 {
		t.Fatalf("summary = %+v", summary)
	}

	summary, err = ParseSummary(`{"summary":"S","actions":["plain", {"text":" task ","owner":" ","quote":"q"}], "decisions":[{"text":""}]}`)
	if err != nil {
		t.Fatal(err)
	}
	if len(summary.Actions) != 2 {
		t.Fatalf("actions = %+v", summary.Actions)
	}
	if summary.Actions[0].Text != "plain" || summary.Actions[0].Owner != nil {
		t.Fatalf("plain item = %+v", summary.Actions[0])
	}
	if summary.Actions[1].Text != "task" || summary.Actions[1].Owner != nil {
		t.Fatalf("object item = %+v", summary.Actions[1])
	}
	if len(summary.Decisions) != 0 {
		t.Fatalf("decisions = %+v", summary.Decisions)
	}

	if _, err := ParseSummary(`{"actions":[]}`); err == nil {
		t.Fatal("missing summary field accepted")
	}
	if _, err := ParseSummary("no json here"); err == nil {
		t.Fatal("non-JSON accepted")
	}
}

func TestSplitTranscriptBoundaries(t *testing.T) {
	text := "line one\nline two\nline three"
	parts := SplitTranscript(text, 100)
	if len(parts) != 1 || parts[0] != text {
		t.Fatalf("parts = %v", parts)
	}
	parts = SplitTranscript(text, 10)
	for _, part := range parts {
		if !strings.HasSuffix(part, "\n") {
			t.Fatalf("part without newline: %q", part)
		}
	}
	if strings.Join(parts, "") != text+"\n" {
		t.Fatalf("joined = %q", strings.Join(parts, ""))
	}
	long := strings.Repeat("x", 50)
	parts = SplitTranscript("a\n"+long+"\nb", 10)
	foundLong := false
	for _, part := range parts {
		if strings.Contains(part, long) {
			foundLong = true
		}
	}
	if !foundLong {
		t.Fatalf("long line split: %v", parts)
	}
}

func TestPromptIncludesLanguageAndInstructions(t *testing.T) {
	p := SummaryPrompt("es", "Be brief.", true)
	if !strings.Contains(p, "Spanish") {
		t.Fatalf("prompt missing language name:\n%s", p)
	}
	if !strings.Contains(p, "Be brief.") {
		t.Fatal("prompt missing instructions")
	}
	if !strings.Contains(p, "user typed their own notes") {
		t.Fatal("prompt missing notes rule")
	}
	if got := EffortNote("low"); !strings.Contains(got, "short") {
		t.Fatalf("effort low = %q", got)
	}
	if got := EffortNote("bogus"); got != "Reason at a normal depth." {
		t.Fatalf("effort default = %q", got)
	}
}

func TestTitleCleansAndCapsWords(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		readBody(t, r)
		fmt.Fprint(w, `{"choices":[{"message":{"content":"\"Planning: One Two Three Four Five Six Seven Eight Nine.\""}}]}`)
	}))
	defer srv.Close()
	s := defaultSettings()
	useProvider(&s, "openai", srv.URL+"/v1", "", "gpt-4o-mini")
	title, err := Title(s, "en", "A long summary.")
	if err != nil {
		t.Fatal(err)
	}
	if title != "Planning: One Two Three Four Five Six Seven" {
		t.Fatalf("title = %q", title)
	}
}

func TestAIRouteSelection(t *testing.T) {
	s := defaultSettings()
	defaultID := "default"
	s.CustomProviders = []CustomProvider{
		{ID: defaultID, Name: "Default", BaseURL: "https://api.example.com/v1", APIKey: "k1", Shape: "anthropic"},
		{ID: "alt", Name: "Alt", BaseURL: "https://alt.example/v1", APIKey: "k2", Shape: "openai"},
	}
	s.ActiveCustomProviderID = &defaultID
	route := s.aiRoute()
	if route.shape != "anthropic" || route.baseURL != "https://api.example.com/v1" || route.apiKey != "k1" {
		t.Fatalf("route = %+v", route)
	}
	altID := "alt"
	s.ActiveCustomProviderID = &altID
	route = s.aiRoute()
	if route.shape != "openai" || route.apiKey != "k2" {
		t.Fatalf("alt route = %+v", route)
	}
	s.ActiveAgentID = "codex"
	route = s.aiRoute()
	if route.shape != "acp" || route.agentCommand != "npx -y @agentclientprotocol/codex-acp" {
		t.Fatalf("agent route = %+v", route)
	}
}

func TestModelsParseAndSort(t *testing.T) {
	value := map[string]any{"data": []any{
		map[string]any{"id": "models/gpt-b"},
		map[string]any{"id": "gpt-a"},
		map[string]any{"id": "gpt-a"},
		map[string]any{"name": "gpt-c"},
	}}
	names := parseModelNames(value)
	if strings.Join(names, ",") != "gpt-a,gpt-b,gpt-c" {
		t.Fatalf("names = %v", names)
	}
}

func TestRevealPiecesRebuild(t *testing.T) {
	answer := "The team agreed to ship on Friday. Ana owns the release notes, and Bo runs the migration. Next step: a dry run on Thursday, then a short review of the numbers before the launch window."
	pieces := revealPieces(answer)
	if len(pieces) <= 1 {
		t.Fatalf("pieces = %d, want more than 1", len(pieces))
	}
	if strings.Join(pieces, "") != answer {
		t.Fatal("pieces do not rebuild the answer")
	}
	if got := revealPieces("Done."); len(got) != 1 || got[0] != "Done." {
		t.Fatalf("short = %v", got)
	}
	if got := revealPieces(""); len(got) != 0 {
		t.Fatalf("empty = %v", got)
	}
}

func TestOllamaStatusProbe(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/tags" {
			t.Errorf("path = %s", r.URL.Path)
		}
		fmt.Fprint(w, `{"models":[{"name":"llama3.2"},{"name":"qwen2.5"}]}`)
	}))
	defer srv.Close()
	status := CheckOllama(srv.URL)
	if !status.Reachable || len(status.Models) != 2 {
		t.Fatalf("status = %+v", status)
	}
}

func semanticDetail(segments []TranscriptSegment) MeetingDetail {
	summary := "The team agreed to ship on Friday."
	return MeetingDetail{
		ID:         "m1",
		Title:      "Q3 planning",
		Summary:    &summary,
		UserNotes:  "Bring the migration note.",
		Segments:   segments,
		DurationMs: 600000,
	}
}

func semanticSegment(index, startMs int64, text string) TranscriptSegment {
	return TranscriptSegment{Index: index, StartMs: startMs, EndMs: startMs + 10000, Speaker: "Speaker 1", Text: text}
}

func TestMeetingChunksHeaderAndTranscript(t *testing.T) {
	chunks := MeetingChunks(semanticDetail([]TranscriptSegment{
		semanticSegment(0, 0, "We start with scope."),
		semanticSegment(1, 10000, "Legal needs the migration note."),
	}))
	if len(chunks) != 2 {
		t.Fatalf("chunks = %+v", chunks)
	}
	if !strings.Contains(chunks[0].Text, "The team agreed to ship") || !strings.Contains(chunks[0].Text, "Bring the migration note") {
		t.Fatalf("header = %q", chunks[0].Text)
	}
	if chunks[0].StartMs != nil {
		t.Fatalf("header start = %v", chunks[0].StartMs)
	}
	if chunks[1].StartMs == nil || *chunks[1].StartMs != 0 {
		t.Fatalf("transcript start = %v", chunks[1].StartMs)
	}
	if !strings.Contains(chunks[1].Text, "Legal needs the migration note") {
		t.Fatalf("transcript = %q", chunks[1].Text)
	}
}

func TestMeetingChunksOverlapLongTranscripts(t *testing.T) {
	segments := []TranscriptSegment{}
	for i := 0; i < 40; i++ {
		segments = append(segments, semanticSegment(int64(i), int64(i*20000), "The team reviewed the release plan and the remaining risks."))
	}
	chunks := MeetingChunks(semanticDetail(segments))
	if len(chunks) <= 2 {
		t.Fatalf("chunks = %d, want more than 2", len(chunks))
	}
	for _, chunk := range chunks {
		if runeCount(chunk.Text) >= 1100 {
			t.Fatalf("chunk too long: %d chars", runeCount(chunk.Text))
		}
	}
	last := chunks[len(chunks)-1]
	if last.EndMs == nil || *last.EndMs <= 700000 {
		t.Fatalf("last end = %v", last.EndMs)
	}
}

func TestMeetingChunksHeaderOnly(t *testing.T) {
	chunks := MeetingChunks(semanticDetail(nil))
	if len(chunks) != 1 || !strings.Contains(chunks[0].Text, "Q3 planning") || chunks[0].StartMs != nil {
		t.Fatalf("chunks = %+v", chunks)
	}
}

func TestCosineSimilarityOrthogonal(t *testing.T) {
	if got := CosineSimilarity([]float32{1, 0}, []float32{0, 1}); got != 0 {
		t.Fatalf("orthogonal = %v", got)
	}
}

func TestTimestampMsFormats(t *testing.T) {
	if got := TimestampMs(5000); got != "0:05" {
		t.Fatalf("got %q", got)
	}
	if got := TimestampMs(3661000); got != "1:01:01" {
		t.Fatalf("got %q", got)
	}
}
