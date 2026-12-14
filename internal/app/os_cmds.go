package app

// Permission and calendar passthrough commands.

import "sort"

// --- Permissions and calendar passthrough ---

func (s *AppState) Permissions() Permissions {
	return permissionStatus()
}

// RequestMicrophoneAccess asks for microphone access and reports the decision.
func (s *AppState) RequestMicrophoneAccess() bool {
	return requestMicrophone()
}

func (s *AppState) OpenScreenRecordingSettings() Permissions {
	return openScreenRecordingSettings()
}

func (s *AppState) OpenCalendarSettings() {
	openCalendarSettings()
}

func (s *AppState) OpenInternetAccounts() {
	openInternetAccounts()
}

func (s *AppState) CalendarStatus() CalendarStatus {
	status := calendarStatusNow()
	if status.State == "unsupported" && len(s.currentSettings().ICSCalendars) > 0 {
		return CalendarStatus{State: "granted"}
	}
	return status
}

func (s *AppState) RequestCalendarAccess() CalendarStatus {
	status := calendarRequestAccess()
	if status.State == "unsupported" && len(s.currentSettings().ICSCalendars) > 0 {
		return CalendarStatus{State: "granted"}
	}
	return status
}

func (s *AppState) UpcomingEvents(limit *int) []CalendarEvent {
	settings := s.currentSettings()
	if !settings.CalendarEnabled {
		return []CalendarEvent{}
	}
	n := 4
	if limit != nil {
		n = *limit
	}
	if n < 1 {
		n = 1
	}
	if n > 50 {
		n = 50
	}
	events := calendarUpcoming(n, settings.CalendarIDs)
	if len(settings.ICSCalendars) > 0 {
		events = append(events, s.icsUpcoming(settings.ICSCalendars)...)
		sort.Slice(events, func(i, j int) bool {
			return events[i].StartsAtMs < events[j].StartsAtMs
		})
		if len(events) > n {
			events = events[:n]
		}
	}
	if events == nil {
		events = []CalendarEvent{}
	}
	return events
}

func (s *AppState) CalendarCalendars() []CalendarInfo {
	return calendarList()
}

func (s *AppState) CreateCalendarEvent(event NewCalendarEvent) (CalendarEvent, error) {
	return calendarCreate(event)
}

func (s *AppState) UpdateCalendarEvent(id string, edit CalendarEventEdit) (CalendarEvent, error) {
	return calendarUpdate(id, edit)
}

func (s *AppState) DeleteCalendarEvent(id string) error {
	return calendarRemove(id)
}

func (s *AppState) DetectMeeting() *DetectedMeeting {
	return detectMeeting()
}
