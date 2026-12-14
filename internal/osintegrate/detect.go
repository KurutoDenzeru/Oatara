package osintegrate

// Meeting detection from the window list.
// Owner names identify native apps; window titles identify browser tabs.

import "strings"

// DetectedMeeting is one live-looking meeting window.
type DetectedMeeting struct {
	App    string `json:"app"`
	Window string `json:"window"`
}

// ClassifyMeeting matches a window against the supported meeting apps.
func ClassifyMeeting(owner, title string) string {
	ownerLower := strings.ToLower(strings.TrimSpace(owner))
	titleLower := strings.ToLower(strings.TrimSpace(title))
	titleLower = strings.NewReplacer("–", "-", "—", "-").Replace(titleLower)

	if strings.Contains(ownerLower, "zoom") {
		looksLikeMeeting := strings.Contains(titleLower, "zoom meeting") ||
			strings.Contains(titleLower, "zoom webinar") ||
			strings.Contains(titleLower, "meeting room") ||
			strings.Contains(titleLower, "waiting room") ||
			strings.Contains(titleLower, "screen sharing")
		if looksLikeMeeting {
			return "Zoom"
		}
		return ""
	}

	if strings.Contains(ownerLower, "microsoft teams") || strings.Contains(ownerLower, "msteams") {
		if teamsLooksLikeMeeting(titleLower) {
			return "Microsoft Teams"
		}
		return ""
	}

	// Browser-neutral: any engine can host Meet, so the tab title carries
	// the signal and owner names never gate detection. Oatara itself is
	// excluded: a meeting titled "Google Meet" here must not self-detect.
	if strings.Contains(ownerLower, "oatara") {
		return ""
	}
	// Teams on the web: meeting-shaped titles only. A plain
	// "Microsoft Teams" tab (idle or post-call) never counts, so
	// auto-stop can see the meeting actually end.
	if strings.Contains(titleLower, "microsoft teams") &&
		teamsLooksLikeMeeting(titleLower) {
		return "Microsoft Teams"
	}
	meetTab := strings.Contains(titleLower, "meet.google.com") ||
		strings.HasPrefix(titleLower, "meet - ") ||
		strings.Contains(titleLower, " - meet")
	if meetTab {
		return "Google Meet"
	}
	return ""
}

// teamsLooksLikeMeeting applies the native Teams window-title rule.
func teamsLooksLikeMeeting(titleLower string) bool {
	section := titleLower
	if idx := strings.Index(titleLower, "|"); idx >= 0 {
		section = strings.TrimSpace(titleLower[:idx])
	}
	chrome := map[string]bool{
		"": true, "chat": true, "calendar": true, "activity": true,
		"files": true, "teams": true, "calls": true, "settings": true,
		"search": true, "approvals": true, "microsoft teams": true,
	}
	return strings.Contains(titleLower, "meeting") ||
		strings.Contains(titleLower, "call") ||
		!chrome[section]
}

// DetectMeeting scans open windows and returns the first live meeting.
func DetectMeeting() *DetectedMeeting {
	for _, window := range ListWindows() {
		if app := ClassifyMeeting(window.Owner, window.Title); app != "" {
			return &DetectedMeeting{App: app, Window: window.Title}
		}
	}
	return nil
}

// WindowInfo is one on-screen window.
type WindowInfo struct {
	Owner string
	Title string
}
