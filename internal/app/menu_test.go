package app

import "testing"

func TestTrayIconFor(t *testing.T) {
	template := []byte("template")
	color := []byte("color")
	cases := []struct {
		name     string
		goos     string
		template []byte
		color    []byte
		wantIcon string
		wantMode bool
	}{
		{"darwin uses template", "darwin", template, color, "template", true},
		{"windows uses color", "windows", template, color, "color", false},
		{"linux uses color", "linux", template, color, "color", false},
		{"darwin falls back to color", "darwin", nil, color, "color", false},
		{"empty stays empty", "linux", nil, nil, "", false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			icon, mode := trayIconFor(tc.goos, tc.template, tc.color)
			if string(icon) != tc.wantIcon || mode != tc.wantMode {
				t.Errorf("trayIconFor(%q) = (%q, %v), want (%q, %v)", tc.goos, icon, mode, tc.wantIcon, tc.wantMode)
			}
		})
	}
}
