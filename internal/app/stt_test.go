package app

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func TestRegistryCoversTwentyLanguages(t *testing.T) {
	if len(LanguagesV1) != 20 {
		t.Fatalf("languages = %d, want 20", len(LanguagesV1))
	}
	seen := map[string]bool{}
	for _, lang := range LanguagesV1 {
		if seen[lang.Code] {
			t.Fatalf("duplicate language %s", lang.Code)
		}
		seen[lang.Code] = true
	}
}

func TestFamilyForResolution(t *testing.T) {
	if got := FamilyFor("en", nil); got != FamilyParakeet {
		t.Fatalf("en = %v, want parakeet", got)
	}
	if got := FamilyFor("ja", nil); got != FamilySenseVoice {
		t.Fatalf("ja = %v, want sense_voice", got)
	}
	if got := FamilyFor("th", nil); got != FamilyWhisper {
		t.Fatalf("th = %v, want whisper", got)
	}
	if got := FamilyFor("auto", nil); got != FamilyWhisper {
		t.Fatalf("auto = %v, want whisper", got)
	}
	if got := FamilyFor("xx", nil); got != FamilyWhisper {
		t.Fatalf("unknown = %v, want whisper", got)
	}
	forced := FamilyWhisperLarge
	if got := FamilyFor("en", &forced); got != FamilyWhisperLarge {
		t.Fatalf("forced = %v, want whisper_large", got)
	}
}

func TestSupportsMatrix(t *testing.T) {
	cases := []struct {
		family Family
		code   string
		want   bool
	}{
		{FamilyWhisper, "th", true},
		{FamilyWhisperTurbo, "bn", true},
		{FamilyParakeet, "en", true},
		{FamilyParakeet, "th", false},
		{FamilyParakeet, "auto", true},
		{FamilySenseVoice, "zh", true},
		{FamilySenseVoice, "fr", false},
		{FamilyCohereTranscribe, "el", true},
		{FamilyCohereTranscribe, "th", false},
		{FamilyCanaryFlash, "de", true},
		{FamilyCanaryFlash, "it", false},
		{FamilyParakeetV2, "es", true},
		{FamilyParakeetV2, "hi", false},
		{FamilyMoonshineTiny, "en", true},
		{FamilyMoonshineTiny, "es", false},
		{FamilyQwen3Asr, "fil", true},
		{FamilyQwen3Asr, "bn", false},
	}
	for _, c := range cases {
		if got := Supports(c.family, c.code); got != c.want {
			t.Fatalf("Supports(%s, %s) = %v, want %v", c.family, c.code, got, c.want)
		}
	}
}

func TestLanguageHelperValues(t *testing.T) {
	if got := WhisperLanguage("auto"); got != "" {
		t.Fatalf("whisper auto = %q, want empty", got)
	}
	if got := WhisperLanguage("es"); got != "es" {
		t.Fatalf("whisper es = %q", got)
	}
	if got := SenseVoiceLanguage("fr"); got != "auto" {
		t.Fatalf("sensevoice fr = %q, want auto", got)
	}
	if got := SenseVoiceLanguage("ja"); got != "ja" {
		t.Fatalf("sensevoice ja = %q", got)
	}
	if got := CohereLanguage("th"); got != "en" {
		t.Fatalf("cohere th = %q, want en", got)
	}
	if got := CanaryLanguage("it"); got != "en" {
		t.Fatalf("canary it = %q, want en", got)
	}
}

func TestFamilyFromName(t *testing.T) {
	for _, family := range AllFamilies() {
		got, ok := FamilyFromName(string(family))
		if !ok || got != family {
			t.Fatalf("round trip %s failed: %v %v", family, got, ok)
		}
	}
	if _, ok := FamilyFromName("nope"); ok {
		t.Fatal("unknown name reported ok")
	}
}

func touchFiles(t *testing.T, dir string, names ...string) {
	t.Helper()
	for _, name := range names {
		if err := os.WriteFile(filepath.Join(dir, name), []byte{}, 0o644); err != nil {
			t.Fatal(err)
		}
	}
}

func TestResolveSenseVoiceFiles(t *testing.T) {
	dir := t.TempDir()
	touchFiles(t, dir, "model.int8.onnx", "tokens.txt")
	files, err := ResolveModelFiles(dir, FamilySenseVoice)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasSuffix(files.Single, "model.int8.onnx") {
		t.Fatalf("single = %s", files.Single)
	}
	if !strings.HasSuffix(files.Tokens, "tokens.txt") {
		t.Fatalf("tokens = %s", files.Tokens)
	}
}

func TestResolveWhisperFilesByRole(t *testing.T) {
	dir := t.TempDir()
	touchFiles(t, dir, "small-encoder.int8.onnx", "small-decoder.int8.onnx", "small-tokens.txt")
	files, err := ResolveModelFiles(dir, FamilyWhisper)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasSuffix(files.Encoder, "small-encoder.int8.onnx") {
		t.Fatalf("encoder = %s", files.Encoder)
	}
	if !strings.HasSuffix(files.Decoder, "small-decoder.int8.onnx") {
		t.Fatalf("decoder = %s", files.Decoder)
	}
}

func TestResolveParakeetFiles(t *testing.T) {
	dir := t.TempDir()
	touchFiles(t, dir, "encoder.int8.onnx", "decoder.int8.onnx", "joiner.int8.onnx", "tokens.txt")
	files, err := ResolveModelFiles(dir, FamilyParakeet)
	if err != nil {
		t.Fatal(err)
	}
	if files.Joiner == "" || files.Encoder == "" {
		t.Fatalf("files = %+v", files)
	}
}

func TestResolveReportsMissingFiles(t *testing.T) {
	dir := t.TempDir()
	touchFiles(t, dir, "tokens.txt")
	_, err := ResolveModelFiles(dir, FamilyWhisper)
	if err == nil || !strings.Contains(err.Error(), "encoder") {
		t.Fatalf("err = %v", err)
	}
	if ModelInstalled(dir, FamilyWhisper) {
		t.Fatal("reported installed without files")
	}
}

func TestResolveReportsMissingDirectory(t *testing.T) {
	_, err := ResolveModelFiles("/nonexistent/model", FamilyParakeet)
	if err == nil || !strings.Contains(err.Error(), "not installed") {
		t.Fatalf("err = %v", err)
	}
}

func tokenAt(startMs uint64, text string) Token {
	return Token{StartMs: startMs, EndMs: startMs + 80, Text: text}
}

func rawAt(startMs, endMs uint64, text string) RawSegment {
	return RawSegment{StartMs: startMs, EndMs: endMs, Text: text}
}

func TestGroupTokensOnSentenceEnd(t *testing.T) {
	segments := GroupTokens([]Token{
		tokenAt(0, " Hello"),
		tokenAt(100, " there."),
		tokenAt(900, " Second"),
		tokenAt(1200, " point"),
	}, 2000)
	if len(segments) != 2 {
		t.Fatalf("segments = %+v", segments)
	}
	if segments[0].Text != "Hello there." {
		t.Fatalf("first = %q", segments[0].Text)
	}
	if segments[1].Text != "Second point" {
		t.Fatalf("second = %q", segments[1].Text)
	}
}

func TestGroupTokensOnLongPauses(t *testing.T) {
	segments := GroupTokens([]Token{tokenAt(0, " First"), tokenAt(2000, " Second")}, 3000)
	if len(segments) != 2 || segments[1].StartMs != 2000 {
		t.Fatalf("segments = %+v", segments)
	}
}

func TestGroupTokensRespectsMaxLength(t *testing.T) {
	tokens := []Token{}
	for i := 0; i < 40; i++ {
		tokens = append(tokens, tokenAt(uint64(i*1000), " word"))
	}
	segments := GroupTokens(tokens, 40000)
	if len(segments) <= 1 {
		t.Fatalf("segments = %d, want more than 1", len(segments))
	}
	for _, s := range segments {
		if s.EndMs-s.StartMs > 16000 {
			t.Fatalf("segment too long: %+v", s)
		}
	}
}

func TestGroupTokensCJKPunctuation(t *testing.T) {
	segments := GroupTokens([]Token{tokenAt(0, "你好。"), tokenAt(500, "再见。")}, 1000)
	if len(segments) != 2 {
		t.Fatalf("segments = %+v", segments)
	}
}

func TestGroupTokensDropsEmpty(t *testing.T) {
	segments := GroupTokens([]Token{tokenAt(0, "   ")}, 1000)
	if len(segments) != 0 {
		t.Fatalf("segments = %+v", segments)
	}
}

func TestSplitLongSegmentsBySentence(t *testing.T) {
	out := SplitLongSegments([]RawSegment{
		rawAt(0, 30_000, "First sentence here. Second one follows! Third has questions? And a fourth chunk of speech to finish."),
	})
	if len(out) != 4 {
		t.Fatalf("segments = %+v", out)
	}
	if out[0].StartMs != 0 || out[3].EndMs != 30_000 {
		t.Fatalf("span = %+v", out)
	}
	for i, s := range out {
		if s.EndMs <= s.StartMs {
			t.Fatalf("empty timespan: %+v", s)
		}
		if i > 0 && s.StartMs < out[i-1].EndMs {
			t.Fatalf("overlapping pieces: %+v", out)
		}
	}
}

func TestSplitLongSegmentsKeepsShort(t *testing.T) {
	in := []RawSegment{rawAt(1000, 4000, "Short one.")}
	out := SplitLongSegments(in)
	if len(out) != 1 || out[0].Text != "Short one." || out[0].StartMs != 1000 {
		t.Fatalf("out = %+v", out)
	}
}

func TestSeamDedupeDropsRepeatedWords(t *testing.T) {
	out := DedupeSeams([]RawSegment{
		rawAt(0, 5000, "We ship on Friday and keep the notes"),
		rawAt(4800, 7000, "keep the notes documented for legal"),
	})
	if len(out) != 2 {
		t.Fatalf("out = %+v", out)
	}
	if out[1].Text != "documented for legal" {
		t.Fatalf("trimmed = %q", out[1].Text)
	}
	if out[1].StartMs != 5000 {
		t.Fatalf("start = %d, want 5000", out[1].StartMs)
	}
}

func TestSeamDedupeDropsRepeatedSegment(t *testing.T) {
	out := DedupeSeams([]RawSegment{
		rawAt(0, 5000, "Legal needs a review."),
		rawAt(4900, 5000, "Legal needs a review."),
	})
	if len(out) != 1 {
		t.Fatalf("out = %+v", out)
	}
}

func TestSeamDedupeKeepsNewSpeech(t *testing.T) {
	out := DedupeSeams([]RawSegment{
		rawAt(0, 5000, "Scope is ready."),
		rawAt(4900, 6000, "Legal needs a review."),
	})
	if len(out) != 2 || out[1].Text != "Legal needs a review." || out[1].StartMs != 5000 {
		t.Fatalf("out = %+v", out)
	}
}

func TestFindExtractedAndDirSize(t *testing.T) {
	root := t.TempDir()
	folder := filepath.Join(root, "sherpa-onnx-"+FamilyWhisper.ID())
	if err := os.MkdirAll(filepath.Join(folder, "nested"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(folder, "a.onnx"), make([]byte, 100), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(folder, "nested/b.txt"), make([]byte, 50), 0o644); err != nil {
		t.Fatal(err)
	}
	found, err := FindExtractedModel(root, FamilyWhisper)
	if err != nil {
		t.Fatal(err)
	}
	if found != folder {
		t.Fatalf("found = %s, want %s", found, folder)
	}
	if got := DirSize(folder); got != 150 {
		t.Fatalf("dir size = %d, want 150", got)
	}
	if got := DirSize(filepath.Join(folder, "absent")); got != 0 {
		t.Fatalf("absent size = %d, want 0", got)
	}
}

func TestArchiveEntriesInside(t *testing.T) {
	if _, err := exec.LookPath("tar"); err != nil {
		t.Skip("tar not available")
	}
	root := t.TempDir()
	src := filepath.Join(root, "model")
	if err := os.MkdirAll(src, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(src, "tokens.txt"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	good := filepath.Join(root, "good.tar.bz2")
	cmd := exec.Command("tar", "-cjf", good, "-C", root, "model")
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Skipf("tar create failed: %v %s", err, out)
	}
	if !ArchiveEntriesInside(good, root) {
		t.Fatal("good archive rejected")
	}
}

func TestLiveSkipTarget(t *testing.T) {
	window := uint64(8 * TargetRate)
	if _, ok := liveSkipTarget(0, window, window); ok {
		t.Fatal("short backlog should not skip")
	}
	target, ok := liveSkipTarget(0, window*4, window)
	if !ok || target != window*3 {
		t.Fatalf("target = %d ok=%v, want %d", target, ok, window*3)
	}
}

func TestPcmLengthAndWindow(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "mic.wav")
	samples := []float32{0.1, -0.2, 0.3}
	if err := WriteMono(path, TargetRate, samples); err != nil {
		t.Fatal(err)
	}
	length, err := pcmLength(path)
	if err != nil {
		t.Fatal(err)
	}
	if length != 3 {
		t.Fatalf("length = %d, want 3", length)
	}
	window, err := readLiveWindow(&path, 1, 3)
	if err != nil {
		t.Fatal(err)
	}
	if len(window) != 3 {
		t.Fatalf("window len = %d", len(window))
	}
	approxFloat(t, window[0], -0.2)
	approxFloat(t, window[2], 0)
}

// TestRealModelTranscribesSilence runs the installed Parakeet model when the
// user library has one. It skips cleanly on machines without the model.

func approxFloat(t *testing.T, got, want float32) {
	t.Helper()
	diff := got - want
	if diff < 0 {
		diff = -diff
	}
	if diff > 0.001 {
		t.Fatalf("got %v want %v", got, want)
	}
}

func TestRealModelTranscribesSilence(t *testing.T) {
	modelsRoot := filepath.Join(appDataDir(), "models")
	dir := filepath.Join(modelsRoot, FamilyParakeet.ID())
	files, err := ResolveModelFiles(dir, FamilyParakeet)
	if err != nil {
		t.Skipf("parakeet model not installed: %v", err)
	}
	wavPath := filepath.Join(t.TempDir(), "silence.wav")
	silence := make([]float32, TargetRate*2)
	if err := WriteMono(wavPath, TargetRate, silence); err != nil {
		t.Fatal(err)
	}
	var lastDone, lastTotal uint32
	segments, err := Transcribe(wavPath, files, FamilyParakeet, "en", func(done, total uint32) {
		lastDone, lastTotal = done, total
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Logf("silence segments: %d", len(segments))
	if lastTotal == 0 || lastDone != lastTotal {
		t.Fatalf("progress %d/%d", lastDone, lastTotal)
	}

	session, err := OpenLiveSession(files, FamilyParakeet, "en")
	if err != nil {
		t.Fatal(err)
	}
	defer session.Close()
	_ = session.Decode(silence)
}
