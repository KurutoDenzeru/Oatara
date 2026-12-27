#import <Foundation/Foundation.h>
#import <ScreenCaptureKit/ScreenCaptureKit.h>
#import <ImageIO/ImageIO.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>
#include <string.h>
#include <stdlib.h>

// Window enumeration and one-shot window screenshots for meeting
// snapshots. Mirrors the semaphore pattern in sysaudio_darwin.m.

const char *oataraListWindows(char **outJSON) {
	if (@available(macOS 14.0, *)) {
	} else {
		return strdup("Window snapshots need macOS 14 or newer");
	}
	__block const char *errMsg = NULL;
	__block char *jsonStr = NULL;
	dispatch_semaphore_t sem = dispatch_semaphore_create(0);
	[SCShareableContent getShareableContentWithCompletionHandler:^(SCShareableContent *content, NSError *error) {
		@autoreleasepool {
			if (error != nil) {
				errMsg = strdup([[NSString stringWithFormat:@"Cannot list windows (%@)", error.localizedDescription] UTF8String]);
				dispatch_semaphore_signal(sem);
				return;
			}
			NSMutableArray *arr = [NSMutableArray array];
			for (SCWindow *window in content.windows) {
				if (window.windowLayer != 0) {
					continue;
				}
				SCRunningApplication *app = window.owningApplication;
				[arr addObject:@{
					@"id": @(window.windowID),
					@"title": window.title ?: @"",
					@"app": app.applicationName ?: @"",
					@"bundleId": app.bundleIdentifier ?: @"",
					@"width": @(window.frame.size.width),
					@"height": @(window.frame.size.height),
				}];
			}
			NSError *jsonError = nil;
			NSData *data = [NSJSONSerialization dataWithJSONObject:arr options:0 error:&jsonError];
			if (jsonError != nil || data == nil) {
				errMsg = strdup("Cannot encode window list");
			} else {
				NSString *json = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
				jsonStr = strdup([json UTF8String]);
			}
			dispatch_semaphore_signal(sem);
		}
	}];
	dispatch_semaphore_wait(sem, DISPATCH_TIME_FOREVER);
	if (outJSON != NULL) {
		*outJSON = jsonStr;
	}
	return errMsg;
}

const char *oataraCaptureWindow(unsigned int windowID, int maxWidth, unsigned char **outPNG, size_t *outLen) {
	if (@available(macOS 14.0, *)) {
	} else {
		return strdup("Window snapshots need macOS 14 or newer");
	}
	__block const char *errMsg = NULL;
	dispatch_semaphore_t sem = dispatch_semaphore_create(0);
	[SCShareableContent getShareableContentWithCompletionHandler:^(SCShareableContent *content, NSError *error) {
		@autoreleasepool {
			if (error != nil) {
				errMsg = strdup([[NSString stringWithFormat:@"Cannot list windows (%@)", error.localizedDescription] UTF8String]);
				dispatch_semaphore_signal(sem);
				return;
			}
			SCWindow *target = nil;
			for (SCWindow *window in content.windows) {
				if (window.windowID == windowID) {
					target = window;
					break;
				}
			}
			if (target == nil) {
				errMsg = strdup("That window closed");
				dispatch_semaphore_signal(sem);
				return;
			}
			SCContentFilter *filter = [[SCContentFilter alloc] initWithDesktopIndependentWindow:target];
			SCStreamConfiguration *config = [[SCStreamConfiguration alloc] init];
			double width = target.frame.size.width;
			double height = target.frame.size.height;
			if (width > maxWidth && width > 0) {
				config.width = (NSUInteger)lround((double)maxWidth);
				config.height = (NSUInteger)lround(height * (double)maxWidth / width);
			} else {
				config.width = (NSUInteger)lround(width);
				config.height = (NSUInteger)lround(height);
			}
			if (@available(macOS 14.0, *)) {
				[SCScreenshotManager captureImageWithFilter:filter
					configuration:config
					completionHandler:^(CGImageRef image, NSError *capError) {
					@autoreleasepool {
						if (capError != nil || image == NULL) {
							NSString *seq;
							if (capError != nil) {
								seq = capError.localizedDescription;
							} else {
								seq = @"empty image";
							}
							errMsg = strdup([[NSString stringWithFormat:@"Screenshot failed (%@)", seq] UTF8String]);
							dispatch_semaphore_signal(sem);
							return;
						}
						NSMutableData *data = [NSMutableData data];
						CGImageDestinationRef dest = CGImageDestinationCreateWithData((__bridge CFMutableDataRef)data, (__bridge CFStringRef)UTTypePNG.identifier, 1, NULL);
						if (dest == NULL) {
							errMsg = strdup("Cannot encode screenshot");
							dispatch_semaphore_signal(sem);
							return;
						}
						CGImageDestinationAddImage(dest, image, NULL);
						CGImageDestinationFinalize(dest);
						CFRelease(dest);
						*outPNG = (unsigned char *)malloc(data.length);
						memcpy(*outPNG, data.bytes, data.length);
						*outLen = data.length;
						dispatch_semaphore_signal(sem);
					}
				}];
			} else {
				errMsg = strdup("Window snapshots need macOS 14 or newer");
				dispatch_semaphore_signal(sem);
			}
		}
	}];
	dispatch_semaphore_wait(sem, DISPATCH_TIME_FOREVER);
	return errMsg;
}
