package app

// System-wide dictation activation: toggle, hold-to-talk, and double-tap.

import (
	"strings"
	"time"

	"com.oatara.app/internal/osintegrate"
)

const dictationDoubleTapWindow = 400 * time.Millisecond

// systemShortcutDown is a test seam for activation logic.
var systemShortcutDown = osintegrate.ShortcutDown

func (s *AppState) systemDictationActive() bool {
	s.dictationMu.Lock()
	defer s.dictationMu.Unlock()
	return s.dictation != nil && s.dictation.mode == "system"
}

func (s *AppState) isDoubleTap(now time.Time) bool {
	s.dictationTapMu.Lock()
	defer s.dictationTapMu.Unlock()
	if !s.dictationLastTap.IsZero() && now.Sub(s.dictationLastTap) <= dictationDoubleTapWindow {
		s.dictationLastTap = time.Time{}
		return true
	}
	s.dictationLastTap = now
	return false
}

func (s *AppState) startSystemDictation() {
	if _, err := s.StartDictationCmd("system"); err != nil {
		s.emit("dictation:event", DictationEvent{Mode: "system", State: "error", Error: err.Error()})
	}
}

func (s *AppState) stopSystemDictation() {
	if _, err := s.StopDictationCmd(); err != nil {
		s.emit("dictation:event", DictationEvent{Mode: "system", State: "error", Error: err.Error()})
	}
}

// HandleSystemDictationShortcut applies the configured activation mode.
func (s *AppState) HandleSystemDictationShortcut(shortcut string) {
	activation := strings.TrimSpace(s.currentSettings().DictationActivation)
	active := s.systemDictationActive()
	switch activation {
	case "hold":
		if active {
			if _, supported := systemShortcutDown(shortcut); supported {
				return
			}
			s.stopSystemDictation()
			return
		}
		s.startSystemDictation()
		if !s.systemDictationActive() {
			return
		}
		seq := s.dictationHoldSeq.Add(1)
		if _, supported := systemShortcutDown(shortcut); !supported {
			s.emit("dictation:event", DictationEvent{
				Mode: "system", State: "starting", Output: "paste",
				Warning: "Hold mode needs Input Monitoring. Press again to stop.",
			})
			return
		}
		go s.watchSystemHold(shortcut, seq)
	case "double_tap":
		if active {
			s.stopSystemDictation()
			return
		}
		if s.isDoubleTap(time.Now()) {
			s.startSystemDictation()
		}
	default:
		s.ToggleSystemDictation()
	}
}

func (s *AppState) watchSystemHold(shortcut string, seq uint64) {
	time.Sleep(40 * time.Millisecond)
	for s.dictationHoldSeq.Load() == seq && s.systemDictationActive() {
		down, supported := systemShortcutDown(shortcut)
		if !supported {
			return
		}
		if !down {
			s.stopSystemDictation()
			return
		}
		time.Sleep(35 * time.Millisecond)
	}
}
