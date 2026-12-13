//go:build darwin

package osintegrate

/*
#cgo CFLAGS: -x objective-c -fobjc-arc
#cgo LDFLAGS: -framework AppKit -framework Foundation
#import <AppKit/AppKit.h>
#include <stdlib.h>

@interface MuesliDockProgressView : NSView
@property double fraction;
@end

@implementation MuesliDockProgressView
- (void)drawRect:(NSRect)dirtyRect {
	[super drawRect:dirtyRect];
	NSRect bounds = self.bounds;
	[[NSColor controlColor] setFill];
	NSRectFill(bounds);
	if (self.fraction < 0) return;
	double width = bounds.size.width - 16;
	double filled = width * self.fraction;
	NSRect track = NSMakeRect(8, bounds.size.height / 2 - 4, width, 8);
	NSRect fill = NSMakeRect(8, bounds.size.height / 2 - 4, filled, 8);
	[[NSColor separatorColor] setFill];
	[[NSBezierPath bezierPathWithRoundedRect:track xRadius:4 yRadius:4] fill];
	[[NSColor controlAccentColor] setFill];
	[[NSBezierPath bezierPathWithRoundedRect:fill xRadius:4 yRadius:4] fill];
}
@end

static MuesliDockProgressView *muesliProgressView = nil;

static void muesliDockProgress(double fraction) {
	@autoreleasepool {
		NSDockTile *tile = [NSApp dockTile];
		if (tile == nil) return;
		if (muesliProgressView == nil) {
			muesliProgressView = [[MuesliDockProgressView alloc] initWithFrame:NSMakeRect(0, 0, tile.size.width, tile.size.height)];
			muesliProgressView.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
		}
		if (fraction < 0) {
			if (tile.contentView == muesliProgressView) {
				tile.contentView = nil;
			}
		} else {
			muesliProgressView.fraction = fraction;
			if (muesliProgressView.frame.size.width != tile.size.width || muesliProgressView.frame.size.height != tile.size.height) {
				muesliProgressView.frame = NSMakeRect(0, 0, tile.size.width, tile.size.height);
			}
			tile.contentView = muesliProgressView;
		}
		[tile display];
	}
}

static void muesliDockBadge(const char *label) {
	@autoreleasepool {
		NSDockTile *tile = [NSApp dockTile];
		if (tile == nil) return;
		NSString *value = [NSString stringWithUTF8String:label];
		if (value.length == 0) {
			tile.badgeLabel = nil;
		} else {
			tile.badgeLabel = value;
		}
		[tile display];
	}
}
*/
import "C"
import (
	"strconv"
	"unsafe"
)

// SetDockProgress sets the macOS Dock progress bar. Values below 0 or
// above 1 clamp. A value of -1 clears the bar.
func SetDockProgress(fraction float64) {
	if fraction < 0 {
		fraction = -1
	}
	if fraction > 1 {
		fraction = 1
	}
	C.muesliDockProgress(C.double(fraction))
}

// SetDockBadge sets the macOS Dock badge label. Empty clears it.
func SetDockBadge(label string) {
	cLabel := C.CString(label)
	defer C.free(unsafe.Pointer(cLabel))
	C.muesliDockBadge(cLabel)
}

// SetDockBadgeCount sets the Dock badge to a count. Zero clears it.
func SetDockBadgeCount(count int) {
	if count <= 0 {
		SetDockBadge("")
		return
	}
	SetDockBadge(strconv.Itoa(count))
}
