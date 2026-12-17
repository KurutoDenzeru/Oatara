package app

// Local-first dictation: one streaming session per activation. Audio is
// captured at 48 kHz, resampled to 16 kHz, segmented with a small energy VAD,
// and decoded by the same installed engine that runs meeting transcription.

import (
	"encoding/json"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unicode"

	"com.oatara.app/internal/audio"
)

const (
	dictationFrameRate       = TargetRate
	dictationFrameSamples    = dictationFrameRate / 50 // 20 ms
	dictationPartialInterval = 400 * time.Millisecond
	dictationSilenceFrames   = 40 // 800 ms
	dictationMaxSegment      = 10 // seconds
	dictationOverlap         = 0.4
	dictationPreRoll         = 0.3
	dictationMaxSamples      = 60 * 60 * dictationFrameRate
)

// DictationEvent is one state update for the active session.
type DictationEvent struct {
	SessionID     string  `json:"sessionId"`
	Mode          string  `json:"mode"`
	State         string  `json:"state"` // starting, listening, partial, final, error, stopped, cancelled
	Text          string  `json:"text,omitempty"`
	Error         string  `json:"error,omitempty"`
	Level         float32 `json:"level,omitempty"`
	Inserted      bool    `json:"inserted,omitempty"`
	ClipboardOnly bool    `json:"clipboardOnly,omitempty"`
	Method        string  `json:"method,omitempty"`
}

// DictationResult is the outcome of stopping or cancelling a session.
type DictationResult struct {
	Text          string `json:"text"`
	Mode          string `json:"mode"`
	Inserted      bool   `json:"inserted"`
	Method        string `json:"method,omitempty"`
	ClipboardOnly bool   `json:"clipboardOnly"`
	Error         string `json:"error,omitempty"`
}

// DictationPermissions is the OS state dictation needs before it starts.
type DictationPermissions struct {
	Microphone             bool `json:"microphone"`
	MicrophoneDevice       bool `json:"microphoneDevice"`
	Accessibility          bool `json:"accessibility"`
	AccessibilitySupported bool `json:"accessibilitySupported"`
	SecureInput            bool `json:"secureInput"`
}

// DictationStatus is the current readiness and session state.
type DictationStatus struct {
	Active        bool                 `json:"active"`
	SessionID     string               `json:"sessionId,omitempty"`
	Mode          string               `json:"mode,omitempty"`
	Ready         bool                 `json:"ready"`
	ModelFamily   string               `json:"modelFamily,omitempty"`
	ModelLabel    string               `json:"modelLabel,omitempty"`
	ModelError    string               `json:"modelError,omitempty"`
	Shortcut      string               `json:"shortcut"`
	ShortcutError string               `json:"shortcutError,omitempty"`
	SystemEnabled bool                 `json:"systemEnabled"`
	Permissions   DictationPermissions `json:"permissions"`
}

type dictationPartialResult struct {
	generation uint64
	text       string
	err        error
}

func (s *AppState) dictationLanguage(settings Settings) string {
	lang := strings.TrimSpace(settings.DictationLanguage)
	if lang == "" || lang == "auto" {
		lang = settings.MeetingLanguage
	}
	if lang == "" {
		lang = "en"
	}
	return lang
}

func dictationFamily(settings Settings) *Family {
	if forced := familyFromSettings(settings.DictationFamily); forced != nil {
		return forced
	}
	return familyFromSettings(settings.ForceFamily)
}

func (s *AppState) resolveDictationEngine(settings Settings) (resolvedEngine, error) {
	return s.resolveEngine(s.dictationLanguage(settings), dictationFamily(settings))
}

// SetDictationShortcutError records the last global shortcut registration error.
func (s *AppState) SetDictationShortcutError(message string) {
	s.dictationCfgMu.Lock()
	defer s.dictationCfgMu.Unlock()
	s.dictationShortcut = message
}

func (s *AppState) dictationShortcutError() string {
	s.dictationCfgMu.Lock()
	defer s.dictationCfgMu.Unlock()
	return s.dictationShortcut
}

func (s *AppState) dictationPermissions() DictationPermissions {
	p := permissionStatus()
	return DictationPermissions{
		Microphone:             p.Microphone,
		MicrophoneDevice:       p.MicrophoneDevice,
		Accessibility:          accessibilityGranted(),
		AccessibilitySupported: accessibilitySupported(),
		SecureInput:            secureInputEnabled(),
	}
}

// DictationStatusCmd reports model, permission, shortcut, and session state.
func (s *AppState) DictationStatusCmd() DictationStatus {
	settings := s.currentSettings()
	status := DictationStatus{
		Shortcut:      settings.DictationShortcut,
		SystemEnabled: settings.DictationMode == "system",
		Permissions:   s.dictationPermissions(),
		ShortcutError: s.dictationShortcutError(),
	}
	s.dictationMu.Lock()
	if s.dictation != nil {
		status.Active = true
		status.SessionID = s.dictation.id
		status.Mode = s.dictation.mode
	}
	s.dictationMu.Unlock()
	if resolved, err := s.resolveDictationEngine(settings); err == nil {
		status.Ready = true
		status.ModelFamily = resolved.family.ID()
		status.ModelLabel = resolved.family.Label()
	} else {
		status.ModelError = err.Error()
	}
	return status
}

// RequestAccessibilityAccessCmd prompts for accessibility access on macOS.
func (s *AppState) RequestAccessibilityAccessCmd() bool {
	granted := requestAccessibility()
	if !granted {
		openAccessibilitySettings()
	}
	return granted
}

// OpenAccessibilitySettingsCmd opens the OS accessibility privacy pane.
func (s *AppState) OpenAccessibilitySettingsCmd() {
	openAccessibilitySettings()
}

// StartDictationCmd opens the microphone and starts one local session.
func (s *AppState) StartDictationCmd(mode string) (DictationStatus, error) {
	if mode == "" {
		mode = "in_app"
	}
	if mode != "in_app" && mode != "system" {
		return DictationStatus{}, fmt.Errorf("Unknown dictation mode")
	}
	settings := s.currentSettings()
	if mode == "system" && settings.DictationMode != "system" {
		return DictationStatus{}, fmt.Errorf("System-wide dictation is off in Settings.")
	}
	if mode == "in_app" && settings.DictationMode == "off" {
		return DictationStatus{}, fmt.Errorf("Dictation is off in Settings.")
	}
	if ps := permissionStatus(); !ps.Microphone && !requestMicrophone() {
		return DictationStatus{}, fmt.Errorf("Microphone access is denied. Enable it in Settings.")
	}

	s.dictationMu.Lock()
	defer s.dictationMu.Unlock()
	if s.dictation != nil {
		return DictationStatus{}, fmt.Errorf("Dictation is already active")
	}
	settings = s.currentSettings()
	resolved, err := s.resolveDictationEngine(settings)
	if err != nil {
		return DictationStatus{}, err
	}
	language := s.dictationLanguage(settings)
	s.emit("dictation:event", DictationEvent{State: "starting", Mode: mode})
	decoder, err := openLiveDecoder(resolved, language)
	if err != nil {
		s.emit("dictation:event", DictationEvent{State: "error", Mode: mode, Error: err.Error()})
		return DictationStatus{}, err
	}
	stream, err := audio.OpenMicStream(settings.MicDevice)
	if err != nil {
		decoder.Close()
		msg := "Cannot open microphone: " + err.Error()
		s.emit("dictation:event", DictationEvent{State: "error", Mode: mode, Error: msg})
		return DictationStatus{}, fmt.Errorf("%s", msg)
	}
	session := newDictationSession(newUUIDv4(), mode, language, settings, decoder, stream, func(ev DictationEvent) {
		s.emit("dictation:event", ev)
	})
	s.dictation = session
	if s.OnDictationActive != nil {
		s.OnDictationActive(true, mode)
	}
	go session.run()
	s.emit("dictation:event", DictationEvent{SessionID: session.id, Mode: mode, State: "listening"})
	return s.dictationStatusWith(settings, session), nil
}

func (s *AppState) dictationStatusWith(settings Settings, session *dictationSession) DictationStatus {
	status := DictationStatus{
		Active:        session != nil,
		Shortcut:      settings.DictationShortcut,
		SystemEnabled: settings.DictationMode == "system",
		Permissions:   s.dictationPermissions(),
		ShortcutError: s.dictationShortcutError(),
	}
	if session != nil {
		status.SessionID = session.id
		status.Mode = session.mode
	}
	if resolved, err := s.resolveDictationEngine(settings); err == nil {
		status.Ready = true
		status.ModelFamily = resolved.family.ID()
		status.ModelLabel = resolved.family.Label()
	} else {
		status.ModelError = err.Error()
	}
	return status
}

// ToggleSystemDictation starts or stops system-wide dictation from the shortcut.
func (s *AppState) ToggleSystemDictation() {
	s.dictationMu.Lock()
	active := s.dictation != nil && s.dictation.mode == "system"
	s.dictationMu.Unlock()
	if active {
		if _, err := s.StopDictationCmd(); err != nil {
			s.emit("dictation:event", DictationEvent{Mode: "system", State: "error", Error: err.Error()})
		}
		return
	}
	if _, err := s.StartDictationCmd("system"); err != nil {
		s.emit("dictation:event", DictationEvent{Mode: "system", State: "error", Error: err.Error()})
	}
}

// StopDictationCmd ends capture, decodes the tail, and inserts system text.
func (s *AppState) StopDictationCmd() (DictationResult, error) {
	s.dictationMu.Lock()
	session := s.dictation
	s.dictation = nil
	s.dictationMu.Unlock()
	if session == nil {
		return DictationResult{}, fmt.Errorf("No dictation active")
	}
	session.requestStop(false)
	session.wait()
	session.stream.Close()
	text, err := session.result()
	session.decoder.Close()
	if s.OnDictationActive != nil {
		s.OnDictationActive(false, session.mode)
	}
	if err != nil {
		s.emit("dictation:event", DictationEvent{SessionID: session.id, Mode: session.mode, State: "error", Error: err.Error()})
		return DictationResult{}, err
	}
	text = session.finalizeText(text)
	tone := strings.TrimSpace(session.settings.DictationTone)
	if text != "" && tone != "" && !strings.EqualFold(tone, "default") {
		// AI tone matching is optional; a provider failure keeps the raw text.
		if refined, toneErr := s.TransformTextCmd(text, "tone", tone); toneErr == nil && refined != "" {
			text = refined
		}
	}
	s.emit("dictation:event", DictationEvent{SessionID: session.id, Mode: session.mode, State: "final", Text: text})
	if text != "" && session.settings.DictationHistory {
		s.addDictationHistory(text, session.mode)
	}
	result := DictationResult{Text: text, Mode: session.mode}
	if session.mode == "system" && text != "" {
		result = s.insertSystemText(text)
		result.Mode = session.mode
	}
	s.emit("dictation:event", DictationEvent{
		SessionID:     session.id,
		Mode:          session.mode,
		State:         "stopped",
		Text:          text,
		Error:         result.Error,
		Inserted:      result.Inserted,
		ClipboardOnly: result.ClipboardOnly,
		Method:        result.Method,
	})
	return result, nil
}

// CancelDictationCmd ends the session and discards the transcript.
func (s *AppState) CancelDictationCmd() error {
	s.dictationMu.Lock()
	session := s.dictation
	s.dictation = nil
	s.dictationMu.Unlock()
	if session == nil {
		return nil
	}
	session.requestStop(true)
	session.wait()
	session.stream.Close()
	session.decoder.Close()
	if s.OnDictationActive != nil {
		s.OnDictationActive(false, session.mode)
	}
	s.emit("dictation:event", DictationEvent{SessionID: session.id, Mode: session.mode, State: "cancelled"})
	return nil
}

func (s *AppState) insertSystemText(text string) DictationResult {
	result := DictationResult{Text: text, ClipboardOnly: true, Method: "clipboard"}
	if s.ClipboardSet == nil {
		result.Error = "The clipboard is unavailable. Text was not inserted."
		return result
	}
	var previous string
	var hadPrevious bool
	if s.ClipboardGet != nil {
		previous, hadPrevious = s.ClipboardGet()
	}
	if !s.ClipboardSet(text) {
		result.Error = "The clipboard is unavailable. Text was not inserted."
		return result
	}
	if secureInputEnabled() {
		result.Error = "Secure input is active. Text stays on the clipboard."
		return result
	}
	if err := pasteFocusedApp(); err != nil {
		result.Error = err.Error()
		return result
	}
	result.Inserted = true
	result.ClipboardOnly = false
	result.Method = "paste"
	if hadPrevious {
		go func() {
			time.Sleep(250 * time.Millisecond)
			_ = s.ClipboardSet(previous)
		}()
	}
	return result
}

type dictationSession struct {
	id        string
	mode      string
	language  string
	settings  Settings
	decoder   liveDecoder
	stream    *audio.MicStream
	emitEvent func(DictationEvent)

	stopCh     chan struct{}
	stopOnce   sync.Once
	workerDone chan struct{}
	cancelFlag atomic.Bool
	levelBits  atomic.Uint32

	mu       sync.Mutex
	final    string
	finalErr error

	// Worker-owned state.
	now           func() time.Time
	resampler     *audio.StreamResampler
	resamplerRate uint32
	pcmBuf        []float32
	frameBuf      []float32
	segment       []float32
	committed     string
	previous      string
	partial       string
	speech        bool
	sawVoice      bool
	voicedFrames  int
	silenceFrames int
	lastDecode    time.Time
	lastLevel     time.Time
	noiseFloor    float32
	lastDecodeErr error

	decodeMu    sync.Mutex
	partialCh   chan dictationPartialResult
	partialWG   sync.WaitGroup
	partialBusy bool
	generation  uint64
}

func newDictationSession(id, mode, language string, settings Settings, decoder liveDecoder, stream *audio.MicStream, emit func(DictationEvent)) *dictationSession {
	return &dictationSession{
		id: id, mode: mode, language: language, settings: settings,
		decoder: decoder, stream: stream, emitEvent: emit,
		stopCh: make(chan struct{}), workerDone: make(chan struct{}),
		partialCh: make(chan dictationPartialResult, 1),
		now:       time.Now, noiseFloor: 0.002,
	}
}

func (s *dictationSession) requestStop(cancel bool) {
	if cancel {
		s.cancelFlag.Store(true)
	}
	s.stopOnce.Do(func() { close(s.stopCh) })
}

func (s *dictationSession) wait() { <-s.workerDone }

func (s *dictationSession) emit(ev DictationEvent) {
	if s.emitEvent == nil {
		return
	}
	ev.SessionID = s.id
	ev.Mode = s.mode
	s.emitEvent(ev)
}

func (s *dictationSession) result() (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.final, s.finalErr
}

func (s *dictationSession) run() {
	defer close(s.workerDone)
	ticker := time.NewTicker(60 * time.Millisecond)
	defer ticker.Stop()
	for {
		select {
		case chunk := <-s.stream.Chunks():
			s.handleChunk(chunk)
		case result := <-s.partialCh:
			s.handlePartial(result)
		case <-ticker.C:
			s.pollDecode()
		case <-s.stopCh:
			s.drainChunks()
			if s.resampler != nil {
				s.push16k(s.resampler.Flush())
			}
			if len(s.frameBuf) > 0 {
				s.segment = append(s.segment, s.frameBuf...)
				s.frameBuf = nil
			}
			s.generation++
			s.partialWG.Wait()
			if s.cancelFlag.Load() {
				s.mu.Lock()
				s.final = ""
				s.mu.Unlock()
				return
			}
			final, err := s.finish()
			s.mu.Lock()
			s.final = final
			s.finalErr = err
			s.mu.Unlock()
			return
		}
	}
}

func (s *dictationSession) drainChunks() {
	for {
		select {
		case chunk := <-s.stream.Chunks():
			s.handleChunk(chunk)
		default:
			return
		}
	}
}

func (s *dictationSession) handleChunk(chunk audio.Chunk) {
	if len(chunk.Samples) == 0 {
		return
	}
	samples := chunk.Samples
	if s.resampler == nil {
		rate := chunk.SampleRate
		if rate == 0 {
			rate = 48000
		}
		s.resamplerRate = rate
		if rate == dictationFrameRate {
			s.resampler = nil
		} else {
			s.resampler = audio.NewStreamResampler(rate, dictationFrameRate)
		}
	}
	if s.resampler != nil {
		samples = s.resampler.Process(samples)
	}
	s.push16k(samples)
}

func (s *dictationSession) push16k(samples []float32) {
	if len(samples) == 0 {
		return
	}
	s.frameBuf = append(s.frameBuf, samples...)
	for len(s.frameBuf) >= dictationFrameSamples {
		frame := s.frameBuf[:dictationFrameSamples]
		rms := audio.RMSLevel(frame)
		s.handleFrame(frame, rms)
		copy(s.frameBuf, s.frameBuf[dictationFrameSamples:])
		s.frameBuf = s.frameBuf[:len(s.frameBuf)-dictationFrameSamples]
	}
}

func (s *dictationSession) handleFrame(frame []float32, rms float32) {
	now := s.now()
	bits := math.Float32bits(rms)
	s.levelBits.Store(bits)
	if now.Sub(s.lastLevel) >= 120*time.Millisecond {
		s.lastLevel = now
		s.emit(DictationEvent{State: "level", Level: rms})
	}

	threshold := s.noiseFloor * 4
	if threshold < 0.008 {
		threshold = 0.008
	}
	if threshold > 0.04 {
		threshold = 0.04
	}
	if rms >= threshold {
		s.sawVoice = true
	}

	if !s.speech {
		if rms < 0.05 {
			s.noiseFloor = s.noiseFloor*0.98 + rms*0.02
			if s.noiseFloor < 0.0005 {
				s.noiseFloor = 0.0005
			}
		}
		s.segment = append(s.segment, frame...)
		if rms >= threshold {
			s.voicedFrames++
		} else {
			s.voicedFrames = 0
		}
		if s.voicedFrames >= 3 {
			s.speech = true
			s.silenceFrames = 0
			s.lastDecode = now
			s.generation++
		} else if len(s.segment) > dictationFrameRate {
			keep := int(dictationPreRoll * dictationFrameRate)
			if keep < len(s.segment) {
				s.segment = append([]float32(nil), s.segment[len(s.segment)-keep:]...)
			}
		}
		return
	}

	s.segment = append(s.segment, frame...)
	if rms >= threshold*0.6 {
		s.silenceFrames = 0
	} else {
		s.silenceFrames++
	}
	if len(s.segment) >= dictationMaxSegment*dictationFrameRate {
		s.commitSegment(now)
		return
	}
	if s.silenceFrames >= dictationSilenceFrames {
		s.commitSegment(now)
		s.speech = false
		s.voicedFrames = 0
		s.silenceFrames = 0
	}
}

func (s *dictationSession) pollDecode() {
	if !s.speech || s.partialBusy || len(s.segment) < dictationFrameRate/2 {
		return
	}
	now := s.now()
	if now.Sub(s.lastDecode) < dictationPartialInterval {
		return
	}
	s.lastDecode = now
	samples := make([]float32, len(s.segment))
	copy(samples, s.segment)
	previous := s.previous
	generation := s.generation
	s.partialBusy = true
	s.partialWG.Add(1)
	go func() {
		defer s.partialWG.Done()
		text, err := s.decodeSamples(samples)
		if err == nil {
			text = strings.TrimSpace(text)
			if text != "" && previous != "" {
				text = audio.TrimLeadingOverlap(previous, text)
			}
			text = strings.TrimSpace(text)
		}
		s.partialCh <- dictationPartialResult{
			generation: generation,
			text:       text,
			err:        err,
		}
	}()
}

func (s *dictationSession) handlePartial(result dictationPartialResult) {
	s.partialBusy = false
	if result.generation != s.generation || !s.speech {
		return
	}
	if result.err != nil {
		s.lastDecodeErr = result.err
		return
	}
	candidate := joinDictationText(s.committed, result.text)
	if candidate != s.partial && candidate != "" {
		s.partial = candidate
		s.emit(DictationEvent{State: "partial", Text: candidate})
	}
}

func (s *dictationSession) decodeSamples(samples []float32) (string, error) {
	s.decodeMu.Lock()
	defer s.decodeMu.Unlock()
	return s.decoder.Decode(samples)
}

func (s *dictationSession) decodeSegment() (string, error) {
	if len(s.segment) < dictationFrameRate/5 {
		return "", nil
	}
	if len(s.segment) > dictationMaxSamples {
		s.segment = s.segment[len(s.segment)-dictationMaxSamples:]
	}
	samples := make([]float32, len(s.segment))
	copy(samples, s.segment)
	text, err := s.decodeSamples(samples)
	if err != nil {
		return "", err
	}
	text = strings.TrimSpace(text)
	if text == "" {
		return "", nil
	}
	if s.previous != "" {
		text = audio.TrimLeadingOverlap(s.previous, text)
	}
	return strings.TrimSpace(text), nil
}

func (s *dictationSession) commitSegment(now time.Time) {
	s.generation++
	text, err := s.decodeSegment()
	if err != nil {
		s.lastDecodeErr = err
	} else if text != "" {
		s.committed = joinDictationText(s.committed, text)
		s.previous = text
		s.partial = s.committed
		s.emit(DictationEvent{State: "partial", Text: s.partial})
	}
	keep := int(dictationOverlap * dictationFrameRate)
	if len(s.segment) > keep {
		s.segment = append([]float32(nil), s.segment[len(s.segment)-keep:]...)
	} else {
		s.segment = nil
	}
	s.lastDecode = now
}

func (s *dictationSession) finish() (string, error) {
	s.generation++
	if !s.sawVoice && s.committed == "" {
		return "", nil
	}
	if len(s.segment) >= dictationFrameRate/4 || s.speech {
		text, err := s.decodeSegment()
		if err != nil {
			if s.lastDecodeErr != nil {
				return "", s.lastDecodeErr
			}
			return "", err
		}
		if text != "" {
			s.committed = joinDictationText(s.committed, text)
		}
	}
	if s.committed == "" && s.lastDecodeErr != nil {
		return "", s.lastDecodeErr
	}
	return s.committed, nil
}

// finalizeText applies cleanup, personal dictionary, and voice snippets.
func (s *dictationSession) finalizeText(text string) string {
	return FinalizeDictationText(text, s.settings)
}

func joinDictationText(first, next string) string {
	first = strings.TrimSpace(first)
	next = strings.TrimSpace(next)
	if first == "" {
		return next
	}
	if next == "" {
		return first
	}
	if strings.HasSuffix(first, "-") {
		return strings.TrimSuffix(first, "-") + next
	}
	return first + " " + next
}

// FinalizeDictationText applies user cleanup, dictionary spelling, and snippets.
func FinalizeDictationText(text string, settings Settings) string {
	text = strings.TrimSpace(text)
	if text == "" {
		return ""
	}
	if settings.TranscriptQA {
		text = cleanupDictation(text)
	}
	for _, term := range settings.Jargon {
		wrong, right := splitJargonTerm(term)
		if wrong != "" && right != "" {
			text = replaceFold(text, wrong, right)
		}
	}
	snippets := append([]DictationSnippet(nil), settings.DictationSnippets...)
	sort.SliceStable(snippets, func(i, j int) bool {
		return len(snippets[i].Trigger) > len(snippets[j].Trigger)
	})
	for _, snippet := range snippets {
		trigger := strings.TrimSpace(snippet.Trigger)
		if trigger == "" || snippet.Expansion == "" {
			continue
		}
		text = replaceFold(text, trigger, snippet.Expansion)
	}
	return strings.TrimSpace(text)
}

func cleanupDictation(text string) string {
	text = strings.Join(strings.Fields(text), " ")
	text = strings.ReplaceAll(text, " ,", ",")
	text = strings.ReplaceAll(text, " .", ".")
	text = strings.ReplaceAll(text, " ?", "?")
	text = strings.ReplaceAll(text, " !", "!")
	text = strings.ReplaceAll(text, " ;", ";")
	text = strings.ReplaceAll(text, " :", ":")
	fillers := map[string]bool{"um": true, "uh": true, "erm": true, "ah": true}
	var out []string
	for _, word := range strings.Fields(text) {
		trimmed := strings.Trim(word, ".,!?;:")
		if fillers[strings.ToLower(trimmed)] {
			continue
		}
		out = append(out, word)
	}
	text = strings.Join(out, " ")
	runes := []rune(text)
	capitalize := true
	for i := range runes {
		if capitalize && unicode.IsLetter(runes[i]) {
			runes[i] = unicode.ToUpper(runes[i])
			capitalize = false
		}
		if strings.ContainsRune(".?!", runes[i]) {
			capitalize = true
		}
	}
	return strings.TrimSpace(string(runes))
}

// replaceFold replaces every case-insensitive occurrence of old with new.
func replaceFold(text, old, new string) string {
	if old == "" {
		return text
	}
	re, err := regexp.Compile("(?i)" + regexp.QuoteMeta(old))
	if err != nil {
		return text
	}
	return re.ReplaceAllStringFunc(text, func(string) string { return new })
}

// DictationHistoryItem is one retained transcript.
type DictationHistoryItem struct {
	ID        string `json:"id"`
	Text      string `json:"text"`
	Mode      string `json:"mode"`
	CreatedAt string `json:"createdAt"`
}

func (s *AppState) dictationHistoryPath() string {
	return filepath.Join(s.DataDir, "dictation-history.json")
}

func (s *AppState) pruneDictationHistory(items []DictationHistoryItem, settings Settings) []DictationHistoryItem {
	days := settings.DictationHistoryDays
	if days <= 0 {
		days = 30
	}
	cutoff := time.Now().Add(-time.Duration(days) * 24 * time.Hour)
	out := items[:0]
	for _, item := range items {
		at, err := time.Parse(time.RFC3339, item.CreatedAt)
		if err == nil && at.Before(cutoff) {
			continue
		}
		out = append(out, item)
	}
	if len(out) > 500 {
		out = out[len(out)-500:]
	}
	return out
}

func (s *AppState) loadDictationHistory(settings Settings) []DictationHistoryItem {
	data, err := os.ReadFile(s.dictationHistoryPath())
	if err != nil {
		return []DictationHistoryItem{}
	}
	var items []DictationHistoryItem
	if err := json.Unmarshal(data, &items); err != nil {
		return []DictationHistoryItem{}
	}
	return s.pruneDictationHistory(items, settings)
}

func (s *AppState) saveDictationHistory(items []DictationHistoryItem) error {
	if err := os.MkdirAll(s.DataDir, 0o700); err != nil {
		return err
	}
	data, err := json.MarshalIndent(items, "", "  ")
	if err != nil {
		return err
	}
	path := s.dictationHistoryPath()
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, data, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}

func (s *AppState) addDictationHistory(text, mode string) {
	if strings.TrimSpace(text) == "" {
		return
	}
	s.historyMu.Lock()
	defer s.historyMu.Unlock()
	settings := s.currentSettings()
	items := s.loadDictationHistory(settings)
	items = append(items, DictationHistoryItem{
		ID: newUUIDv4(), Text: text, Mode: mode, CreatedAt: nowRFC3339(),
	})
	items = s.pruneDictationHistory(items, settings)
	_ = s.saveDictationHistory(items)
}

// ListDictationHistoryCmd returns retained transcripts, newest first.
func (s *AppState) ListDictationHistoryCmd() []DictationHistoryItem {
	s.historyMu.Lock()
	defer s.historyMu.Unlock()
	settings := s.currentSettings()
	items := s.loadDictationHistory(settings)
	for i, j := 0, len(items)-1; i < j; i, j = i+1, j-1 {
		items[i], items[j] = items[j], items[i]
	}
	return items
}

// DeleteDictationHistoryCmd removes one retained transcript.
func (s *AppState) DeleteDictationHistoryCmd(id string) error {
	s.historyMu.Lock()
	defer s.historyMu.Unlock()
	settings := s.currentSettings()
	items := s.loadDictationHistory(settings)
	out := items[:0]
	for _, item := range items {
		if item.ID != id {
			out = append(out, item)
		}
	}
	return s.saveDictationHistory(out)
}

// ClearDictationHistoryCmd removes every retained transcript.
func (s *AppState) ClearDictationHistoryCmd() error {
	s.historyMu.Lock()
	defer s.historyMu.Unlock()
	return s.saveDictationHistory([]DictationHistoryItem{})
}

// RecoverDictation removes stale temporary clips and expired history on start.
func (s *AppState) RecoverDictation() {
	_ = os.RemoveAll(filepath.Join(s.DataDir, "dictation"))
	s.historyMu.Lock()
	defer s.historyMu.Unlock()
	settings := s.currentSettings()
	items := s.loadDictationHistory(settings)
	_ = s.saveDictationHistory(items)
}
