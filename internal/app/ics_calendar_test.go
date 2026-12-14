package app

import "testing"

func TestValidateICSURL(t *testing.T) {
	if err := validateICSURL("https://calendar.google.com/calendar/ical/x/basic.ics"); err != nil {
		t.Fatal(err)
	}
	if err := validateICSURL("http://127.0.0.1:8080/feed.ics"); err != nil {
		t.Fatal(err)
	}
	if err := validateICSURL("http://example.com/feed.ics"); err == nil {
		t.Fatal("plain http remote URL accepted")
	}
	if err := validateICSURL("not a url"); err == nil {
		t.Fatal("garbage URL accepted")
	}
}
