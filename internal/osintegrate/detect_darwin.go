//go:build darwin

package osintegrate

/*
#cgo CFLAGS: -x objective-c -fobjc-arc
#cgo LDFLAGS: -framework CoreGraphics -framework Foundation
#import <CoreGraphics/CoreGraphics.h>
#import <Foundation/Foundation.h>
#include <stdlib.h>
#include <string.h>

static const char *oataraWindowListJSON(void) {
	@autoreleasepool {
		CFArrayRef windows = CGWindowListCopyWindowInfo(kCGWindowListOptionOnScreenOnly, kCGNullWindowID);
		if (windows == NULL) return strdup("[]");
		NSMutableArray *out = [NSMutableArray array];
		CFIndex count = CFArrayGetCount(windows);
		for (CFIndex i = 0; i < count; i++) {
			CFDictionaryRef entry = (CFDictionaryRef)CFArrayGetValueAtIndex(windows, i);
			if (entry == NULL) continue;
			CFTypeRef owner = CFDictionaryGetValue(entry, kCGWindowOwnerName);
			CFTypeRef title = CFDictionaryGetValue(entry, kCGWindowName);
			if (owner == NULL || title == NULL) continue;
			if (CFGetTypeID(owner) != CFStringGetTypeID()) continue;
			if (CFGetTypeID(title) != CFStringGetTypeID()) continue;
			NSString *ownerString = (__bridge NSString *)owner;
			NSString *titleString = (__bridge NSString *)title;
			[out addObject:@{@"owner": ownerString, @"title": titleString}];
		}
		CFRelease(windows);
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
	"unsafe"
)

// ListWindows returns on-screen windows through Core Graphics.
func ListWindows() []WindowInfo {
	raw := C.oataraWindowListJSON()
	defer C.free(unsafe.Pointer(raw))
	var entries []struct {
		Owner string `json:"owner"`
		Title string `json:"title"`
	}
	if err := json.Unmarshal([]byte(C.GoString(raw)), &entries); err != nil {
		return []WindowInfo{}
	}
	out := make([]WindowInfo, len(entries))
	for i, entry := range entries {
		out[i] = WindowInfo{Owner: entry.Owner, Title: entry.Title}
	}
	return out
}
