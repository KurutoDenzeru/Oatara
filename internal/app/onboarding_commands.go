package app

// Onboarding window commands. The shell owns the windows in main; these
// commands only signal through the hooks it sets.

// CompleteOnboardingCmd marks onboarding done in the saved settings, then
// runs the shell hook (menu and tray). Persisting here keeps completion
// safe even when the caller's save raced or never landed.
func (s *AppState) CompleteOnboardingCmd() {
	s.settingsMu.Lock()
	s.settings.Onboarded = true
	current := s.settings
	s.settingsMu.Unlock()
	if err := saveSettingsFile(s.SettingsPath, current); err == nil {
		s.emit("settings:changed", masked(current))
	}
	if s.OnOnboarded != nil {
		s.OnOnboarded()
	}
}

// OpenOnboardingCmd shows the onboarding window again, for example from
// the re-run setup action in Settings.
func (s *AppState) OpenOnboardingCmd() {
	if s.OnOpenOnboarding != nil {
		s.OnOpenOnboarding()
	}
}
