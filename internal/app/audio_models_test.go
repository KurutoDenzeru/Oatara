package app

import "testing"

func TestParseLanguageID(t *testing.T) {
	code, err := parseLanguageID("run: ok\nlanguage: de index=1 p=0.99\n  name: German\n")
	if err != nil || code != "de" {
		t.Fatalf("code = %q, err = %v", code, err)
	}
	if _, err := parseLanguageID("run: ok\n"); err == nil {
		t.Fatal("missing language accepted")
	}
}

func TestParseVadSegments(t *testing.T) {
	segments, err := parseVadSegments("segment: 0 start=1600 end=3200 t0=0.100 t1=0.200\nsegment: 1 start=4800 end=6400 t0=0.300 t1=0.400\n")
	if err != nil {
		t.Fatal(err)
	}
	if len(segments) != 2 || segments[0][0] != 0.1 || segments[1][1] != 0.4 {
		t.Fatalf("segments = %+v", segments)
	}
}

func TestAudioModelsStatus(t *testing.T) {
	root := t.TempDir()
	status := AudioModelsStatus(root)
	if len(status) != 2 || status[0].Role != "vad" || status[1].Role != "langid" {
		t.Fatalf("status = %+v", status)
	}
	if status[0].Installed || status[1].Installed {
		t.Fatalf("empty root reports installed: %+v", status)
	}
}
