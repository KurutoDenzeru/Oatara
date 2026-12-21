package app

import (
	"runtime"
	"strings"
	"testing"

	"github.com/wailsapp/wails/v3/pkg/application"
)

func TestClassifyZoom(t *testing.T) {
	if got := ClassifyMeeting("zoom.us", "Zoom Meeting"); got != "Zoom" {
		t.Fatalf("got %q", got)
	}
	if got := ClassifyMeeting("zoom.us", "Zoom Meeting - Room 4"); got != "Zoom" {
		t.Fatalf("got %q", got)
	}
	if got := ClassifyMeeting("zoom.us", "Zoom Workplace"); got != "" {
		t.Fatalf("got %q, want none", got)
	}
	if got := ClassifyMeeting("zoom.us", "Settings"); got != "" {
		t.Fatalf("got %q, want none", got)
	}
}

func TestClassifyGoogleMeet(t *testing.T) {
	if got := ClassifyMeeting("Google Chrome", "Meet - Weekly sync - Google Chrome"); got != "Google Meet" {
		t.Fatalf("got %q", got)
	}
	if got := ClassifyMeeting("Safari", "meet.google.com/abc-defg-hij"); got != "Google Meet" {
		t.Fatalf("got %q", got)
	}
	if got := ClassifyMeeting("Google Chrome", "GitHub - Pull requests"); got != "" {
		t.Fatalf("got %q, want none", got)
	}
}

func TestClassifyTeams(t *testing.T) {
	if got := ClassifyMeeting("Microsoft Teams", "Design sync | Microsoft Teams"); got != "Microsoft Teams" {
		t.Fatalf("got %q", got)
	}
	if got := ClassifyMeeting("Microsoft Teams", "Chat | Microsoft Teams"); got != "" {
		t.Fatalf("got %q, want none", got)
	}
	if got := ClassifyMeeting("Microsoft Teams", "Weekly call | Microsoft Teams"); got != "Microsoft Teams" {
		t.Fatalf("got %q", got)
	}
}

func TestWindowListDoesNotPanic(t *testing.T) {
	list := listWindows()
	if len(list) > 10000 {
		t.Fatalf("window count = %d", len(list))
	}
}

func TestCalendarEditableGuard(t *testing.T) {
	err := ensureCalendarEditable(ReadOnlyCalendarPrefix + "1764990000000-Standup")
	if err == nil || !strings.Contains(err.Error(), "read-only") {
		t.Fatalf("err = %v", err)
	}
	if err := ensureCalendarEditable("6D2A1F4C-0000-4000-8000-000000000000"); err != nil {
		t.Fatalf("err = %v", err)
	}
}

func TestCalendarValidation(t *testing.T) {
	if err := validateNewEvent("  ", 0, 1000); err == nil {
		t.Fatal("blank title accepted")
	}
	if err := validateNewEvent("Sync", 1000, 1000); err == nil {
		t.Fatal("zero-length event accepted")
	}
	if err := validateNewEvent("Sync", 0, 1000); err != nil {
		t.Fatalf("valid event rejected: %v", err)
	}
}

func TestCalendarStatusKnownState(t *testing.T) {
	state := calendarStatusNow().State
	if runtime.GOOS == "darwin" {
		known := map[string]bool{"notDetermined": true, "granted": true, "denied": true, "restricted": true}
		if !known[state] {
			t.Fatalf("state = %q", state)
		}
	} else if state != "unsupported" {
		t.Fatalf("state = %q, want unsupported off darwin", state)
	}
	// Reads without permission return empty, never panic.
	_ = calendarUpcoming(5, nil)
	_ = calendarList()
}

func TestPermissionStatusShape(t *testing.T) {
	status := permissionStatus()
	// Off macOS no screen permission gates capture, so the status
	// must read granted or the UI blocks recording forever.
	if runtime.GOOS != "darwin" && !status.ScreenRecording {
		t.Fatal("screen recording false off darwin")
	}
	_ = hasInputDevice()
}

func TestMenuBuildersConstruct(t *testing.T) {
	// Role menu constructors read the global app name, so create one first.
	_ = application.New(application.Options{Name: "Oatara"})
	var commands []string
	onCommand := func(id string) { commands = append(commands, id) }
	menu := BuildAppMenu(onCommand)
	if menu == nil {
		t.Fatal("app menu nil")
	}
	if menu.ItemAt(0) == nil {
		t.Fatal("app menu has no items")
	}
	tray := TrayMenu(true, nil, onCommand)
	if tray.ItemAt(0) == nil {
		t.Fatal("tray menu has no items")
	}
	stopped := TrayMenu(false, nil, onCommand)
	// Stop item exists but disabled state is internal; construction must not panic.
	if stopped == nil {
		t.Fatal("stopped tray menu nil")
	}
	withEvents := TrayMenu(false, func() []CalendarEvent {
		return []CalendarEvent{{ID: "e1", Title: "Standup", StartsAtMs: 1, EndsAtMs: 2}}
	}, onCommand)
	if withEvents == nil {
		t.Fatal("tray menu with events nil")
	}
}
