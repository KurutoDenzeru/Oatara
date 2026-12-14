//go:build !darwin

package osintegrate

import "fmt"

// CalendarStatusNow reports unsupported outside macOS, same as Rust.
func CalendarStatusNow() CalendarStatus {
	return CalendarStatus{State: "unsupported"}
}

func CalendarRequestAccess() CalendarStatus {
	return CalendarStatusNow()
}

func CalendarUpcoming(limit int, allowed []string) []CalendarEvent {
	return []CalendarEvent{}
}

func CalendarList() []CalendarInfo {
	return []CalendarInfo{}
}

func CalendarCreate(event NewCalendarEvent) (CalendarEvent, error) {
	return CalendarEvent{}, fmt.Errorf("Calendar events need macOS")
}

func CalendarUpdate(id string, edit CalendarEventEdit) (CalendarEvent, error) {
	return CalendarEvent{}, fmt.Errorf("Calendar events need macOS")
}

func CalendarRemove(id string) error {
	return fmt.Errorf("Calendar events need macOS")
}
