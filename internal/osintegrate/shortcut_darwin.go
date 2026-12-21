//go:build darwin

package osintegrate

/*
#cgo LDFLAGS: -framework CoreGraphics
#import <CoreGraphics/CoreGraphics.h>

static int oataraShortcutListenAllowed(void) {
	return CGPreflightListenEventAccess() ? 1 : 0;
}

static int oataraShortcutKeyDown(unsigned short keyCode) {
	return CGEventSourceKeyState(kCGEventSourceStateCombinedSessionState, keyCode) ? 1 : 0;
}

static unsigned int oataraShortcutFlags(void) {
	return (unsigned int)CGEventSourceFlagsState(kCGEventSourceStateCombinedSessionState);
}
*/
import "C"

import "strings"

const (
	cgFlagShift   uint32 = 1 << 17
	cgFlagControl uint32 = 1 << 18
	cgFlagOption  uint32 = 1 << 19
	cgFlagCommand uint32 = 1 << 20
)

type shortcutSpec struct {
	key  uint16
	mods uint32
}

var macShortcutKeys = map[string]uint16{
	"a": 0, "s": 1, "d": 2, "f": 3, "h": 4, "g": 5, "z": 6, "x": 7,
	"c": 8, "v": 9, "b": 11, "q": 12, "w": 13, "e": 14, "r": 15, "y": 16,
	"t": 17, "o": 31, "u": 32, "i": 34, "p": 35, "l": 37, "j": 38, "k": 40,
	"n": 45, "m": 46,
	"1": 18, "2": 19, "3": 20, "4": 21, "6": 22, "5": 23, "9": 25, "7": 26,
	"8": 28, "0": 29,
	"=": 24, "-": 27, "]": 30, "[": 33, "'": 39, ";": 41, "\\": 42,
	",": 43, "/": 44, ".": 47, "`": 50,
	"return": 36, "enter": 36, "tab": 48, "space": 49, "backspace": 51,
	"delete": 117, "escape": 53, "esc": 53,
	"left": 123, "right": 124, "down": 125, "up": 126,
}

func parseShortcut(shortcut string) (shortcutSpec, bool) {
	parts := strings.Split(shortcut, "+")
	if len(parts) == 0 {
		return shortcutSpec{}, false
	}
	var mods uint32
	for index, part := range parts {
		token := strings.ToLower(strings.TrimSpace(part))
		if index == len(parts)-1 {
			key, ok := macShortcutKeys[token]
			if !ok {
				return shortcutSpec{}, false
			}
			return shortcutSpec{key: key, mods: mods}, true
		}
		switch token {
		case "cmdorctrl", "commandorcontrol", "cmd", "command", "meta", "super":
			mods |= cgFlagCommand
		case "ctrl", "control":
			mods |= cgFlagControl
		case "alt", "option", "opt":
			mods |= cgFlagOption
		case "shift":
			mods |= cgFlagShift
		default:
			return shortcutSpec{}, false
		}
	}
	return shortcutSpec{}, false
}

// ShortcutDown reports whether every key in the shortcut is currently held.
// supported is false on non-macOS platforms, unsupported keys, or without
// Input Monitoring permission.
func ShortcutDown(shortcut string) (down bool, supported bool) {
	spec, ok := parseShortcut(shortcut)
	if !ok || C.oataraShortcutListenAllowed() == 0 {
		return false, false
	}
	if uint32(C.oataraShortcutFlags())&spec.mods != spec.mods {
		return false, true
	}
	return C.oataraShortcutKeyDown(C.ushort(spec.key)) != 0, true
}
