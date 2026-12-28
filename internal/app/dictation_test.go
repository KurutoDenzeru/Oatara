package app

import (
	"math"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"com.oatara.app/internal/audio"
)

type fakeDictationDecoder struct {
	calls   int
	samples int
	next    func(call int) string
	closed  bool
}

func (f *fakeDictationDecoder) Decode(samples []float32) (string, error) {
	f.calls++
	f.samples += len(samples)
	if f.next == nil {
		return "", nil
	}
	return f.next(f.calls), nil
}

func (f *fakeDictationDecoder) Close() { f.closed = true }

func dictationTestSession(decoder liveDecoder, now func() time.Time) (*dictationSession, *[]DictationEvent) {
	events := []DictationEvent{}
	session := newDictationSession("test", "in_app", "en", Settings{}, decoder, nil, func(ev DictationEvent) {
		events = append(events, ev)
	})
	session.now = now
	return session, &events
}

func TestFinalizeDictationText(t *testing.T) {
	settings := Settings{
		TranscriptQA: true,
		Jargon:       []string{"GitHub", "Oatara", "git hub=GitHub"},
		DictationSnippets: []DictationSnippet{
			{Trigger: "brb", Expansion: "be right back"},
			{Trigger: "brb now", Expansion: "I will be right back"},
		},
	}
	got := FinalizeDictationText("  um so uh github and oatara are ready git hub brb now brb  ", settings)
	want := "So GitHub and Oatara are ready GitHub I will be right back be right back"
	if got != want {
		t.Fatalf("finalize = %q, want %q", got, want)
	}

	raw := FinalizeDictationText("  um github  ", Settings{})
	if raw != "um github" {
		t.Fatalf("cleanup off = %q, want %q", raw, "um github")
	}
	if got := FinalizeDictationText("   ", settings); got != "" {
		t.Fatalf("blank finalize = %q", got)
	}
	if got := cleanupDictation("first line. second line? uh yes"); got != "First line. Second line? Yes" {
		t.Fatalf("cleanup = %q", got)
	}
}

type gateDictationDecoder struct {
	started chan struct{}
	release chan struct{}
	calls   int
}

func (d *gateDictationDecoder) Decode(samples []float32) (string, error) {
	d.calls++
	d.started <- struct{}{}
	<-d.release
	return "hello", nil
}

func (d *gateDictationDecoder) Close() {}

func TestDictationPartialDecodeDoesNotBlockAudio(t *testing.T) {
	now := time.Unix(0, 0)
	decoder := &gateDictationDecoder{
		started: make(chan struct{}, 1),
		release: make(chan struct{}),
	}
	session, events := dictationTestSession(decoder, func() time.Time { return now })
	voiced := dictationTone(dictationFrameSamples, 0.1)
	for range 3 {
		session.push16k(voiced)
	}
	for range 25 {
		session.push16k(voiced)
	}
	now = now.Add(dictationPartialInterval)

	returned := make(chan struct{})
	go func() {
		session.pollDecode()
		close(returned)
	}()
	select {
	case <-returned:
	case <-time.After(time.Second):
		close(decoder.release)
		t.Fatal("pollDecode blocked on model decode")
	}
	select {
	case <-decoder.started:
	case <-time.After(time.Second):
		close(decoder.release)
		t.Fatal("partial decode did not start")
	}
	close(decoder.release)
	result := <-session.partialCh
	session.handlePartial(result)
	if len(*events) == 0 || (*events)[len(*events)-1].Text != "hello" {
		t.Fatalf("missing partial event, events=%+v", *events)
	}
}

func TestOpenLiveDecoderRoutesGGML(t *testing.T) {
	missing := filepath.Join(t.TempDir(), "missing.bin")
	resolved := resolvedEngine{family: FamilyWhisper, ggml: missing}
	if _, err := openLiveDecoder(resolved, "en"); err == nil || !strings.Contains(err.Error(), "whisper.cpp") {
		t.Fatalf("openLiveDecoder error = %v, want whisper.cpp error", err)
	}
	decode, closeFn := newLiveDecode(resolved, "en")
	if got := decode(make([]float32, TargetRate)); got != nil {
		t.Fatalf("decode = %v, want nil for missing model", *got)
	}
	closeFn()
}

func TestJoinDictationText(t *testing.T) {
	cases := []struct{ first, next, want string }{
		{"", "hello", "hello"},
		{"hello", "", "hello"},
		{"hello", "world", "hello world"},
		{"inter-", "national", "international"},
	}
	for _, tc := range cases {
		if got := joinDictationText(tc.first, tc.next); got != tc.want {
			t.Fatalf("join(%q, %q) = %q, want %q", tc.first, tc.next, got, tc.want)
		}
	}
}

func TestDictationStreamingVADCommitsSegments(t *testing.T) {
	now := time.Unix(0, 0)
	decoder := &fakeDictationDecoder{next: func(call int) string {
		switch call {
		case 1:
			return "hello"
		case 2:
			return "hello world"
		default:
			return "hello world tail"
		}
	}}
	session, events := dictationTestSession(decoder, func() time.Time { return now })

	voiced := dictationTone(dictationFrameSamples, 0.1)
	silent := make([]float32, dictationFrameSamples)
	for i := 0; i < 3; i++ {
		session.push16k(voiced)
	}
	if !session.speech {
		t.Fatal("speech did not start after three voiced frames")
	}
	for i := 0; i < 23; i++ {
		session.push16k(voiced)
	}
	now = now.Add(dictationPartialInterval)
	session.pollDecode()
	select {
	case result := <-session.partialCh:
		session.handlePartial(result)
	case <-time.After(time.Second):
		t.Fatal("partial decode did not finish")
	}
	if len(*events) == 0 || (*events)[len(*events)-1].Text != "hello" {
		t.Fatalf("missing partial event, events=%+v", *events)
	}

	for i := 0; i < dictationSilenceFrames; i++ {
		session.push16k(silent)
	}
	if session.speech {
		t.Fatal("speech stayed active after silence window")
	}
	if session.committed != "hello world" {
		t.Fatalf("committed = %q, want %q", session.committed, "hello world")
	}
	final, err := session.finish()
	if err != nil {
		t.Fatalf("finish error: %v", err)
	}
	if final != "hello world tail" {
		t.Fatalf("final = %q, want %q", final, "hello world tail")
	}
	if decoder.calls < 3 {
		t.Fatalf("decoder calls = %d, want at least 3", decoder.calls)
	}
}

func TestDictationResamplesDeviceRate(t *testing.T) {
	session, _ := dictationTestSession(&fakeDictationDecoder{}, func() time.Time {
		return time.Unix(0, 0)
	})
	chunk := audio.Chunk{
		SampleRate: 48000,
		Samples:    dictationTone(9600, 0.1),
	}
	session.handleChunk(chunk)
	if session.resamplerRate != 48000 {
		t.Fatalf("resampler rate = %d, want 48000", session.resamplerRate)
	}
	if !session.speech {
		t.Fatal("resampled voiced audio did not trigger speech")
	}
}

func TestDictationIgnoresSteadyNoise(t *testing.T) {
	session, _ := dictationTestSession(&fakeDictationDecoder{}, func() time.Time {
		return time.Unix(0, 0)
	})
	noise := make([]float32, dictationFrameSamples)
	for i := range noise {
		if i%2 == 0 {
			noise[i] = 0.1
		} else {
			noise[i] = -0.1
		}
	}
	for range 3 {
		session.push16k(noise)
	}
	if session.speech {
		t.Fatal("steady broadband noise triggered speech")
	}
	for range 3 {
		session.push16k(dictationTone(dictationFrameSamples, 0.1))
	}
	if !session.speech {
		t.Fatal("voiced tone did not trigger speech")
	}
}

func TestTransformSystemPrompt(t *testing.T) {
	prompt, err := transformSystemPrompt("translate", "")
	if err != nil || !strings.Contains(prompt, "into English") {
		t.Fatalf("translate default = %q, err=%v", prompt, err)
	}
	prompt, err = transformSystemPrompt("tone", "casual")
	if err != nil || !strings.Contains(prompt, "casual tone") {
		t.Fatalf("tone = %q, err=%v", prompt, err)
	}
	prompt, err = transformSystemPrompt("fix_grammar", "")
	if err != nil || !strings.Contains(prompt, "Return only the transformed text") {
		t.Fatalf("grammar = %q, err=%v", prompt, err)
	}
	if _, err := transformSystemPrompt("dance", ""); err == nil {
		t.Fatal("unknown transform accepted")
	}
}

func TestDictationFamilyPrefersDictationOverride(t *testing.T) {
	speech := string(FamilyParakeet)
	dictation := string(FamilyWhisper)
	if got := dictationFamily(Settings{DictationFamily: &dictation, ForceFamily: &speech}); got == nil || *got != FamilyWhisper {
		t.Fatalf("dictation override = %v, want whisper", got)
	}
	if got := dictationFamily(Settings{ForceFamily: &speech}); got == nil || *got != FamilyParakeet {
		t.Fatalf("speech fallback = %v, want parakeet", got)
	}
	if got := dictationFamily(Settings{}); got != nil {
		t.Fatalf("automatic = %v, want nil", got)
	}
}

func TestPruneDictationHistory(t *testing.T) {
	state := &AppState{DataDir: t.TempDir()}
	now := time.Now().UTC()
	items := []DictationHistoryItem{
		{ID: "old", CreatedAt: now.Add(-40 * 24 * time.Hour).Format(time.RFC3339)},
		{ID: "new", CreatedAt: now.Add(-time.Hour).Format(time.RFC3339)},
	}
	got := state.pruneDictationHistory(items, Settings{DictationHistoryDays: 30})
	if len(got) != 1 || got[0].ID != "new" {
		t.Fatalf("pruned = %+v", got)
	}

	many := make([]DictationHistoryItem, 0, 510)
	for i := 0; i < 510; i++ {
		many = append(many, DictationHistoryItem{
			ID:        "item",
			CreatedAt: now.Format(time.RFC3339),
		})
	}
	if got := state.pruneDictationHistory(many, Settings{DictationHistoryDays: 30}); len(got) != 500 {
		t.Fatalf("history cap = %d, want 500", len(got))
	}

	nowText := now.Format(time.RFC3339)
	big := []DictationHistoryItem{
		{ID: "old-big", CreatedAt: nowText, Text: string(make([]byte, 17<<20))},
		{ID: "new", CreatedAt: nowText, Text: "small"},
	}
	if got := state.pruneDictationHistory(big, Settings{DictationHistoryDays: 7}); len(got) != 1 || got[0].ID != "new" {
		t.Fatalf("byte cap kept %d items: %+v", len(got), got)
	}
	old := []DictationHistoryItem{{ID: "old", CreatedAt: now.Add(-8 * 24 * time.Hour).Format(time.RFC3339)}}
	if got := state.pruneDictationHistory(old, Settings{}); len(got) != 0 {
		t.Fatalf("default retention kept %+v", got)
	}
}

func dictationTone(length int, amplitude float64) []float32 {
	out := make([]float32, length)
	for i := range out {
		out[i] = float32(amplitude * math.Sin(2*math.Pi*440*float64(i)/16000))
	}
	return out
}
