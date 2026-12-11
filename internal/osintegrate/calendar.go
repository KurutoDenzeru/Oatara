package osintegrate

// Calendar access for the upcoming-meeting list. Port of
// src-tauri/src/calendar/mod.rs. Nothing reads before permission is
// granted, and the app never starts a recording on its own.

import (
	"fmt"
	"strings"
)

// CalendarEvent is one upcoming event.
type CalendarEvent struct {
	ID         string   `json:"id"`
	Title      string   `json:"title"`
	StartsAtMs int64    `json:"startsAtMs"`
	EndsAtMs   int64    `json:"endsAtMs"`
	AllDay     bool     `json:"allDay"`
	Calendar   *string  `json:"calendar"`
	Attendees  []string `json:"attendees"`
}

// NewCalendarEvent is an event to create.
type NewCalendarEvent struct {
	Title      string  `json:"title"`
	StartsAtMs int64   `json:"startsAtMs"`
	EndsAtMs   int64   `json:"endsAtMs"`
	CalendarID *string `json:"calendarId"`
	Notes      *string `json:"notes"`
}

// CalendarEventEdit holds fields an edit can replace.
type CalendarEventEdit struct {
	Title      string  `json:"title"`
	StartsAtMs int64   `json:"startsAtMs"`
	EndsAtMs   int64   `json:"endsAtMs"`
	Notes      *string `json:"notes"`
}

// CalendarInfo is one system calendar.
type CalendarInfo struct {
	ID         string `json:"id"`
	Title      string `json:"title"`
	Source     string `json:"source"`
	SourceType string `json:"sourceType"`
}

// CalendarStatus reports the permission state.
type CalendarStatus struct {
	State string `json:"state"`
}

const calendarPermissionError = "Calendar access is not granted. Open System Settings > Privacy & Security > Calendars."

func ValidateNewEvent(title string, startsMs, endsMs int64) error {
	if strings.TrimSpace(title) == "" {
		return fmt.Errorf("Give the event a title")
	}
	if endsMs <= startsMs {
		return fmt.Errorf("The end must be after the start")
	}
	return nil
}

// ReadOnlyCalendarPrefix marks events from calendars with no editable events.
const ReadOnlyCalendarPrefix = "readonly:"

func EnsureCalendarEditable(id string) error {
	if len(id) >= len(ReadOnlyCalendarPrefix) && id[:len(ReadOnlyCalendarPrefix)] == ReadOnlyCalendarPrefix {
		return fmt.Errorf("This calendar is read-only; its events come from a subscription")
	}
	return nil
}
