package main

import "testing"

func TestValidNoteAssetName(t *testing.T) {
	valid := []string{
		"df603f2d-4958-49ae-852c-bb39668a7e55.png",
		"snap-55e5d3a3-84f8-4506-9175-0f68994c27a4.webp",
		"snap-d330201a-7b01-4954-9e27-2d9a1f2022ce.jpg",
	}
	for _, name := range valid {
		if !validNoteAssetName(name) {
			t.Errorf("validNoteAssetName(%q) = false, want true", name)
		}
	}
	invalid := []string{
		"../snap-55e5d3a3-84f8-4506-9175-0f68994c27a4.webp",
		"snap-not-a-uuid.webp",
		"55e5d3a3-84f8-4506-9175-0f68994c27a4.exe",
		"notes.txt",
		"snap-55e5d3a3-84f8-4506-9175-0f68994c27a4",
	}
	for _, name := range invalid {
		if validNoteAssetName(name) {
			t.Errorf("validNoteAssetName(%q) = true, want false", name)
		}
	}
}
