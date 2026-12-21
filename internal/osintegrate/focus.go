package osintegrate

// FocusContext describes the app and window in front when dictation starts.
// It stays local and is only sent to the configured AI provider when the
// user enables dictation cleanup.
type FocusContext struct {
	App      string `json:"app,omitempty"`
	BundleID string `json:"bundleId,omitempty"`
	Window   string `json:"window,omitempty"`
}

// Empty reports whether no app or window context is available.
func (c FocusContext) Empty() bool {
	return c.App == "" && c.Window == ""
}
