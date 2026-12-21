//go:build darwin

package osintegrate

import "testing"

func TestParseShortcut(t *testing.T) {
	spec, ok := parseShortcut("CmdOrCtrl+Shift+Space")
	if !ok {
		t.Fatal("default shortcut rejected")
	}
	if spec.key != 49 || spec.mods != cgFlagCommand|cgFlagShift {
		t.Fatalf("spec = %+v", spec)
	}
	spec, ok = parseShortcut("Alt+Space")
	if !ok || spec.mods != cgFlagOption {
		t.Fatalf("alt shortcut = %+v ok=%v", spec, ok)
	}
	for _, invalid := range []string{"", "Cmd+", "Hyper+Space", "Cmd+UnsupportedKey"} {
		if _, ok := parseShortcut(invalid); ok {
			t.Fatalf("invalid shortcut %q accepted", invalid)
		}
	}
	if _, supported := ShortcutDown("not a shortcut"); supported {
		t.Fatal("invalid shortcut reported supported")
	}
}
