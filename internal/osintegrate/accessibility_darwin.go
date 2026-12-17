//go:build darwin

package osintegrate

import (
	"fmt"
	"os/exec"
	"runtime"
)

/*
#cgo LDFLAGS: -framework ApplicationServices -framework CoreGraphics -framework CoreFoundation -framework Carbon
#import <ApplicationServices/ApplicationServices.h>
#import <CoreGraphics/CoreGraphics.h>
#import <CoreFoundation/CoreFoundation.h>
#import <Carbon/Carbon.h>

static int oataraAccessibilityTrusted(void) {
	return AXIsProcessTrusted() ? 1 : 0;
}

static int oataraPromptAccessibility(void) {
	CFStringRef keys[] = { kAXTrustedCheckOptionPrompt };
	CFBooleanRef values[] = { kCFBooleanTrue };
	CFDictionaryRef options = CFDictionaryCreate(
		NULL, (const void **)keys, (const void **)values, 1,
		&kCFTypeDictionaryKeyCallBacks, &kCFTypeDictionaryValueCallBacks);
	if (options == NULL) {
		return AXIsProcessTrusted() ? 1 : 0;
	}
	Boolean trusted = AXIsProcessTrustedWithOptions(options);
	CFRelease(options);
	return trusted ? 1 : 0;
}

static int oataraSecureInput(void) {
	return IsSecureEventInputEnabled() ? 1 : 0;
}

static int oataraPasteCommandV(void) {
	if (!AXIsProcessTrusted()) {
		return 0;
	}
	CGEventSourceRef source = CGEventSourceCreate(kCGEventSourceStateHIDSystemState);
	CGEventRef down = CGEventCreateKeyboardEvent(source, (CGKeyCode)kVK_ANSI_V, true);
	CGEventRef up = CGEventCreateKeyboardEvent(source, (CGKeyCode)kVK_ANSI_V, false);
	if (source != NULL) {
		CFRelease(source);
	}
	if (down == NULL || up == NULL) {
		if (down != NULL) {
			CFRelease(down);
		}
		if (up != NULL) {
			CFRelease(up);
		}
		return 0;
	}
	CGEventSetFlags(down, kCGEventFlagMaskCommand);
	CGEventSetFlags(up, kCGEventFlagMaskCommand);
	CGEventPost(kCGHIDEventTap, down);
	CGEventPost(kCGHIDEventTap, up);
	CFRelease(down);
	CFRelease(up);
	return 1;
}
*/
import "C"

func accessibilitySupported() bool { return true }

func accessibilityGranted() bool { return C.oataraAccessibilityTrusted() != 0 }

func requestAccessibility() bool { return C.oataraPromptAccessibility() != 0 }

func openAccessibilitySettings() {
	if runtime.GOOS == "darwin" {
		_ = exec.Command("open", "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility").Start()
	}
}

func secureInputEnabled() bool { return C.oataraSecureInput() != 0 }

func pasteFocusedApp() error {
	if !accessibilityGranted() {
		return fmt.Errorf("Accessibility access is required. Allow Oatara in System Settings.")
	}
	if secureInputEnabled() {
		return fmt.Errorf("Secure input is active. Text copied to the clipboard instead.")
	}
	if C.oataraPasteCommandV() == 0 {
		return fmt.Errorf("Could not paste into the focused app. Text copied to the clipboard instead.")
	}
	return nil
}
