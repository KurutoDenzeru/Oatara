//go:build darwin

package osintegrate

/*
#cgo CFLAGS: -x objective-c -fobjc-arc
#cgo LDFLAGS: -framework AppKit -framework CoreGraphics -framework Foundation
#import <AppKit/AppKit.h>
#import <CoreGraphics/CoreGraphics.h>
#import <Foundation/Foundation.h>
#include <stdlib.h>
#include <string.h>

static const char *oataraFocusContextJSON(void) {
	@autoreleasepool {
		NSRunningApplication *front = [[NSWorkspace sharedWorkspace] frontmostApplication];
		NSString *app = front.localizedName ?: @"";
		NSString *bundle = front.bundleIdentifier ?: @"";
		NSString *title = @"";
		pid_t pid = front.processIdentifier;
		CFArrayRef windows = CGWindowListCopyWindowInfo(kCGWindowListOptionOnScreenOnly, kCGNullWindowID);
		if (windows != NULL) {
			CFIndex count = CFArrayGetCount(windows);
			for (CFIndex i = 0; i < count; i++) {
				NSDictionary *entry = (__bridge NSDictionary *)CFArrayGetValueAtIndex(windows, i);
				NSNumber *owner = entry[(id)kCGWindowOwnerPID];
				if (owner == nil || owner.intValue != pid) continue;
				id name = entry[(id)kCGWindowName];
				if ([name isKindOfClass:[NSString class]] && [(NSString *)name length] > 0) {
					title = (NSString *)name;
					break;
				}
			}
			CFRelease(windows);
		}
		NSDictionary *out = @{@"app": app, @"bundleId": bundle, @"window": title};
		NSError *error = nil;
		NSData *data = [NSJSONSerialization dataWithJSONObject:out options:0 error:&error];
		if (data == nil) return strdup("{}");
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

// ActiveFocusContext returns the frontmost app and window title.
func ActiveFocusContext() FocusContext {
	raw := C.oataraFocusContextJSON()
	defer C.free(unsafe.Pointer(raw))
	var ctx FocusContext
	if err := json.Unmarshal([]byte(C.GoString(raw)), &ctx); err != nil {
		return FocusContext{}
	}
	return ctx
}
