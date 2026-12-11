//go:build darwin

package osintegrate

/*
#cgo CFLAGS: -x objective-c -fobjc-arc
#cgo LDFLAGS: -framework UserNotifications -framework Foundation -Wl,-sectcreate,__TEXT,__info_plist,${SRCDIR}/../../build/darwin/Info.plist
#import <Foundation/Foundation.h>
#import <UserNotifications/UserNotifications.h>
#include <stdlib.h>

static void muesliNotify(const char *title, const char *body) {
	@autoreleasepool {
		// The __info_plist section embedded at link time gives even bare
		// binaries a bundle identity. UNUserNotificationCenter aborts the
		// process without one instead of returning an error, so skip
		// delivery when no identity exists anyway.
		NSString *bundleID = [NSBundle mainBundle].bundleIdentifier;
		if (bundleID == nil || bundleID.length == 0) return;
		@try {
			UNUserNotificationCenter *center = [UNUserNotificationCenter currentNotificationCenter];
			[center requestAuthorizationWithOptions:(UNAuthorizationOptionAlert | UNAuthorizationOptionSound)
				completionHandler:^(BOOL granted, NSError *error) {}];
			UNMutableNotificationContent *content = [[UNMutableNotificationContent alloc] init];
			content.title = [NSString stringWithUTF8String:title];
			content.body = [NSString stringWithUTF8String:body];
			content.sound = [UNNotificationSound defaultSound];
			NSString *identifier = [NSString stringWithFormat:@"muesli-%f", [[NSDate date] timeIntervalSince1970]];
			UNNotificationRequest *request = [UNNotificationRequest requestWithIdentifier:identifier content:content trigger:nil];
			[center addNotificationRequest:request withCompletionHandler:^(NSError *error) {}];
		} @catch (NSException *exception) {
			// Delivery failure stays silent, same as the Rust helper.
		}
	}
}
*/
import "C"
import "unsafe"

func notifyDarwin(title, body string) {
	cTitle := C.CString(title)
	defer C.free(unsafe.Pointer(cTitle))
	cBody := C.CString(body)
	defer C.free(unsafe.Pointer(cBody))
	C.muesliNotify(cTitle, cBody)
}

func notifySystem(title, body string) {
	notifyDarwin(title, body)
}
