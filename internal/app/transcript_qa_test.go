package app

import "testing"

func TestQACleanupCollapsesDuplicates(t *testing.T) {
	segments := []TranscriptSegment{
		{Index: 0, Speaker: "Speaker 1", Text: "hello there"},
		{Index: 1, Speaker: "Speaker 1", Text: "hello there"},
		{Index: 2, Speaker: "Speaker 2", Text: "hello there"},
		{Index: 3, Speaker: "Speaker 1", Text: "next point"},
	}
	out := qaCleanupSegments(segments)
	if len(out) != 3 {
		t.Fatalf("cleaned = %d segments, want 3", len(out))
	}
	for i, segment := range out {
		if segment.Index != int64(i) {
			t.Fatalf("segment %d index = %d, want %d", i, segment.Index, i)
		}
	}
}

func TestFlagGarbledSegment(t *testing.T) {
	cases := map[string]bool{
		"a perfectly normal sentence here":   false,
		"the meetingggg starts now":          true,
		"bad � token here":                   true,
		"antidisestablishmentarianism rules": true,
		"short":                              false,
	}
	for text, want := range cases {
		if got := flagGarbledSegment(text); got != want {
			t.Errorf("flag(%q) = %v, want %v", text, got, want)
		}
	}
}

func TestParseQAFixesValidates(t *testing.T) {
	segments := []TranscriptSegment{
		{Text: "first"},
		{Text: "the meetingggg starts"},
		{Text: "third"},
	}
	reply := "Here you go: [{\"index\":1,\"text\":\"the meeting starts\"},{\"index\":9,\"text\":\"bogus\"},{\"index\":1,\"text\":\"duplicate\"}] done"
	fixes, err := parseQAFixes(reply, segments, []int{1})
	if err != nil {
		t.Fatal(err)
	}
	if len(fixes) != 1 || fixes[0].Text != "the meeting starts" {
		t.Fatalf("fixes = %+v", fixes)
	}
	out := applyQAFixes(segments, fixes)
	if out[1].Text != "the meeting starts" || out[0].Text != "first" {
		t.Fatalf("applied = %+v", out)
	}
	if _, err := parseQAFixes("no json here", segments, []int{1}); err == nil {
		t.Fatal("garbage reply parsed without error")
	}
}
