package app

import (
	"math"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/zalando/go-keyring"
)

func TestStoreMeetingSetters(t *testing.T) {
	st, err := openStoreMemory()
	if err != nil {
		t.Fatal(err)
	}
	defer st.CloseDB()
	meeting := NewMeeting{ID: "m1", Title: "Sync", StartedAt: "2026-12-10T10:00:00Z", Language: "en", Dir: "/tmp/m1"}
	if err := st.InsertMeeting(meeting); err != nil {
		t.Fatal(err)
	}
	if err := st.RenameMeeting("m1", "  "); err == nil {
		t.Fatal("blank rename accepted")
	}
	if err := st.RenameMeeting("m1", "New title"); err != nil {
		t.Fatal(err)
	}
	if err := st.FinishRecovered("m1", 30_000); err != nil {
		t.Fatal(err)
	}
	detail, err := st.Detail("m1")
	if err != nil {
		t.Fatal(err)
	}
	if detail.Title != "New title" {
		t.Fatalf("title = %q", detail.Title)
	}
	if detail.EndedAt == nil || *detail.EndedAt != "2026-12-10T10:00:30Z" {
		t.Fatalf("ended = %v, want start+30s", detail.EndedAt)
	}
	if detail.Status != "recorded" {
		t.Fatalf("status = %q", detail.Status)
	}
	if err := st.SetItemDone("m1", 99, true); err == nil {
		t.Fatal("missing item toggle accepted")
	}
	if err := st.SetUserNotes("m1", "hello notes"); err != nil {
		t.Fatal(err)
	}
	if err := st.SetSpeakers("m1", map[string]string{"Speaker 1": "Ana", "": "ghost"}); err != nil {
		t.Fatal(err)
	}
	detail, _ = st.Detail("m1")
	if detail.UserNotes != "hello notes" || detail.Speakers["Speaker 1"] != "Ana" {
		t.Fatalf("detail = %+v", detail)
	}
	if _, ok := detail.Speakers[""]; ok {
		t.Fatal("empty speaker label kept")
	}
	dir, err := st.MeetingDir("m1")
	if err != nil || dir == nil || *dir != "/tmp/m1" {
		t.Fatalf("dir = %v err %v", dir, err)
	}
	missing, _ := st.MeetingDir("nope")
	if missing != nil {
		t.Fatalf("missing dir = %v", missing)
	}
}

func TestPurgeTrashAllAndRetention(t *testing.T) {
	st, err := openStoreMemory()
	if err != nil {
		t.Fatal(err)
	}
	defer st.CloseDB()
	_ = st.DeleteFolder("00000000-0000-4000-8000-000000000001")
	trash := func(id string) {
		t.Helper()
		m := NewMeeting{ID: id, Title: id, StartedAt: "2026-12-10T10:00:00Z", Language: "en", Dir: filepath.Join(t.TempDir(), id)}
		if err := st.InsertMeeting(m); err != nil {
			t.Fatal(err)
		}
		if err := st.TrashMeeting(id); err != nil {
			t.Fatal(err)
		}
	}
	trash("old")
	old := time.Now().Add(-40 * 24 * time.Hour).UTC().Format("2006-01-02T15:04:05Z")
	if err := st.ExecForTest("UPDATE meetings SET deleted_at = ? WHERE id = ?", old, "old"); err != nil {
		t.Fatal(err)
	}
	trash("fresh")
	ids, err := st.PurgeTrashOlder(30 * 24 * time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	if len(ids) != 1 || ids[0] != "old" {
		t.Fatalf("retention purge = %v", ids)
	}
	ids, err = st.PurgeTrashAll()
	if err != nil {
		t.Fatal(err)
	}
	if len(ids) != 1 || ids[0] != "fresh" {
		t.Fatalf("empty purge = %v", ids)
	}
	items, _ := st.ListTrash("")
	if len(items) != 0 {
		t.Fatalf("trash after purge = %+v", items)
	}
}

func TestFreshStoreSeedsDefaultSpace(t *testing.T) {
	path := filepath.Join(t.TempDir(), "oatara.db")
	st, err := openStore(path)
	if err != nil {
		t.Fatal(err)
	}
	folders, _ := st.ListFolders()
	if len(folders) != 1 || folders[0].ID != "00000000-0000-4000-8000-000000000001" || folders[0].Name != "Default" || folders[0].Icon != "emoji:🏠" {
		t.Fatalf("seeded folders = %+v", folders)
	}
	if err := st.DeleteFolder("00000000-0000-4000-8000-000000000001"); err != nil {
		t.Fatal(err)
	}
	st.CloseDB()
	reopened, err := openStore(path)
	if err != nil {
		t.Fatal(err)
	}
	defer reopened.CloseDB()
	folders, _ = reopened.ListFolders()
	if len(folders) != 0 {
		t.Fatalf("default space reseeded after delete: %+v", folders)
	}
}

func TestStoreFolderOrderAndNesting(t *testing.T) {
	st, err := openStoreMemory()
	if err != nil {
		t.Fatal(err)
	}
	defer st.CloseDB()
	_ = st.DeleteFolder("00000000-0000-4000-8000-000000000001")
	a, err := st.CreateFolder("Alpha", "emoji:🎯", nil)
	if err != nil {
		t.Fatal(err)
	}
	b, err := st.CreateFolder("Beta", "", nil)
	if err != nil {
		t.Fatal(err)
	}
	c, err := st.CreateFolder("Child", "", &a.ID)
	if err != nil {
		t.Fatal(err)
	}
	// Cycle guard: Alpha cannot move under its own child.
	if err := st.SetFolderParent(a.ID, &c.ID); err == nil || !strings.Contains(err.Error(), "own child") {
		t.Fatalf("cycle err = %v", err)
	}
	if err := st.SetFolderParent(c.ID, &c.ID); err == nil {
		t.Fatal("self parent accepted")
	}
	// Move Beta up past Alpha.
	if err := st.MoveFolder(b.ID, true); err != nil {
		t.Fatal(err)
	}
	folders, _ := st.ListFolders()
	if folders[0].ID != b.ID {
		t.Fatalf("order after move = %+v", folders)
	}
	// Reorder with unknown id ignored.
	if err := st.ReorderFolders([]string{"ghost", a.ID, b.ID, c.ID}); err != nil {
		t.Fatal(err)
	}
	folders, _ = st.ListFolders()
	if folders[0].ID != a.ID || folders[1].ID != b.ID {
		t.Fatalf("order after reorder = %+v", folders)
	}
	// Delete Alpha: child loses its parent.
	if err := st.DeleteFolder(a.ID); err != nil {
		t.Fatal(err)
	}
	folders, _ = st.ListFolders()
	for _, folder := range folders {
		if folder.ID == c.ID && folder.ParentID != nil {
			t.Fatalf("child kept dangling parent: %+v", folder)
		}
	}
	if a.Icon != "emoji:🎯" {
		t.Fatalf("created icon = %q", a.Icon)
	}
	if err := st.SetFolderIcon("ghost", "emoji:🏷️"); err == nil {
		t.Fatal("icon on missing tag accepted")
	}
	if err := st.SetFolderIcon(b.ID, "bogus"); err != nil {
		t.Fatal(err)
	}
	if err := st.SetFolderIcon(b.ID, "emoji:💼"); err != nil {
		t.Fatal(err)
	}
	folders, _ = st.ListFolders()
	for _, folder := range folders {
		if folder.ID == b.ID && folder.Icon != "emoji:💼" {
			t.Fatalf("stored icon = %q", folder.Icon)
		}
	}
}

func TestStoreNotesAndStats(t *testing.T) {
	st, err := openStoreMemory()
	if err != nil {
		t.Fatal(err)
	}
	defer st.CloseDB()
	note := Note{ID: "n1", Title: "Idea", Body: "body", CreatedAt: "2026-12-10T10:00:00Z", UpdatedAt: "2026-12-10T10:00:00Z"}
	if _, err := st.UpsertNote(note); err != nil {
		t.Fatal(err)
	}
	note.Body = "updated"
	if _, err := st.UpsertNote(note); err != nil {
		t.Fatal(err)
	}
	notes, _ := st.ListNotes()
	if len(notes) != 1 || notes[0].Body != "updated" {
		t.Fatalf("notes = %+v", notes)
	}
	if err := st.SetNotePinned("n1", true); err != nil {
		t.Fatal(err)
	}
	meeting := NewMeeting{ID: "m1", Title: "Sync", StartedAt: "2026-12-10T10:00:00Z", Language: "en", Dir: "/tmp/m1"}
	_ = st.InsertMeeting(meeting)
	_ = st.ReplaceSegments("m1", []TranscriptSegment{
		{Index: 0, StartMs: 0, EndMs: 1000, Speaker: "Speaker 1", Text: "We ship Friday now"},
		{Index: 1, StartMs: 1000, EndMs: 2000, Speaker: "Speaker 2", Text: "Legal approves the launch"},
	})
	_ = st.ReplaceItems("m1", []NewItem{
		{Kind: "action", Text: "Ship it"},
		{Kind: "decision", Text: "Friday"},
	})
	stats, err := st.Stats()
	if err != nil {
		t.Fatal(err)
	}
	if stats.Meetings != 1 || stats.Actions != 1 || stats.Decisions != 1 || stats.Words != 8 {
		t.Fatalf("stats = %+v", stats)
	}
	hits, err := st.SegmentMatches([]string{"ship"}, 12, nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(hits) != 1 || hits[0].MeetingID != "m1" {
		t.Fatalf("hits = %+v", hits)
	}
	summaries, err := st.RecentSummaries(20, nil)
	if err != nil || len(summaries) != 0 {
		t.Fatalf("summaries = %+v err %v", summaries, err)
	}
	_ = st.SetSummary("m1", "Done.")
	summaries, _ = st.RecentSummaries(20, nil)
	if len(summaries) != 1 {
		t.Fatalf("summaries after set = %+v", summaries)
	}
	unfinished, err := st.Unfinished()
	if err != nil || len(unfinished) != 0 {
		t.Fatalf("unfinished = %v err %v", unfinished, err)
	}
	_ = st.SetStatus("m1", "recording")
	unfinished, _ = st.Unfinished()
	if len(unfinished) != 1 {
		t.Fatalf("unfinished = %v, want [m1]", unfinished)
	}
}

func TestStoreChatThreads(t *testing.T) {
	st, err := openStoreMemory()
	if err != nil {
		t.Fatal(err)
	}
	defer st.CloseDB()
	conv, err := st.CreateConversation("meeting:m1", "Please show me the budget numbers from yesterday please")
	if err != nil {
		t.Fatal(err)
	}
	if conv.Title == "" || len(strings.Fields(conv.Title)) > 6 {
		t.Fatalf("title = %q (store concise_title caps at six words)", conv.Title)
	}
	if _, err := st.AppendChatTurn(conv.ID, "user", "when do we ship?", nil); err != nil {
		t.Fatal(err)
	}
	sources := `[{"meetingId":"m1"}]`
	if _, err := st.AppendChatTurn(conv.ID, "assistant", "Friday.", &sources); err != nil {
		t.Fatal(err)
	}
	thread, err := st.ChatThread(conv.ID, 200)
	if err != nil || len(thread) != 2 || thread[0].Role != "user" {
		t.Fatalf("thread = %+v err %v", thread, err)
	}
	if err := st.TruncateChatThread(conv.ID, 1); err != nil {
		t.Fatal(err)
	}
	thread, _ = st.ChatThread(conv.ID, 200)
	if len(thread) != 1 {
		t.Fatalf("after truncate = %+v", thread)
	}
	if err := st.SetConversationPinned(conv.ID, true); err != nil {
		t.Fatal(err)
	}
	list, _ := st.Conversations("meeting:m1", 50)
	if len(list) != 1 || !list[0].Pinned {
		t.Fatalf("conversations = %+v", list)
	}
	if err := st.DeleteConversation(conv.ID); err != nil {
		t.Fatal(err)
	}
	list, _ = st.Conversations("meeting:m1", 50)
	if len(list) != 0 {
		t.Fatalf("after delete = %+v", list)
	}
	thread, _ = st.ChatThread(conv.ID, 200)
	if len(thread) != 0 {
		t.Fatalf("turns after delete = %+v", thread)
	}
}

func toneSamples(freq float64, rate uint32, ms int) []float32 {
	n := int(float64(rate) * float64(ms) / 1000.0)
	out := make([]float32, n)
	for i := range out {
		out[i] = float32(0.6 * math.Sin(2*math.Pi*freq*float64(i)/float64(rate)))
	}
	return out
}

func silenceSamples(rate uint32, ms int) []float32 {
	return make([]float32, int(float64(rate)*float64(ms)/1000.0))
}

func TestAnalyticsTimeline(t *testing.T) {
	frames := RmsFrames(toneSamples(440, 16000, 100), 16000, 50)
	if len(frames) != 2 {
		t.Fatalf("frames = %d, want 2", len(frames))
	}
	if frames[0] < 0.35 || frames[0] > 0.5 {
		t.Fatalf("frame rms = %v", frames[0])
	}
	quiet := make([]float32, 100)
	for i := range quiet {
		quiet[i] = 0.0001
	}
	noisy := make([]float32, 100)
	for i := range noisy {
		noisy[i] = 0.02
	}
	if !(SilenceThreshold(quiet) < SilenceThreshold(noisy)) {
		t.Fatal("threshold does not track noise")
	}
	flags := []bool{true, true, true, true, true, true, false, false, false, false, false, false, false, true, true, true, false, false, false, false, false, false, false, true}
	ranges := RangesFromFlags(flags, 50, 6, 3)
	if len(ranges) != 2 || ranges[0] != [2]uint64{0, 300} || ranges[1] != [2]uint64{650, 800} {
		t.Fatalf("ranges = %v", ranges)
	}
	mic := append(toneSamples(300, 16000, 1000), silenceSamples(16000, 2000)...)
	system := append(silenceSamples(16000, 3000), toneSamples(300, 16000, 1000)...)
	timeline := SpeakerTimeline(mic, system, 16000)
	if len(timeline) != 2 {
		t.Fatalf("timeline = %+v", timeline)
	}
	if timeline[0].Speaker != SpeakerMic || timeline[1].Speaker != SpeakerSystem {
		t.Fatalf("timeline speakers = %+v", timeline)
	}
	if got := SpeakerInWindow(timeline, 2900, 4100); got != SpeakerSystem {
		t.Fatalf("window speaker = %q", got)
	}
	if got := SpeakerInWindow(timeline, 9000, 10000); got != "" {
		t.Fatalf("empty window speaker = %q", got)
	}
}

func TestTemplatesResolve(t *testing.T) {
	all := ListTemplates(nil, nil)
	if len(all) != 23 || all[0].ID != "standard" || !all[0].Builtin {
		t.Fatalf("builtins = %+v", all)
	}
	if !strings.HasPrefix(all[0].Name, "📝") {
		t.Fatalf("standard name lacks its emoji: %q", all[0].Name)
	}
	for _, id := range []string{"discovery", "sprint_planning", "investor_update", "pipeline_review", "project_kickoff", "standup", "prd_review", "ic_memo", "retrospective", "design_crit", "board_update"} {
		if _, ok := TemplateInstructions(id, nil); !ok {
			t.Fatalf("builtin %s missing", id)
		}
	}
	override := []Template{{ID: "sales_call", Name: "💼 My sales", Instructions: "Custom sales."}}
	if text, ok := TemplateInstructions("sales_call", override); !ok || text != "Custom sales." {
		t.Fatalf("override = %q %v", text, ok)
	}
	listed := ListTemplates(override, []string{"standup"})
	for _, entry := range listed {
		if entry.ID == "sales_call" && (entry.Builtin || entry.Name != "💼 My sales") {
			t.Fatalf("override slot = %+v", entry)
		}
		if entry.ID == "standup" && !entry.Favorite {
			t.Fatalf("standup favorite = %+v", entry)
		}
	}
	custom := []Template{{ID: "abc", Name: "Sales call", Instructions: "Summarize objections.", Builtin: false}}
	all = ListTemplates(custom, nil)
	if all[len(all)-1].ID != "abc" || all[len(all)-1].Builtin {
		t.Fatalf("custom last = %+v", all[len(all)-1])
	}
	if text, ok := TemplateInstructions("customer_interview", nil); !ok || !strings.Contains(text, "direct quotes") {
		t.Fatalf("customer interview = %q %v", text, ok)
	}
	if _, ok := TemplateInstructions("missing", custom); ok {
		t.Fatal("missing template resolved")
	}
}

func TestChatContextBuilders(t *testing.T) {
	summaryText := "The team agreed to ship."
	owner := "Speaker 1"
	detail := MeetingDetail{
		ID: "m1", Title: "Design review", StartedAt: "2026-12-10T10:00:00Z",
		Summary:  &summaryText,
		Language: "en",
		Speakers: map[string]string{"Speaker 1": "Ana"},
		Segments: []TranscriptSegment{
			{Index: 0, StartMs: 0, EndMs: 1000, Speaker: "Speaker 1", Text: "We ship Friday."},
		},
		Items: []MeetingItem{{Kind: "action", Text: "Ship it", Owner: &owner}},
	}
	ctx := MeetingChatContext(detail)
	if !strings.Contains(ctx.System, "ship") && !strings.Contains(ctx.System, "Ship") {
		t.Fatalf("context missing text:\n%s", ctx.System)
	}
	if !strings.Contains(ctx.System, "Ana") {
		t.Fatalf("context missing speaker rename:\n%s", ctx.System)
	}
	if len(ctx.Sources) != 1 || ctx.Sources[0].MeetingID != "m1" {
		t.Fatalf("sources = %+v", ctx.Sources)
	}

	keywords := ChatKeywords("What did Ana say about the budget and the launch meeting?")
	if len(keywords) == 0 || keywords[0] != "ana" {
		t.Fatalf("keywords = %v", keywords)
	}
	for _, word := range keywords {
		if word == "what" || word == "meeting" {
			t.Fatalf("stop word kept: %v", keywords)
		}
	}

	lexical := []SegmentHit{{MeetingID: "m1", Title: "A", StartMs: 0, Text: "budget approved"}}
	semantic := []SegmentHit{{MeetingID: "m2", Title: "B", StartMs: 5, Text: "budget reviewed"}}
	merged := MergeChatHits(lexical, semantic, 12)
	if len(merged) != 2 {
		t.Fatalf("merged = %+v", merged)
	}
	both := MergeChatHits(lexical, lexical, 12)
	if len(both) != 1 {
		t.Fatalf("both-found merge = %+v", both)
	}
	lib := LibraryChatContext(
		[]SummaryRow{{ID: "s1", Title: "S1", Summary: "alpha"}, {ID: "s2", Title: "S2", Summary: "beta"}},
		[]SegmentHit{{MeetingID: "m2", Title: "B", StartMs: 5, Text: "budget reviewed"}},
	)
	if len(lib.Sources) != 1 || lib.Sources[0].MeetingID != "m2" {
		t.Fatalf("library sources = %+v, want hits only", lib.Sources)
	}
	if got := ChatKeywords("Yo"); len(got) != 0 {
		t.Fatalf("keywords for Yo = %v, want none", got)
	}
	title := ChatTitle("Please tell me about the budget numbers")
	if title == "" || strings.Contains(strings.ToLower(title), "please") {
		t.Fatalf("title = %q", title)
	}
}

func TestExportMarkdown(t *testing.T) {
	summaryText := "We shipped."
	detail := MeetingDetail{
		ID: "m1", Title: "Design <review>", StartedAt: "2026-12-10T10:00:00Z",
		DurationMs: 3600000, Language: "en", Status: statusReady,
		Summary:   &summaryText,
		UserNotes: "my note",
		Speakers:  map[string]string{"Speaker 1": "Ana"},
		Segments: []TranscriptSegment{
			{Index: 0, StartMs: 65000, EndMs: 66000, Speaker: "Speaker 1", Text: "Hello <b>there</b>"},
		},
		Items: []MeetingItem{
			{Kind: "action", Text: "Ship it"},
			{Kind: "decision", Text: "Go Friday"},
		},
	}
	md := MeetingMarkdown(detail)
	for _, want := range []string{"# Design <review>", "**Speakers:** Ana", "## Summary", "## Action items", "- [ ] Ship it", "## Decisions", "**[1:05] Ana:**"} {
		if !strings.Contains(md, want) {
			t.Fatalf("markdown missing %q:\n%s", want, md)
		}
	}
}

func TestFlowsGuardRails(t *testing.T) {
	keyring.MockInit()
	st, err := openStoreMemory()
	if err != nil {
		t.Fatal(err)
	}
	defer st.CloseDB()
	dir := t.TempDir()
	settingsPath := filepath.Join(dir, "settings.json")
	state := NewAppState(st, defaultSettings(), settingsPath,
		filepath.Join(dir, "models"), filepath.Join(dir, "meetings"), dir)
	state.Emit = func(event string, payload any) {}

	if _, err := state.StartRecordingCmd(StartOptions{Mic: boolPtrFalse(), System: boolPtrFalse()}); err == nil {
		t.Fatal("start with no sources accepted")
	}
	status := state.RecordingStatusCmd()
	if status.Active {
		t.Fatal("status active with no recording")
	}
	if _, err := state.StopRecordingCmd(); err == nil {
		t.Fatal("stop with no recording accepted")
	}
	meeting := NewMeeting{ID: "m1", Title: "Sync", StartedAt: "2026-12-10T10:00:00Z", Language: "en", Dir: filepath.Join(dir, "meetings", "m1")}
	_ = st.InsertMeeting(meeting)
	if _, err := state.SummarizeCmd("m1", nil); err == nil || !strings.Contains(err.Error(), "Transcribe") {
		t.Fatalf("summarize err = %v", err)
	}
	if _, err := state.resolveEngine("en", nil); err == nil {
		t.Fatal("resolve without models succeeded")
	} else if !strings.Contains(err.Error(), "No speech model installed") {
		t.Fatalf("resolve err = %v", err)
	}
	if _, err := state.TestAsrCmd(Settings{MeetingLanguage: "en"}, ""); err == nil || !strings.Contains(err.Error(), "No speech model installed") {
		t.Fatalf("test asr err = %v", err)
	}
	// Settings mask round trip through the state service.
	next := state.currentSettings()
	next.CustomProviders[0].APIKey = "sk-secret"
	saved, err := state.SaveSettings(next)
	if err != nil {
		t.Fatal(err)
	}
	if saved.CustomProviders[0].APIKey != secretPreserve {
		t.Fatalf("saved key exposed: %q", saved.CustomProviders[0].APIKey)
	}
	if got := state.GetSettings(); got.CustomProviders[0].APIKey != secretPreserve {
		t.Fatalf("get key exposed: %q", got.CustomProviders[0].APIKey)
	}
	// File-backed whisper resolves for a whisper-language meeting.
	whisperDir := filepath.Join(dir, "models", FamilyWhisper.ID())
	if err := os.MkdirAll(whisperDir, 0o755); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"small-encoder.int8.onnx", "small-decoder.int8.onnx", "small-tokens.txt"} {
		if err := os.WriteFile(filepath.Join(whisperDir, name), []byte{}, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	resolved, err := state.resolveEngine("th", nil)
	if err != nil {
		t.Fatal(err)
	}
	if resolved.family != FamilyWhisper || resolved.files == nil || resolved.files.Encoder == "" {
		t.Fatalf("resolved = %+v", resolved)
	}
	// Without sherpa whisper files, a ggml market model resolves instead.
	if err := os.RemoveAll(whisperDir); err != nil {
		t.Fatal(err)
	}
	ggmlDir := filepath.Join(dir, "models", "market", "ggerganov", "whisper.cpp")
	if err := os.MkdirAll(ggmlDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(ggmlDir, "ggml-tiny.en.bin"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	resolved, err = state.resolveEngine("en", nil)
	if err != nil {
		t.Fatal(err)
	}
	if resolved.family != FamilyWhisper || resolved.files != nil || !strings.HasSuffix(resolved.ggml, "ggml-tiny.en.bin") {
		t.Fatalf("ggml resolved = %+v", resolved)
	}
	// The fake ggml bytes pass resolution, then fail to load on decode.
	if _, err := state.TestAsrCmd(Settings{MeetingLanguage: "en"}, "eA=="); err == nil || strings.Contains(err.Error(), "not installed") {
		t.Fatalf("test asr err = %v", err)
	}
	custom := filepath.Join(dir, "custom.gguf")
	if err := os.WriteFile(custom, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	model, err := InspectCustomModel(custom)
	if err != nil {
		t.Fatal(err)
	}
	state.mutSettings(func(settings *Settings) {
		settings.CustomModels = []CustomModel{model}
		settings.ActiveCustomModel = model.ID
	})
	resolved, err = state.resolveEngine("en", nil)
	if err != nil || resolved.gguf != custom || resolved.family != FamilyWhisper {
		t.Fatalf("custom gguf resolved = %+v, err = %v", resolved, err)
	}
}

func TestSemanticFloor(t *testing.T) {
	strong := []VectorHit{{ID: 1, Similarity: 0.8}, {ID: 2, Similarity: 0.5}, {ID: 3, Similarity: 0.3}}
	if got := semanticFloor(strong); len(got) != 2 {
		t.Fatalf("strong floor kept %d, want 2 (0.8, 0.5)", len(got))
	}
	noise := []VectorHit{{ID: 1, Similarity: 0.2}, {ID: 2, Similarity: 0.1}}
	if got := semanticFloor(noise); len(got) != 0 {
		t.Fatalf("noise floor kept %d, want 0", len(got))
	}
	if got := semanticFloor(nil); len(got) != 0 {
		t.Fatalf("empty floor kept %d, want 0", len(got))
	}
}

func boolPtrFalse() *bool { v := false; return &v }
