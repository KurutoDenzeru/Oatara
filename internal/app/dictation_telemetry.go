package app

// On-device dictation diagnostics. Only fixed status labels, counters, and
// timings are stored; never audio, text, or device identifiers.

import (
	"encoding/json"
	"os"
	"path/filepath"
	"time"
)

// DictationTelemetry summarizes dictation startup and session outcomes.
type DictationTelemetry struct {
	Starts          int    `json:"starts"`
	Ready           int    `json:"ready"`
	StartupFailures int    `json:"startupFailures"`
	Sessions        int    `json:"sessions"`
	Successes       int    `json:"successes"`
	Failures        int    `json:"failures"`
	Reconnects      int    `json:"reconnects"`
	LastStartupMs   int64  `json:"lastStartupMs"`
	LastOutcome     string `json:"lastOutcome"`
}

func (s *AppState) dictationTelemetryPath() string {
	return filepath.Join(s.DataDir, "dictation-telemetry.json")
}

func (s *AppState) loadDictationTelemetry() DictationTelemetry {
	var out DictationTelemetry
	data, err := os.ReadFile(s.dictationTelemetryPath())
	if err != nil {
		return out
	}
	if err := json.Unmarshal(data, &out); err != nil {
		return DictationTelemetry{}
	}
	return out
}

func (s *AppState) updateDictationTelemetry(change func(*DictationTelemetry)) {
	s.dictationTelemetryMu.Lock()
	defer s.dictationTelemetryMu.Unlock()
	value := s.loadDictationTelemetry()
	change(&value)
	if err := os.MkdirAll(s.DataDir, 0o700); err != nil {
		return
	}
	data, err := json.MarshalIndent(value, "", "  ")
	if err != nil {
		return
	}
	path := s.dictationTelemetryPath()
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, data, 0o600); err != nil {
		return
	}
	_ = os.Rename(tmp, path)
}

func (s *AppState) recordDictationStartup(ok bool, outcome string, elapsed time.Duration) {
	s.updateDictationTelemetry(func(t *DictationTelemetry) {
		t.Starts++
		if ok {
			t.Ready++
		} else {
			t.StartupFailures++
		}
		t.LastStartupMs = elapsed.Milliseconds()
		t.LastOutcome = outcome
	})
}

func (s *AppState) recordDictationSession(ok bool) {
	s.updateDictationTelemetry(func(t *DictationTelemetry) {
		t.Sessions++
		if ok {
			t.Successes++
		} else {
			t.Failures++
		}
	})
}

func (s *AppState) recordDictationReconnect() {
	s.updateDictationTelemetry(func(t *DictationTelemetry) {
		t.Reconnects++
	})
}

// DictationTelemetryCmd returns local diagnostics for the settings screen.
func (s *AppState) DictationTelemetryCmd() DictationTelemetry {
	s.dictationTelemetryMu.Lock()
	defer s.dictationTelemetryMu.Unlock()
	return s.loadDictationTelemetry()
}
