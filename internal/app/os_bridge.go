package app

// OS integration types and wrappers used by the app command layer.
// The operating-system calls live in internal/osintegrate.

import (
	"com.oatara.app/internal/osintegrate"
	"com.oatara.app/internal/store"
)

type Permissions = osintegrate.Permissions
type CalendarStatus = osintegrate.CalendarStatus
type CalendarEvent = osintegrate.CalendarEvent
type CalendarEventEdit = osintegrate.CalendarEventEdit
type CalendarInfo = osintegrate.CalendarInfo
type NewCalendarEvent = osintegrate.NewCalendarEvent
type DetectedMeeting = osintegrate.DetectedMeeting
type WindowInfo = osintegrate.WindowInfo
type SpeakerSegment = store.SpeakerSegment

func calendarStatusNow() CalendarStatus     { return osintegrate.CalendarStatusNow() }
func calendarRequestAccess() CalendarStatus { return osintegrate.CalendarRequestAccess() }
func calendarUpcoming(limit int, allowed []string) []CalendarEvent {
	return osintegrate.CalendarUpcoming(limit, allowed)
}
func calendarList() []CalendarInfo { return osintegrate.CalendarList() }
func calendarCreate(event NewCalendarEvent) (CalendarEvent, error) {
	return osintegrate.CalendarCreate(event)
}
func calendarUpdate(id string, edit CalendarEventEdit) (CalendarEvent, error) {
	return osintegrate.CalendarUpdate(id, edit)
}
func calendarRemove(id string) error { return osintegrate.CalendarRemove(id) }

func permissionStatus() Permissions { return osintegrate.PermissionStatus() }
func accessibilitySupported() bool  { return osintegrate.AccessibilitySupported() }
func accessibilityGranted() bool    { return osintegrate.AccessibilityGranted() }
func requestAccessibility() bool    { return osintegrate.RequestAccessibility() }
func openAccessibilitySettings()    { osintegrate.OpenAccessibilitySettings() }
func secureInputEnabled() bool      { return osintegrate.SecureInputEnabled() }
func pasteFocusedApp() error        { return osintegrate.PasteFocusedApp() }
func requestMicrophone() bool       { return osintegrate.RequestMicrophone() }
func hasInputDevice() bool          { return osintegrate.HasInputDevice() }
func openScreenRecordingSettings() Permissions {
	return osintegrate.OpenScreenRecordingSettings()
}
func openCalendarSettings()            { osintegrate.OpenCalendarSettings() }
func openInternetAccounts()            { osintegrate.OpenInternetAccounts() }
func detectMeeting() *DetectedMeeting  { return osintegrate.DetectMeeting() }
func listWindows() []WindowInfo        { return osintegrate.ListWindows() }
func SetDockProgress(fraction float64) { osintegrate.SetDockProgress(fraction) }
func SetDockBadgeCount(count int)      { osintegrate.SetDockBadgeCount(count) }
func acquireInstanceLock(dataDir string) bool {
	return osintegrate.AcquireInstanceLock(dataDir)
}

func ClassifyMeeting(owner, title string) string { return osintegrate.ClassifyMeeting(owner, title) }

func ensureCalendarEditable(id string) error { return osintegrate.EnsureCalendarEditable(id) }

const ReadOnlyCalendarPrefix = osintegrate.ReadOnlyCalendarPrefix

func validateNewEvent(title string, startsMs, endsMs int64) error {
	return osintegrate.ValidateNewEvent(title, startsMs, endsMs)
}
