//go:build darwin

package osintegrate

/*
#cgo LDFLAGS: -framework CoreAudio -framework CoreFoundation
#import <CoreAudio/CoreAudio.h>
#include <stdint.h>

static unsigned int oataraDefaultOutput(void) {
	AudioObjectPropertyAddress addr = {
		kAudioHardwarePropertyDefaultOutputDevice,
		kAudioObjectPropertyScopeGlobal,
		kAudioObjectPropertyElementMain
	};
	AudioDeviceID dev = kAudioObjectUnknown;
	UInt32 size = sizeof(dev);
	if (AudioObjectGetPropertyData(kAudioObjectSystemObject, &addr, 0, NULL, &size, &dev) != noErr) {
		return 0;
	}
	return (unsigned int)dev;
}

static int oataraOutputRunning(unsigned int dev) {
	AudioObjectPropertyAddress addr = {
		kAudioDevicePropertyDeviceIsRunningSomewhere,
		kAudioObjectPropertyScopeGlobal,
		kAudioObjectPropertyElementMain
	};
	UInt32 running = 0;
	UInt32 size = sizeof(running);
	if (AudioObjectGetPropertyData((AudioDeviceID)dev, &addr, 0, NULL, &size, &running) != noErr) {
		return 0;
	}
	return running != 0;
}

static int oataraGetVolume(unsigned int dev, unsigned int element, float *value) {
	AudioObjectPropertyAddress addr = {
		kAudioDevicePropertyVolumeScalar,
		kAudioDevicePropertyScopeOutput,
		element
	};
	UInt32 size = sizeof(float);
	if (AudioObjectHasProperty((AudioDeviceID)dev, &addr) == false) return 0;
	return AudioObjectGetPropertyData((AudioDeviceID)dev, &addr, 0, NULL, &size, value) == noErr;
}

static int oataraSetVolume(unsigned int dev, unsigned int element, float value) {
	AudioObjectPropertyAddress addr = {
		kAudioDevicePropertyVolumeScalar,
		kAudioDevicePropertyScopeOutput,
		element
	};
	UInt32 size = sizeof(float);
	return AudioObjectSetPropertyData((AudioDeviceID)dev, &addr, 0, NULL, size, &value) == noErr;
}

static int oataraGetMute(unsigned int dev, unsigned int element, unsigned int *value) {
	AudioObjectPropertyAddress addr = {
		kAudioDevicePropertyMute,
		kAudioDevicePropertyScopeOutput,
		element
	};
	UInt32 size = sizeof(UInt32);
	if (AudioObjectHasProperty((AudioDeviceID)dev, &addr) == false) return 0;
	return AudioObjectGetPropertyData((AudioDeviceID)dev, &addr, 0, NULL, &size, value) == noErr;
}
*/
import "C"

import "sync"

// DuckOutput lowers the default output volume while dictation runs. The
// returned function restores the previous volume and is safe to call twice.
func DuckOutput() func() {
	dev := C.oataraDefaultOutput()
	if dev == 0 || C.oataraOutputRunning(dev) == 0 {
		return func() {}
	}
	type setting struct {
		element C.uint
		volume  C.float
		changed bool
	}
	var settings []setting
	elements := []C.uint{1, 2}
	var master C.float
	if C.oataraGetVolume(dev, 0, &master) != 0 {
		elements = []C.uint{0}
	}
	for _, element := range elements {
		var volume C.float
		if C.oataraGetVolume(dev, element, &volume) == 0 {
			continue
		}
		var mute C.uint
		if C.oataraGetMute(dev, element, &mute) != 0 && mute != 0 {
			continue
		}
		target := C.float(float32(volume) * 0.25)
		if target < volume && C.oataraSetVolume(dev, element, target) != 0 {
			settings = append(settings, setting{element: element, volume: volume, changed: true})
		}
	}
	var once sync.Once
	return func() {
		once.Do(func() {
			for _, item := range settings {
				if item.changed {
					C.oataraSetVolume(dev, item.element, item.volume)
				}
			}
		})
	}
}
