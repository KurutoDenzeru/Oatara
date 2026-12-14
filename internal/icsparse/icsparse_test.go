package icsparse

import (
	"testing"
	"time"

	"com.oatara.app/internal/osintegrate"
)

const fixture = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\n" +
	"BEGIN:VEVENT\r\nUID:single-1@example.com\r\nSUMMARY:Design review\r\n" +
	"DTSTART:20260105T150000Z\r\nDTEND:20260105T160000Z\r\nEND:VEVENT\r\n" +
	"BEGIN:VEVENT\r\nUID:weekly-1@example.com\r\nSUMMARY:Weekly sync\r\n" +
	"DTSTART:20260105T090000Z\r\nDTEND:20260105T093000Z\r\n" +
	"RRULE:FREQ=WEEKLY;BYDAY=MO,WE;COUNT=4\r\n" +
	"EXDATE:20260107T090000Z\r\nEND:VEVENT\r\n" +
	"BEGIN:VEVENT\r\nUID:monthly-1@example.com\r\nSUMMARY:Planning\r\n" +
	"DTSTART:20260112T100000Z\r\nDTEND:20260112T110000Z\r\n" +
	"RRULE:FREQ=MONTHLY;BYDAY=2MO\r\nEND:VEVENT\r\n" +
	"BEGIN:VEVENT\r\nUID:allday-1@example.com\r\nSUMMARY:Holiday\r\n" +
	"DTSTART;VALUE=DATE:20260101\r\nEND:VEVENT\r\n" +
	"END:VCALENDAR\r\n"

func TestParseExpandsRecurrence(t *testing.T) {
	now := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	events, err := ParseICS(fixture, now)
	if err != nil {
		t.Fatal(err)
	}
	counts := map[string]int{}
	for _, event := range events {
		counts[event.Title]++
	}
	if counts["Design review"] != 1 {
		t.Fatalf("single = %+v", events)
	}
	// Weekly MO/WE count=4 minus one EXDATE leaves 3 occurrences.
	if counts["Weekly sync"] != 3 {
		t.Fatalf("weekly count = %d, want 3", counts["Weekly sync"])
	}
	// Monthly 2MO inside the 60-day window: Jan 12 and Feb 9.
	if counts["Planning"] != 2 {
		t.Fatalf("monthly count = %d, want 2", counts["Planning"])
	}
	if counts["Holiday"] != 1 {
		t.Fatalf("all-day count = %d, want 1", counts["Holiday"])
	}
	for _, event := range events {
		if event.Title == "Weekly sync" && event.EndsAtMs-event.StartsAtMs != int64(30*60*1000) {
			t.Fatalf("weekly duration = %dms", event.EndsAtMs-event.StartsAtMs)
		}
	}
}

func TestParseRejectsEmptyFeed(t *testing.T) {
	if _, err := ParseICS("BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n", time.Now()); err == nil {
		t.Fatal("empty feed parsed without error")
	}
}

func TestParseTimezones(t *testing.T) {
	text := "BEGIN:VCALENDAR\r\n" +
		"BEGIN:VEVENT\r\nUID:tz-1@x\r\nSUMMARY:NY meeting\r\n" +
		"DTSTART;TZID=America/New_York:20260706T150000\r\nDTEND;TZID=America/New_York:20260706T160000\r\nEND:VEVENT\r\n" +
		"BEGIN:VEVENT\r\nUID:tz-2@x\r\nSUMMARY:Win meeting\r\n" +
		"DTSTART;TZID=Eastern Standard Time:20260105T150000\r\nDTEND;TZID=Eastern Standard Time:20260105T160000\r\nEND:VEVENT\r\n" +
		"END:VCALENDAR\r\n"
	events, err := ParseICS(text, time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC))
	if err != nil {
		t.Fatal(err)
	}
	byTitle := map[string]osintegrate.CalendarEvent{}
	for _, event := range events {
		byTitle[event.Title] = event
	}
	// July in New York is EDT (UTC-4): 15:00 local = 19:00Z.
	wantNY := time.Date(2026, 7, 6, 19, 0, 0, 0, time.UTC).UnixMilli()
	if got := byTitle["NY meeting"].StartsAtMs; got != wantNY {
		t.Fatalf("NY start = %d, want %d", got, wantNY)
	}
	// January in New York is EST (UTC-5): 15:00 local = 20:00Z.
	wantWin := time.Date(2026, 1, 5, 20, 0, 0, 0, time.UTC).UnixMilli()
	if got := byTitle["Win meeting"].StartsAtMs; got != wantWin {
		t.Fatalf("windows zone start = %d, want %d", got, wantWin)
	}
}

func TestParseSetPosAndRDate(t *testing.T) {
	text := "BEGIN:VCALENDAR\r\n" +
		"BEGIN:VEVENT\r\nUID:sp-1@x\r\nSUMMARY:Last weekday\r\n" +
		"DTSTART:20260130T100000Z\r\nDTEND:20260130T110000Z\r\n" +
		"RRULE:FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1\r\n" +
		"RDATE:20260211T100000Z\r\nEND:VEVENT\r\n" +
		"BEGIN:VEVENT\r\nUID:ym-1@x\r\nSUMMARY:Twice yearly\r\n" +
		"DTSTART:20260115T100000Z\r\nDTEND:20260115T110000Z\r\n" +
		"RRULE:FREQ=YEARLY;BYMONTH=1,2\r\nEND:VEVENT\r\n" +
		"END:VCALENDAR\r\n"
	events, err := ParseICS(text, time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC))
	if err != nil {
		t.Fatal(err)
	}
	counts := map[string]int{}
	for _, event := range events {
		counts[event.Title]++
	}
	// Last weekday: Jan 30 + Feb 27 inside the window, plus the RDATE.
	if counts["Last weekday"] != 3 {
		t.Fatalf("setpos+rdate count = %d, want 3", counts["Last weekday"])
	}
	if counts["Twice yearly"] != 2 {
		t.Fatalf("yearly bymonth count = %d, want 2", counts["Twice yearly"])
	}
}


func TestParseByYearDay(t *testing.T) {
	text := "BEGIN:VCALENDAR\r\n" +
		"BEGIN:VEVENT\r\nUID:yd-1@x\r\nSUMMARY:Day hundred\r\n" +
		"DTSTART:20260301T100000Z\r\nDTEND:20260301T110000Z\r\n" +
		"RRULE:FREQ=YEARLY;BYYEARDAY=100,-1\r\nEND:VEVENT\r\n" +
		"END:VCALENDAR\r\n"
	events, err := ParseICS(text, time.Date(2026, 3, 1, 0, 0, 0, 0, time.UTC))
	if err != nil {
		t.Fatal(err)
	}
	if len(events) != 1 {
		t.Fatalf("events = %+v, want only day 100 inside window", events)
	}
	want := time.Date(2026, 4, 10, 10, 0, 0, 0, time.UTC).UnixMilli()
	if events[0].StartsAtMs != want {
		t.Fatalf("start = %d, want %d", events[0].StartsAtMs, want)
	}
}