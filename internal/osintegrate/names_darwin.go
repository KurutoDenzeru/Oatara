//go:build darwin

package osintegrate

/*
#cgo CFLAGS: -x objective-c -fobjc-arc
#cgo LDFLAGS: -framework ApplicationServices -framework Foundation
#cgo LDFLAGS: -framework AppKit
#import <ApplicationServices/ApplicationServices.h>
#import <AppKit/AppKit.h>
#import <Foundation/Foundation.h>
#include <stdlib.h>
#include <string.h>

static void oataraHarvestText(AXUIElementRef element, NSMutableArray *out) {
	CFTypeRef role = NULL;
	if (AXUIElementCopyAttributeValue(element, kAXRoleAttribute, &role) != kAXErrorSuccess) return;
	NSString *roleString = (__bridge NSString *)role;
	BOOL wanted = [roleString isEqualToString:(NSString *)kAXStaticTextRole] ||
		[roleString isEqualToString:@"AXTitleUIElement"];
	CFRelease(role);
	if (!wanted) return;
	CFTypeRef title = NULL;
	if (AXUIElementCopyAttributeValue(element, kAXTitleAttribute, &title) == kAXErrorSuccess) {
		if (CFGetTypeID(title) == CFStringGetTypeID()) {
			[out addObject:(__bridge NSString *)title];
		}
		CFRelease(title);
	}
	CFTypeRef value = NULL;
	if (AXUIElementCopyAttributeValue(element, kAXValueAttribute, &value) == kAXErrorSuccess) {
		if (CFGetTypeID(value) == CFStringGetTypeID()) {
			[out addObject:(__bridge NSString *)value];
		}
		CFRelease(value);
	}
}

// oataraParticipantTextsJSON walks the Accessibility tree of the first
// running app whose name or bundle id contains appName and returns every
// static text and title string as a JSON array.
static const char *oataraParticipantTextsJSON(const char *appName) {
	@autoreleasepool {
		NSString *want = [NSString stringWithUTF8String:appName];
		AXUIElementRef appElement = NULL;
		for (NSRunningApplication *app in [[NSWorkspace sharedWorkspace] runningApplications]) {
			NSString *name = app.localizedName;
			NSString *bundle = app.bundleIdentifier;
			if ([name localizedCaseInsensitiveContainsString:want] ||
				[bundle localizedCaseInsensitiveContainsString:want]) {
				appElement = AXUIElementCreateApplication(app.processIdentifier);
				break;
			}
		}
		if (appElement == NULL) return strdup("[]");
		NSMutableArray *out = [NSMutableArray array];
		NSMutableArray *queue = [NSMutableArray array];
		CFArrayRef windows = NULL;
		if (AXUIElementCopyAttributeValues(appElement, kAXWindowsAttribute, 0, 8, &windows) == kAXErrorSuccess && windows != NULL) {
			NSArray *windowsArr = (__bridge NSArray *)windows;
			for (id window in windowsArr) {
				[queue addObject:window];
			}
			CFRelease(windows);
		}
		int budget = 6000;
		while ([queue count] > 0 && budget > 0) {
			budget--;
			id head = [queue firstObject];
			[queue removeObjectAtIndex:0];
			AXUIElementRef element = (AXUIElementRef)(__bridge CFTypeRef)head;
			oataraHarvestText(element, out);
			CFTypeRef children = NULL;
			if (AXUIElementCopyAttributeValue(element, kAXChildrenAttribute, &children) == kAXErrorSuccess && children != NULL) {
				NSArray *childrenArr = (__bridge NSArray *)children;
				NSUInteger count = [childrenArr count];
				if (count > 64) count = 64;
				for (NSUInteger i = 0; i < count; i++) {
					[queue addObject:childrenArr[i]];
				}
				CFRelease(children);
			}
		}
		CFRelease(appElement);
		NSError *error = nil;
		NSData *data = [NSJSONSerialization dataWithJSONObject:out options:0 error:&error];
		if (data == nil) return strdup("[]");
		NSString *json = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
		return strdup([json UTF8String]);
	}
}
*/
import "C"

import (
	"encoding/json"
	"strings"
	"unicode"
	"unsafe"
)

var participantStoplist = map[string]bool{
	"mute": true, "unmute": true, "video": true, "chat": true,
	"participants": true, "leave": true, "share": true, "stop": true,
	"record": true, "recording": true, "more": true, "reactions": true,
	"raise hand": true, "settings": true, "apps": true, "invite": true,
	"copy link": true, "you": true, "me": true, "host": true,
	"turn on": true, "turn off": true, "screen share": true,
	"view": true, "grid view": true, "speaker view": true,
	"end": true, "close": true, "search": true,
}

// ParticipantNames returns candidate participant names harvested from the
// meeting app Accessibility tree. Best effort: empty when nothing matches.
func ParticipantNames(app string) []string {
	app = strings.TrimSpace(app)
	if app == "" {
		return nil
	}
	cName := C.CString(app)
	defer C.free(unsafe.Pointer(cName))
	raw := C.oataraParticipantTextsJSON(cName)
	defer C.free(unsafe.Pointer(raw))
	var texts []string
	if err := json.Unmarshal([]byte(C.GoString(raw)), &texts); err != nil {
		return nil
	}
	out := []string{}
	seen := map[string]bool{}
	for _, text := range texts {
		name := strings.TrimSpace(text)
		if len([]rune(name)) < 2 || len([]rune(name)) > 40 {
			continue
		}
		lower := strings.ToLower(name)
		if seen[lower] || participantStoplist[lower] {
			continue
		}
		if strings.Contains(name, "@") || strings.Contains(name, "http") {
			continue
		}
		hasLetter := false
		for _, r := range name {
			if unicode.IsLetter(r) {
				hasLetter = true
				break
			}
		}
		if !hasLetter {
			continue
		}
		seen[lower] = true
		out = append(out, name)
		if len(out) >= 20 {
			break
		}
	}
	return out
}
