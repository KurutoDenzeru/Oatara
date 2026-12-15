package app

import "testing"

func TestSplitSegmentsAtTurns(t *testing.T) {
	segments := []TranscriptSegment{{
		Index: 0, StartMs: 0, EndMs: 10000, Speaker: SpeakerMic,
		Text: "one two three four five six seven eight nine ten",
	}}
	mic := []SpeakerTurn{
		{StartMs: 0, EndMs: 5000, Speaker: 0},
		{StartMs: 5000, EndMs: 10000, Speaker: 1},
	}
	out := splitSegmentsAtTurns(segments, mic, nil)
	if len(out) != 2 {
		t.Fatalf("got %d pieces, want 2: %+v", len(out), out)
	}
	if out[0].Text != "one two three four five" || out[0].EndMs != 5000 {
		t.Fatalf("first piece = %+v", out[0])
	}
	if out[1].Text != "six seven eight nine ten" || out[1].StartMs != 5000 {
		t.Fatalf("second piece = %+v", out[1])
	}
	if out[0].Index != 0 || out[1].Index != 1 {
		t.Fatalf("indexes not sequential: %+v", out)
	}
	labeled := AssignSpeakerLabels(out, mic, nil, nil)
	if labeled[0].Speaker == labeled[1].Speaker {
		t.Fatalf("pieces share a label: %+v", labeled)
	}
}

func TestSplitSegmentsAtTurnsSkipsMinority(t *testing.T) {
	segments := []TranscriptSegment{{
		StartMs: 0, EndMs: 10000, Speaker: SpeakerMic,
		Text: "one two three four five six seven eight nine ten",
	}}
	mic := []SpeakerTurn{
		{StartMs: 0, EndMs: 9000, Speaker: 0},
		{StartMs: 9000, EndMs: 10000, Speaker: 1},
	}
	out := splitSegmentsAtTurns(segments, mic, nil)
	if len(out) != 1 {
		t.Fatalf("got %d pieces, want 1", len(out))
	}
}

func TestClusterMergePlan(t *testing.T) {
	labels := []string{"Speaker 1", "Speaker 2", "Speaker 3"}
	embeddings := map[string][]float32{
		"Speaker 1": {1, 0},
		"Speaker 2": {0.98, 0.2},
		"Speaker 3": {0, 1},
	}
	plan := clusterMergePlan(labels, embeddings)
	if plan["Speaker 2"] != "Speaker 1" {
		t.Fatalf("plan = %v, want Speaker 2 merged into Speaker 1", plan)
	}
	if _, ok := plan["Speaker 3"]; ok {
		t.Fatalf("Speaker 3 must stay separate: %v", plan)
	}
	if _, ok := plan["Speaker 1"]; ok {
		t.Fatalf("first label never merges: %v", plan)
	}
}

func TestMajorityName(t *testing.T) {
	if got := majorityName(map[string]int{"Ana": 3, "Bob": 1}, 5); got != "Ana" {
		t.Fatalf("majority = %q, want Ana", got)
	}
	if got := majorityName(map[string]int{"Ana": 2, "Bob": 2}, 4); got != "" {
		t.Fatalf("tie = %q, want empty", got)
	}
	if got := majorityName(map[string]int{"Ana": 1}, 3); got != "" {
		t.Fatalf("minority = %q, want empty", got)
	}
	if got := majorityName(nil, 0); got != "" {
		t.Fatalf("no samples = %q, want empty", got)
	}
}

func TestBestSourceSlice(t *testing.T) {
	mic := make([]float32, int(TargetRate))
	system := make([]float32, int(TargetRate))
	for i := range system {
		system[i] = 0.5
	}
	slice := bestSourceSlice(mic, system, 0, 1000)
	if len(slice) != int(TargetRate) {
		t.Fatalf("slice len = %d, want %d", len(slice), TargetRate)
	}
	if sliceEnergy(slice) < 0.4 {
		t.Fatalf("slice energy = %v, want the loud system slice", sliceEnergy(slice))
	}
}

func TestApplyJargonPairs(t *testing.T) {
	got := ApplyJargon("Tekto launches Blokk today", []string{"tekto=Tekto", "blokk=Blokk", "SoloTerm"})
	want := "Tekto launches Blokk today"
	if got != want {
		t.Fatalf("got %q, want %q", got, want)
	}
	got = ApplyJargon("we ship blokk next", []string{"blokk=Blokk"})
	if got != "we ship Blokk next" {
		t.Fatalf("got %q", got)
	}
}

func TestCustomIntroducedName(t *testing.T) {
	segments := []TranscriptSegment{
		{Speaker: "Speaker 1", Text: "legal here, sarah from legal joins"},
		{Speaker: "Speaker 1", Text: "next point stands"},
		{Speaker: "Speaker 2", Text: "I'm Alex"},
	}
	custom := []Introduction{{Phrase: "sarah from legal", Name: "Sarah Chen"}}
	ApplyIntroducedNames(segments, custom)
	if segments[0].Speaker != "Sarah Chen" || segments[1].Speaker != "Sarah Chen" {
		t.Fatalf("custom name not applied: %+v", segments)
	}
	if segments[2].Speaker != "Alex" {
		t.Fatalf("spoken intro lost: %+v", segments[2])
	}
}
