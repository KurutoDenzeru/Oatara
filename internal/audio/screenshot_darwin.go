//go:build darwin

package audio

/*
#cgo CFLAGS: -x objective-c -fobjc-arc
#cgo LDFLAGS: -framework ScreenCaptureKit -framework ImageIO -framework UniformTypeIdentifiers -framework CoreGraphics -framework Foundation
#include <stdlib.h>
#include <string.h>

// Implemented in screenshot_darwin.m.
const char *oataraListWindows(char **outJSON);
const char *oataraCaptureWindow(unsigned int windowID, int maxWidth, unsigned char **outPNG, size_t *outLen);
*/
import "C"

import (
	"encoding/json"
	"fmt"
	"unsafe"
)

// SharedWindow is one capturable user window from ScreenCaptureKit.
type SharedWindow struct {
	ID       uint32  `json:"id"`
	Title    string  `json:"title"`
	AppName  string  `json:"app"`
	BundleID string  `json:"bundleId"`
	Width    float64 `json:"width"`
	Height   float64 `json:"height"`
}

func cStringFree(ptr *C.char) string {
	if ptr == nil {
		return ""
	}
	text := C.GoString(ptr)
	C.free(unsafe.Pointer(ptr))
	return text
}

// ListSharedWindows enumerates regular-layer windows from other apps.
func ListSharedWindows() ([]SharedWindow, error) {
	var jsonPtr *C.char
	errPtr := C.oataraListWindows(&jsonPtr)
	if errPtr != nil {
		return nil, fmt.Errorf("%s", cStringFree(errPtr))
	}
	defer func() {
		if jsonPtr != nil {
			C.free(unsafe.Pointer(jsonPtr))
		}
	}()
	if jsonPtr == nil {
		return nil, fmt.Errorf("window list unavailable")
	}
	var windows []SharedWindow
	if err := json.Unmarshal([]byte(C.GoString(jsonPtr)), &windows); err != nil {
		return nil, fmt.Errorf("decode window list: %w", err)
	}
	return windows, nil
}

// CaptureWindowPNG screenshots one window scaled to maxWidth pixels.
func CaptureWindowPNG(windowID uint32, maxWidth int) ([]byte, error) {
	var pngPtr *C.uchar
	var length C.size_t
	errPtr := C.oataraCaptureWindow(C.uint(windowID), C.int(maxWidth), &pngPtr, &length)
	if errPtr != nil {
		return nil, fmt.Errorf("%s", cStringFree(errPtr))
	}
	if pngPtr == nil {
		return nil, fmt.Errorf("empty screenshot")
	}
	defer C.free(unsafe.Pointer(pngPtr))
	return C.GoBytes(unsafe.Pointer(pngPtr), C.int(length)), nil
}
