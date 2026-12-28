package app

// sherpa-onnx offline recognition.
// Model files resolve by role word because archive names differ per model.
// Transcription chunks audio at 30 seconds with a 2 second overlap; seam
// duplication is removed after decoding.

import (
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"unicode"

	sherpa_onnx "github.com/k2-fsa/sherpa-onnx-go/v2/sherpa_onnx"
)

const (
	chunkSeconds         = 30
	overlapSeconds       = 2
	segmentGapMs         = 700
	segmentMaxMs         = 15000
	tokenDurationMs      = 40
	segmentSplitMaxMs    = 10000
	segmentSplitMaxRunes = 240
)

type RawSegment struct {
	StartMs uint64 `json:"startMs"`
	EndMs   uint64 `json:"endMs"`
	Text    string `json:"text"`
}

type Token struct {
	StartMs uint64
	EndMs   uint64
	Text    string
}

// ModelFiles holds the ONNX files that make up one installed model.
type ModelFiles struct {
	Tokens        string
	Encoder       string
	Decoder       string
	Joiner        string
	Single        string
	Preprocessor  string
	CachedDecoder string
	ConvFrontend  string
	Tokenizer     string
	Dir           string
	Engine        string
}

// ResolveModelFiles locates the ONNX files inside an extracted model
// directory by role words in the file names.
func ResolveModelFiles(dir string, family Family) (ModelFiles, error) {
	onnx, texts, err := scanModelDir(dir)
	if err != nil {
		return ModelFiles{}, err
	}

	tokens := ""
	for _, p := range texts {
		if strings.Contains(strings.ToLower(filepath.Base(p)), "tokens") {
			tokens = p
			break
		}
	}
	if tokens == "" && len(texts) > 0 {
		tokens = texts[0]
	}
	if tokens == "" && family == FamilyQwen3Asr {
		tokens = filepath.Join(dir, "tokenizer")
	}
	if tokens == "" {
		return ModelFiles{}, fmt.Errorf("Model folder %s has no tokens file", dir)
	}

	byRole := func(role string) string {
		for _, p := range onnx {
			if strings.Contains(strings.ToLower(filepath.Base(p)), role) {
				return p
			}
		}
		return ""
	}
	byStartsWith := func(prefix string) string {
		for _, p := range onnx {
			if strings.HasPrefix(strings.ToLower(filepath.Base(p)), prefix) {
				return p
			}
		}
		return ""
	}
	first := func(list []string) string {
		if len(list) > 0 {
			return list[0]
		}
		return ""
	}

	files := ModelFiles{Tokens: tokens}
	switch family {
	case FamilySenseVoice, FamilyParaformer:
		files.Single = byRole("model")
		if files.Single == "" {
			files.Single = first(onnx)
		}
		if files.Single == "" {
			return ModelFiles{}, fmt.Errorf("No ONNX model found in %s", dir)
		}
	case FamilyParakeet, FamilyParakeetV2:
		files.Encoder = byRole("encoder")
		files.Decoder = byRole("decoder")
		files.Joiner = byRole("joiner")
		if files.Encoder == "" || files.Decoder == "" {
			return ModelFiles{}, fmt.Errorf("Model folder %s lacks encoder/decoder ONNX files", dir)
		}
	case FamilyMoonshineTiny:
		files.Encoder = byStartsWith("encode")
		files.Decoder = byStartsWith("uncached")
		files.Preprocessor = byRole("preprocess")
		files.CachedDecoder = byStartsWith("cached")
		if files.Preprocessor == "" || files.Encoder == "" || files.Decoder == "" || files.CachedDecoder == "" {
			return ModelFiles{}, fmt.Errorf("Model folder %s lacks Moonshine ONNX files", dir)
		}
	case FamilyQwen3Asr:
		files.Encoder = byRole("encoder")
		files.Decoder = byRole("decoder")
		files.ConvFrontend = byRole("conv_frontend")
		if dirInfo, err := os.Stat(filepath.Join(dir, "tokenizer")); err == nil && dirInfo.IsDir() {
			files.Tokenizer = filepath.Join(dir, "tokenizer")
		}
		if files.ConvFrontend == "" || files.Encoder == "" || files.Decoder == "" || files.Tokenizer == "" {
			return ModelFiles{}, fmt.Errorf("Model folder %s lacks Qwen3-ASR ONNX files", dir)
		}
	default:
		// Whisper family, Cohere, Canary.
		files.Encoder = byRole("encoder")
		files.Decoder = byRole("decoder")
		if files.Encoder == "" || files.Decoder == "" {
			return ModelFiles{}, fmt.Errorf("Model folder %s lacks encoder/decoder ONNX files", dir)
		}
	}
	return files, nil
}

// ModelInstalled reports whether a model folder resolves cleanly.
func ModelInstalled(dir string, family Family) bool {
	_, err := ResolveModelFiles(dir, family)
	return err == nil
}

// recognitionThreads leaves one core for capture and UI.
func recognitionThreads(limit int) int {
	n := runtime.NumCPU() - 1
	if n < 1 {
		n = 1
	}
	if n > limit {
		n = limit
	}
	return n
}

// recognizerProviders prefers the platform GPU and falls back to CPU.
func recognizerProviders() []string {
	if runtime.GOOS == "darwin" {
		return []string{"coreml", "cpu"}
	}
	return []string{"cuda", "cpu"}
}

func buildRecognizerConfig(files ModelFiles, family Family, language string) sherpa_onnx.OfflineRecognizerConfig {
	config := sherpa_onnx.OfflineRecognizerConfig{}
	config.ModelConfig.Tokens = files.Tokens
	config.ModelConfig.NumThreads = recognitionThreads(8)

	// Market-detected engines override the family switch.
	if files.Engine != "" {
		applyEngineConfig(&config, files, language)
		return config
	}
	switch family {
	case FamilyParaformer:
		config.ModelConfig.Paraformer.Model = files.Single
	case FamilySenseVoice:
		config.ModelConfig.SenseVoice.Model = files.Single
		config.ModelConfig.SenseVoice.Language = SenseVoiceLanguage(language)
		config.ModelConfig.SenseVoice.UseInverseTextNormalization = 1
	case FamilyParakeet, FamilyParakeetV2:
		config.ModelConfig.Transducer.Encoder = files.Encoder
		config.ModelConfig.Transducer.Decoder = files.Decoder
		config.ModelConfig.Transducer.Joiner = files.Joiner
		config.ModelConfig.ModelType = "nemo_transducer"
	case FamilyCohereTranscribe, FamilyCohereNano:
		config.ModelConfig.CohereTranscribe.Encoder = files.Encoder
		config.ModelConfig.CohereTranscribe.Decoder = files.Decoder
		config.ModelConfig.CohereTranscribe.Language = CohereLanguage(language)
		config.ModelConfig.CohereTranscribe.UsePunct = 1
		config.ModelConfig.CohereTranscribe.UseInverseTextNormalization = 1
	case FamilyCanaryFlash:
		config.ModelConfig.Canary.Encoder = files.Encoder
		config.ModelConfig.Canary.Decoder = files.Decoder
		config.ModelConfig.Canary.SrcLang = CanaryLanguage(language)
		config.ModelConfig.Canary.TgtLang = "en"
		config.ModelConfig.Canary.UsePnc = 1
	case FamilyMoonshineTiny:
		config.ModelConfig.Moonshine.Preprocessor = files.Preprocessor
		config.ModelConfig.Moonshine.Encoder = files.Encoder
		config.ModelConfig.Moonshine.UncachedDecoder = files.Decoder
		config.ModelConfig.Moonshine.CachedDecoder = files.CachedDecoder
	case FamilyQwen3Asr:
		config.ModelConfig.Tokens = ""
		config.ModelConfig.Qwen3ASR.ConvFrontend = files.ConvFrontend
		config.ModelConfig.Qwen3ASR.Encoder = files.Encoder
		config.ModelConfig.Qwen3ASR.Decoder = files.Decoder
		config.ModelConfig.Qwen3ASR.Tokenizer = files.Tokenizer
	default:
		// Whisper family.
		config.ModelConfig.Whisper.Encoder = files.Encoder
		config.ModelConfig.Whisper.Decoder = files.Decoder
		config.ModelConfig.Whisper.Language = WhisperLanguage(language)
		config.ModelConfig.Whisper.Task = "transcribe"
		config.ModelConfig.Whisper.EnableTokenTimestamps = 1
	}
	return config
}

type recognizerHandle struct {
	recognizer *sherpa_onnx.OfflineRecognizer
}

func openRecognizer(files ModelFiles, family Family, language string) (*recognizerHandle, error) {
	var recognizer *sherpa_onnx.OfflineRecognizer
	for _, provider := range recognizerProviders() {
		config := buildRecognizerConfig(files, family, language)
		config.ModelConfig.Provider = provider
		recognizer = sherpa_onnx.NewOfflineRecognizer(&config)
		if recognizer != nil {
			break
		}
	}
	if recognizer == nil {
		return nil, fmt.Errorf("sherpa-onnx could not load the %s model", family.Label())
	}
	return &recognizerHandle{recognizer: recognizer}, nil
}

func (h *recognizerHandle) Close() {
	if h.recognizer != nil {
		sherpa_onnx.DeleteOfflineRecognizer(h.recognizer)
		h.recognizer = nil
	}
}

func isSidecarEngine(engine string) bool {
	switch engine {
	case "transformers", "mlx", "gguf", "nemo", "ctranslate2", "onnx_generic", "openvino":
		return true
	}
	return false
}

// TranscribeOptions carries optional prompt terms into engines that support
// them.
type TranscribeOptions struct {
	Vocabulary []string
}

// VocabularyTerms turns dictionary entries into model prompt terms.
func VocabularyTerms(jargon []string) []string {
	out := make([]string, 0, len(jargon))
	seen := map[string]bool{}
	for _, term := range jargon {
		right := strings.TrimSpace(JargonRight(term))
		if right == "" {
			continue
		}
		key := strings.ToLower(right)
		if seen[key] {
			continue
		}
		seen[key] = true
		out = append(out, right)
	}
	return out
}

// Transcribe decodes a mono 16 kHz WAV. Progress receives (done, total)
// chunk counts.
func Transcribe(wav string, files ModelFiles, family Family, language string, progress func(done, total uint32)) ([]RawSegment, error) {
	return TranscribeWithOptions(wav, files, family, language, TranscribeOptions{}, progress)
}

// TranscribeWithOptions decodes a mono 16 kHz WAV with optional prompt terms.
func TranscribeWithOptions(wav string, files ModelFiles, family Family, language string, options TranscribeOptions, progress func(done, total uint32)) ([]RawSegment, error) {
	switch files.Engine {
	case "transformers":
		return TranscribeTransformers(wav, files.Dir, language, progress)
	case "gguf":
		return TranscribeGGUFWithOptions(wav, files.Dir, language, options, progress)
	case "mlx":
		return TranscribeMLX(wav, files.Dir, language, progress)
	case "nemo":
		return TranscribeNeMo(wav, files.Dir, language, progress)
	case "ctranslate2":
		return TranscribeCT2(wav, files.Dir, language, progress)
	case "onnx_generic", "openvino":
		return TranscribeOptimum(wav, files.Dir, language, files.Engine, progress)
	}
	sampleRate, samples, err := readMonoAudio(wav)
	if err != nil {
		return nil, err
	}
	if len(samples) == 0 {
		return nil, fmt.Errorf("Recording is empty")
	}
	if sampleRate != TargetRate {
		samples = resampleAudio(samples, sampleRate, TargetRate)
	}
	handle, err := openRecognizer(files, family, language)
	if err != nil {
		return nil, err
	}
	defer handle.Close()

	chunkLen := TargetRate * chunkSeconds
	stride := chunkLen - TargetRate*overlapSeconds
	var starts []int
	for start := 0; start < len(samples); {
		starts = append(starts, start)
		if start+chunkLen >= len(samples) {
			break
		}
		start += stride
	}
	total := uint32(len(starts))
	if total < 1 {
		total = 1
	}
	segments := []RawSegment{}
	for index, start := range starts {
		end := start + chunkLen
		if end > len(samples) {
			end = len(samples)
		}
		chunk := samples[start:end]
		result := decodeWindow(handle, chunk)
		if result != nil {
			offsetMs := uint64(start * 1000 / TargetRate)
			chunkMs := uint64(len(chunk) * 1000 / TargetRate)
			tokens := tokensFromResult(result, offsetMs, chunkMs)
			segments = append(segments, GroupTokens(tokens, offsetMs+chunkMs)...)
		}
		if progress != nil {
			progress(uint32(index+1), total)
		}
	}
	return DedupeSeams(segments), nil
}

func decodeWindow(handle *recognizerHandle, samples []float32) *sherpa_onnx.OfflineRecognizerResult {
	if len(samples) == 0 {
		return nil
	}
	stream := sherpa_onnx.NewOfflineStream(handle.recognizer)
	defer sherpa_onnx.DeleteOfflineStream(stream)
	stream.AcceptWaveform(TargetRate, samples)
	handle.recognizer.Decode(stream)
	return stream.GetResult()
}

// LiveSession holds one long-lived recognizer for the live panel. Building
// it takes seconds, so the recording thread creates it once and reuses it
// for every window.
type LiveSession struct {
	handle *recognizerHandle
}

func OpenLiveSession(files ModelFiles, family Family, language string) (*LiveSession, error) {
	handle, err := openRecognizer(files, family, language)
	if err != nil {
		return nil, err
	}
	return &LiveSession{handle: handle}, nil
}

func (s *LiveSession) Close() {
	if s.handle != nil {
		s.handle.Close()
	}
}

// Decode runs one window of mono 16 kHz audio. It returns nil when the
// model heard nothing.
func (s *LiveSession) Decode(samples []float32) *string {
	if len(samples) == 0 {
		return nil
	}
	result := decodeWindow(s.handle, samples)
	if result == nil {
		return nil
	}
	text := strings.TrimSpace(result.Text)
	if text == "" {
		return nil
	}
	return &text
}

func tokensFromResult(result *sherpa_onnx.OfflineRecognizerResult, offsetMs, chunkMs uint64) []Token {
	if result.Timestamps != nil && len(result.Timestamps) == len(result.Tokens) {
		tokens := make([]Token, 0, len(result.Tokens))
		for i, text := range result.Tokens {
			startSec := float64(result.Timestamps[i])
			if startSec < 0 {
				startSec = 0
			}
			startMs := offsetMs + uint64(startSec*1000)
			tokens = append(tokens, Token{StartMs: startMs, EndMs: startMs + tokenDurationMs, Text: text})
		}
		return tokens
	}
	text := strings.TrimSpace(result.Text)
	if text == "" {
		return []Token{}
	}
	return []Token{{StartMs: offsetMs, EndMs: offsetMs + chunkMs, Text: text}}
}

// GroupTokens turns model tokens into readable transcript segments.
func GroupTokens(tokens []Token, totalMs uint64) []RawSegment {
	segments := []RawSegment{}
	var current strings.Builder
	var startMs, lastMs uint64
	flush := func(endMs uint64) {
		text := strings.TrimSpace(current.String())
		if text != "" {
			end := endMs
			if end < startMs {
				end = startMs
			}
			segments = append(segments, RawSegment{StartMs: startMs, EndMs: end, Text: text})
		}
		current.Reset()
	}
	for _, token := range tokens {
		if strings.TrimSpace(current.String()) == "" {
			startMs = token.StartMs
		} else if token.StartMs > lastMs && token.StartMs-lastMs > segmentGapMs {
			flush(lastMs)
			startMs = token.StartMs
		}
		current.WriteString(token.Text)
		lastMs = token.EndMs
		if token.EndMs < token.StartMs {
			lastMs = token.StartMs
		}
		endsSentence := false
		trimmed := strings.TrimRight(token.Text, " \t\r\n")
		if trimmed != "" {
			last := []rune(trimmed)
			switch last[len(last)-1] {
			case '.', '!', '?', ';', ':', '。', '！', '？', '；':
				endsSentence = true
			}
		}
		tooLong := lastMs >= startMs && lastMs-startMs >= segmentMaxMs
		if endsSentence || tooLong {
			flush(lastMs)
		}
	}
	end := lastMs
	if totalMs > end {
		end = totalMs
	}
	flush(end)
	return segments
}

// SplitLongSegments breaks window-sized segments into sentence pieces with
// times interpolated by character share. Engines without token timestamps
// return one segment per decode window; without this pass a 30-second
// chunk renders as one wall of text under one timestamp, and speaker
// labeling can only pick one voice for the whole chunk.
func SplitLongSegments(segments []RawSegment) []RawSegment {
	out := make([]RawSegment, 0, len(segments))
	for _, segment := range segments {
		out = append(out, splitLongSegment(segment)...)
	}
	return out
}

func splitLongSegment(segment RawSegment) []RawSegment {
	runes := []rune(segment.Text)
	if len(runes) == 0 {
		return nil
	}
	span := segment.EndMs - segment.StartMs
	if len(runes) <= segmentSplitMaxRunes && span <= segmentSplitMaxMs {
		return []RawSegment{segment}
	}
	var ranges [][2]int
	for _, piece := range sentenceRanges(runes) {
		ranges = append(ranges, hardSplitRange(runes, piece)...)
	}
	if len(ranges) <= 1 {
		return []RawSegment{segment}
	}
	out := make([]RawSegment, 0, len(ranges))
	for _, r := range ranges {
		text := strings.TrimSpace(string(runes[r[0]:r[1]]))
		if text == "" {
			continue
		}
		start := segment.StartMs + span*uint64(r[0])/uint64(len(runes))
		end := segment.StartMs + span*uint64(r[1])/uint64(len(runes))
		if end <= start {
			end = start + 1
		}
		out = append(out, RawSegment{StartMs: start, EndMs: end, Text: text})
	}
	if len(out) > 0 {
		out[len(out)-1].EndMs = segment.EndMs
	}
	return out
}

func sentenceRanges(runes []rune) [][2]int {
	var ranges [][2]int
	start := 0
	for i, r := range runes {
		switch r {
		case '.', '!', '?', ';', '。', '！', '？', '；':
			next := i + 1
			if next >= len(runes) || runes[next] == ' ' || runes[next] == '\n' || runes[next] == '\t' {
				ranges = append(ranges, [2]int{start, next})
				start = next
			}
		case '\n':
			if i > start {
				ranges = append(ranges, [2]int{start, i})
				start = i + 1
			}
		}
	}
	if start < len(runes) {
		ranges = append(ranges, [2]int{start, len(runes)})
	}
	return ranges
}

func hardSplitRange(runes []rune, piece [2]int) [][2]int {
	if piece[1]-piece[0] <= segmentSplitMaxRunes {
		return [][2]int{piece}
	}
	var ranges [][2]int
	start := piece[0]
	lastSpace := -1
	for i := start; i < piece[1]; i++ {
		if runes[i] == ' ' || runes[i] == '\t' {
			lastSpace = i
		}
		if i-start+1 > segmentSplitMaxRunes {
			cut := lastSpace
			if cut <= start {
				cut = start + segmentSplitMaxRunes
			}
			ranges = append(ranges, [2]int{start, cut})
			start = cut
			lastSpace = -1
		}
	}
	if start < piece[1] {
		ranges = append(ranges, [2]int{start, piece[1]})
	}
	return ranges
}

func normalizeWord(word string) string {
	var b strings.Builder
	for _, r := range word {
		if unicode.IsLetter(r) || unicode.IsDigit(r) {
			b.WriteRune(unicode.ToLower(r))
		}
	}
	return b.String()
}

func normalizedWords(text string) []string {
	out := []string{}
	for _, raw := range strings.Fields(text) {
		if word := normalizeWord(raw); word != "" {
			out = append(out, word)
		}
	}
	return out
}

// words at the start of next that repeat the end of previous.
func leadingOverlap(previous, next string) int {
	prev := normalizedWords(previous)
	nextWords := normalizedWords(next)
	limit := len(prev)
	if len(nextWords) < limit {
		limit = len(nextWords)
	}
	if limit > 12 {
		limit = 12
	}
	overlap := 0
	for count := 1; count <= limit; count++ {
		match := true
		for i := 0; i < count; i++ {
			if prev[len(prev)-count+i] != nextWords[i] {
				match = false
				break
			}
		}
		if match {
			overlap = count
		}
	}
	return overlap
}

// TrimLeadingOverlap drops the duplicated words and keeps the punctuation
// of the original text.
func TrimLeadingOverlap(previous, next string) string {
	overlap := leadingOverlap(previous, next)
	if overlap == 0 {
		return strings.TrimSpace(next)
	}
	var kept []string
	skipped := 0
	for _, raw := range strings.Fields(next) {
		if skipped < overlap && normalizeWord(raw) != "" {
			skipped++
			continue
		}
		kept = append(kept, raw)
	}
	return strings.Join(kept, " ")
}

// DedupeSeams removes the second copy of words the model heard twice at a
// chunk seam.
func DedupeSeams(segments []RawSegment) []RawSegment {
	out := []RawSegment{}
	for _, segment := range segments {
		if strings.TrimSpace(segment.Text) == "" {
			continue
		}
		if len(out) == 0 {
			out = append(out, segment)
			continue
		}
		last := out[len(out)-1]
		if segment.StartMs >= last.EndMs {
			out = append(out, segment)
			continue
		}
		trimmed := TrimLeadingOverlap(last.Text, segment.Text)
		if trimmed == "" {
			continue
		}
		start := last.EndMs
		end := segment.EndMs
		if end < start {
			end = start
		}
		out = append(out, RawSegment{StartMs: start, EndMs: end, Text: trimmed})
	}
	return out
}
