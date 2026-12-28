package app

// Local-first dictation: one streaming session per activation. Audio is
// captured at 48 kHz, resampled to 16 kHz, segmented with a small energy VAD,
// and decoded by the same installed engine that runs meeting transcription.

import (
	"fmt"
	"math"
	"regexp"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unicode"

	"com.oatara.app/internal/audio"
	"com.oatara.app/internal/osintegrate"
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
	dictationStartupWarning  = 3 * time.Second
	dictationStartupTimeout  = 15 * time.Second
)

// DictationEvent is one state update for the active session.
type DictationEvent struct {
	SessionID     string   `json:"sessionId"`
	Mode          string   `json:"mode"`
	State         string   `json:"state"` // starting, listening, level, partial, final, error, stopped, cancelled
	Text          string   `json:"text,omitempty"`
	Error         string   `json:"error,omitempty"`
	Warning       string   `json:"warning,omitempty"`
	Output        string   `json:"output,omitempty"`
	Hints         []string `json:"hints,omitempty"`
	Recovered     bool     `json:"recovered,omitempty"`
	Level         float32  `json:"level,omitempty"`
	Inserted      bool     `json:"inserted,omitempty"`
	ClipboardOnly bool     `json:"clipboardOnly,omitempty"`
	Method        string   `json:"method,omitempty"`
}

// DictationResult is the outcome of stopping or cancelling a session.
type DictationResult struct {
	Text          string   `json:"text"`
	Mode          string   `json:"mode"`
	Inserted      bool     `json:"inserted"`
	Method        string   `json:"method,omitempty"`
	Output        string   `json:"output,omitempty"`
	Hints         []string `json:"hints,omitempty"`
	ClipboardOnly bool     `json:"clipboardOnly"`
	Error         string   `json:"error,omitempty"`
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
	startedAt := time.Now()

	focus := osintegrate.ActiveFocusContext()

	s.dictationMu.Lock()
	defer s.dictationMu.Unlock()
	if s.dictation != nil {
		return DictationStatus{}, fmt.Errorf("Dictation is already active")
	}
	settings = s.currentSettings()
	overlayShown := false
	if s.OnDictationActive != nil {
		s.OnDictationActive(true, mode)
		overlayShown = true
	}
	sessionStarted := false
	defer func() {
		if overlayShown && !sessionStarted && s.OnDictationActive != nil {
			s.OnDictationActive(false, mode)
		}
	}()
	startupDone := &atomic.Bool{}
	startupTimer := time.AfterFunc(dictationStartupWarning, func() {
		if !startupDone.Load() {
			s.emit("dictation:event", DictationEvent{
				State:   "starting",
				Mode:    mode,
				Warning: "Dictation is still starting.",
			})
		}
	})
	stopStartupTimer := func() {
		startupDone.Store(true)
		startupTimer.Stop()
	}
	defer stopStartupTimer()

	resolved, err := s.resolveDictationEngine(settings)
	if err != nil {
		s.recordDictationStartup(false, "model_unavailable", time.Since(startedAt))
		return DictationStatus{}, err
	}
	language := s.dictationLanguage(settings)
	output := settings.DictationOutput
	if output == "" {
		output = "paste"
	}
	s.emit("dictation:event", DictationEvent{State: "starting", Mode: mode, Output: output})
	decoder, err := openLiveDecoder(resolved, language, VocabularyTerms(settings.Jargon)...)
	if err != nil {
		s.emit("dictation:event", DictationEvent{State: "error", Mode: mode, Error: err.Error()})
		s.recordDictationStartup(false, "decoder_failed", time.Since(startedAt))
		return DictationStatus{}, err
	}
	if time.Since(startedAt) > dictationStartupTimeout {
		decoder.Close()
		msg := "Dictation startup timed out."
		s.emit("dictation:event", DictationEvent{State: "error", Mode: mode, Error: msg})
		s.recordDictationStartup(false, "timeout", time.Since(startedAt))
		return DictationStatus{}, fmt.Errorf("%s", msg)
	}
	stream, err := audio.OpenMicStream(settings.MicDevice)
	if err != nil {
		decoder.Close()
		msg := "Cannot open microphone: " + err.Error()
		s.emit("dictation:event", DictationEvent{State: "error", Mode: mode, Error: msg})
		s.recordDictationStartup(false, "microphone_failed", time.Since(startedAt))
		return DictationStatus{}, fmt.Errorf("%s", msg)
	}
	if time.Since(startedAt) > dictationStartupTimeout {
		stream.Close()
		decoder.Close()
		msg := "Dictation startup timed out."
		s.emit("dictation:event", DictationEvent{State: "error", Mode: mode, Error: msg})
		s.recordDictationStartup(false, "timeout", time.Since(startedAt))
		return DictationStatus{}, fmt.Errorf("%s", msg)
	}
	sessionID := newUUIDv4()
	createdAt := nowRFC3339()
	writer, err := s.startPendingDictationAudio(sessionID, mode, language, createdAt, focus)
	if err != nil {
		stream.Close()
		decoder.Close()
		msg := "Cannot save dictation audio: " + err.Error()
		s.emit("dictation:event", DictationEvent{State: "error", Mode: mode, Error: msg})
		s.recordDictationStartup(false, "storage_failed", time.Since(startedAt))
		return DictationStatus{}, fmt.Errorf("%s", msg)
	}
	session := newDictationSession(sessionID, mode, language, settings, decoder, stream, func(ev DictationEvent) {
		if ev.State == "listening" && strings.Contains(strings.ToLower(ev.Warning), "reconnected") {
			s.recordDictationReconnect()
		}
		s.emit("dictation:event", ev)
	})
	session.audio = writer
	session.createdAt = createdAt
	session.focus = focus
	if settings.DictationDuckAudio {
		s.recorderMu.Lock()
		meetingActive := s.recorder != nil
		s.recorderMu.Unlock()
		if !meetingActive {
			session.unduck = osintegrate.DuckOutput()
		}
	}
	s.dictation = session
	sessionStarted = true
	go session.run()
	stopStartupTimer()
	s.emit("dictation:event", DictationEvent{SessionID: session.id, Mode: mode, State: "listening", Output: output})
	s.recordDictationStartup(true, "ready", time.Since(startedAt))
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
	if s.systemDictationActive() {
		s.stopSystemDictation()
		return
	}
	s.startSystemDictation()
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
	session.restoreOutput()
	if s.OnDictationActive != nil {
		s.OnDictationActive(false, session.mode)
	}
	if err != nil {
		recovered := false
		if session.audioErr == nil && session.sampleCount > 0 {
			recovered = s.saveDictationRecovery(session, err.Error()) == nil
		}
		if !recovered {
			s.removeDictationPending(session.id)
		}
		s.emit("dictation:event", DictationEvent{
			SessionID: session.id,
			Mode:      session.mode,
			State:     "error",
			Error:     err.Error(),
			Recovered: recovered,
		})
		s.recordDictationSession(false)
		return DictationResult{}, err
	}
	hints := DictationCorrectionHints(text, session.settings)
	text = session.finalizeText(text)
	if text != "" {
		if refined, refineErr := refineDictationText(session.settings, text, session.focus); refineErr == nil && refined != "" {
			text = refined
		}
		text = ApplyDictationOutput(text, session.focus, session.settings)
	}
	if text != "" && session.settings.DictationHistory {
		keepAudio := session.settings.DictationKeepAudio && session.durationMs() >= dictationKeepThresholdMs(session.settings)
		_, _ = s.addDictationHistory(text, session.mode, session.durationMs(), keepAudio, session.id)
	} else {
		s.removeDictationPending(session.id)
	}
	result := DictationResult{Text: text, Mode: session.mode, Output: "paste", Hints: hints}
	if text != "" && session.settings.DictationOutput == "note" {
		if _, noteErr := s.saveDictationNote(text); noteErr == nil {
			result = DictationResult{
				Text: text, Mode: session.mode, Inserted: true,
				Method: "note", Output: "note", Hints: hints,
			}
		}
	}
	if result.Output != "note" && session.mode == "system" && text != "" {
		result = s.insertSystemText(text)
		result.Mode = session.mode
		result.Output = "paste"
		result.Hints = hints
	}
	s.recordDictationSession(true)
	s.emit("dictation:event", DictationEvent{
		SessionID: session.id, Mode: session.mode, State: "final",
		Text: text, Output: result.Output, Hints: hints,
	})
	s.emit("dictation:event", DictationEvent{
		SessionID:     session.id,
		Mode:          session.mode,
		State:         "stopped",
		Text:          text,
		Error:         result.Error,
		Inserted:      result.Inserted,
		ClipboardOnly: result.ClipboardOnly,
		Method:        result.Method,
		Output:        result.Output,
		Hints:         hints,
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
	session.restoreOutput()
	s.removeDictationPending(session.id)
	if s.OnDictationActive != nil {
		s.OnDictationActive(false, session.mode)
	}
	s.emit("dictation:event", DictationEvent{SessionID: session.id, Mode: session.mode, State: "cancelled"})
	return nil
}

// PasteLastDictation pastes the newest saved dictation transcript again.
func (s *AppState) PasteLastDictation() {
	items := s.ListDictationHistoryCmd()
	if len(items) == 0 {
		return
	}
	text := strings.TrimSpace(items[0].Text)
	if text == "" {
		return
	}
	result := s.insertSystemText(text)
	s.emit("dictation:event", DictationEvent{
		Mode: "system", State: "stopped", Text: text, Output: "paste",
		Error: result.Error, Inserted: result.Inserted,
		ClipboardOnly: result.ClipboardOnly, Method: result.Method,
	})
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
	createdAt string
	focus     osintegrate.FocusContext
	audio     *audio.WAVWriter
	unduck    func()
	output    string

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
	startedAt     time.Time
	sawChunk      bool
	warnedNoAudio bool
	audioErr      error
	sampleCount   int64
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
	lastDecodeErr error
	vad           *audio.SpeechDetector

	decodeMu    sync.Mutex
	partialCh   chan dictationPartialResult
	partialWG   sync.WaitGroup
	partialBusy bool
	generation  uint64
}

func newDictationSession(id, mode, language string, settings Settings, decoder liveDecoder, stream *audio.MicStream, emit func(DictationEvent)) *dictationSession {
	output := settings.DictationOutput
	if output == "" {
		output = "paste"
	}
	return &dictationSession{
		id: id, mode: mode, language: language, settings: settings,
		decoder: decoder, stream: stream, emitEvent: emit, output: output,
		stopCh: make(chan struct{}), workerDone: make(chan struct{}),
		partialCh: make(chan dictationPartialResult, 1),
		now:       time.Now, vad: audio.NewSpeechDetector(),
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
	if ev.Output == "" {
		ev.Output = s.output
	}
	s.emitEvent(ev)
}

func (s *dictationSession) result() (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.final, s.finalErr
}

func (s *dictationSession) durationMs() int64 {
	if s.sampleCount <= 0 {
		return 0
	}
	return s.sampleCount * 1000 / int64(dictationFrameRate)
}

func (s *dictationSession) partialText() string {
	if s.partial != "" {
		return s.partial
	}
	return s.committed
}

func (s *dictationSession) restoreOutput() {
	if s.unduck != nil {
		s.unduck()
		s.unduck = nil
	}
}

func (s *dictationSession) checkCaptureHealth() {
	if s.sawChunk || s.warnedNoAudio || s.startedAt.IsZero() {
		return
	}
	if s.now().Sub(s.startedAt) < dictationStartupWarning {
		return
	}
	s.warnedNoAudio = true
	s.emit(DictationEvent{State: "listening", Warning: "Microphone is still starting."})
}

func (s *dictationSession) run() {
	defer func() {
		if s.audio != nil {
			_ = s.audio.Close()
		}
		close(s.workerDone)
	}()
	s.startedAt = s.now()
	var chunks <-chan audio.Chunk
	var notices <-chan string
	if s.stream != nil {
		chunks = s.stream.Chunks()
		notices = s.stream.Notices()
	}
	ticker := time.NewTicker(60 * time.Millisecond)
	defer ticker.Stop()
	for {
		select {
		case chunk := <-chunks:
			s.handleChunk(chunk)
		case notice := <-notices:
			warning := notice
			if strings.Contains(strings.ToLower(notice), "reconnected") {
				warning = ""
			}
			s.emit(DictationEvent{State: "listening", Warning: warning})
		case result := <-s.partialCh:
			s.handlePartial(result)
		case <-ticker.C:
			s.pollDecode()
			s.checkCaptureHealth()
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
	if s.stream == nil {
		return
	}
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
	if !s.sawChunk {
		s.sawChunk = true
		if s.warnedNoAudio {
			s.warnedNoAudio = false
			s.emit(DictationEvent{State: "listening"})
		}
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
	s.sampleCount += int64(len(samples))
	if s.audio != nil && s.audioErr == nil {
		if err := s.audio.Write(samples); err != nil {
			s.audioErr = err
		}
	}
	s.frameBuf = append(s.frameBuf, samples...)
	for len(s.frameBuf) >= dictationFrameSamples {
		frame := s.frameBuf[:dictationFrameSamples]
		s.handleFrame(frame)
		copy(s.frameBuf, s.frameBuf[dictationFrameSamples:])
		s.frameBuf = s.frameBuf[:len(s.frameBuf)-dictationFrameSamples]
	}
}

func (s *dictationSession) handleFrame(frame []float32) {
	rms, threshold, voiced := s.vad.Analyze(frame)
	now := s.now()
	bits := math.Float32bits(rms)
	s.levelBits.Store(bits)
	if now.Sub(s.lastLevel) >= 120*time.Millisecond {
		s.lastLevel = now
		s.emit(DictationEvent{State: "level", Level: rms})
	}
	if voiced {
		s.sawVoice = true
	}

	if !s.speech {
		s.segment = append(s.segment, frame...)
		if voiced {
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
