package osintegrate

import "testing"

func TestClassifyMeeting(t *testing.T) {
	cases := []struct {
		owner string
		title string
		want  string
	}{
		{"zoom.us", "Zoom Meeting", "Zoom"},
		{"zoom.us", "Home", ""},
		{"Microsoft Teams", "Planning | Microsoft Teams", "Microsoft Teams"},
		{"Microsoft Teams", "Chat | Microsoft Teams", ""},
		{"Google Chrome", "Meet - abc-defg-hij", "Google Meet"},
		{"Firefox", "Google Meet", ""},
		{"SigmaOS", "Weekly sync - Meet", "Google Meet"},
		{"Helium", "Meet – abc-defg-hij", "Google Meet"},
		{"Chrome", "Weekly sync — Meet", "Google Meet"},
		{"Arc", "News - BBC", ""},
		{"Oatara", "Google Meet sync", ""},
		{"Helium", "Microsoft Teams", ""},
		{"Helium", "Chat | Microsoft Teams", ""},
		{"Helium", "Meeting | Microsoft Teams", "Microsoft Teams"},
		{"Helium", "Weekly sync | Microsoft Teams", "Microsoft Teams"},
		{"", "", ""},
	}
	for _, tc := range cases {
		if got := ClassifyMeeting(tc.owner, tc.title); got != tc.want {
			t.Errorf("ClassifyMeeting(%q, %q) = %q, want %q", tc.owner, tc.title, got, tc.want)
		}
	}
}
