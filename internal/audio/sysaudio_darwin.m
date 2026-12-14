#import <ScreenCaptureKit/ScreenCaptureKit.h>
#import <CoreMedia/CoreMedia.h>
#import <CoreAudio/CoreAudioTypes.h>
#import <Foundation/Foundation.h>
#include <stdlib.h>
#include <string.h>
#include <dispatch/dispatch.h>
@class OataraAudioHandler;

// goAudioCallback copies the buffer, then frees it. Ownership moves to Go.
extern void goAudioCallback(float *mono, int count);
const char *oataraStartCapture(void);
static SCStream *oataraStream;
static OataraAudioHandler *oataraHandler;
static BOOL oataraWantsStop = NO;
extern void goSystemStreamStopped(const char *msg);

@interface OataraAudioHandler : NSObject <SCStreamOutput, SCStreamDelegate>
@end

@implementation OataraAudioHandler
- (void)stream:(SCStream *)stream didOutputSampleBuffer:(CMSampleBufferRef)sampleBuffer ofType:(SCStreamOutputType)type {
	if (type != SCStreamOutputTypeAudio) return;
	CMFormatDescriptionRef format = CMSampleBufferGetFormatDescription(sampleBuffer);
	if (format == NULL) return;
	const AudioStreamBasicDescription *asbd = CMAudioFormatDescriptionGetStreamBasicDescription(format);
	if (asbd == NULL || asbd->mBitsPerChannel != 32) return;

	size_t sizeNeeded = 0;
	CMSampleBufferGetAudioBufferListWithRetainedBlockBuffer(sampleBuffer, &sizeNeeded, NULL, 0, NULL, NULL, 0, NULL);
	if (sizeNeeded == 0) return;
	AudioBufferList *buffers = (AudioBufferList *)malloc(sizeNeeded);
	if (buffers == NULL) return;
	CMBlockBufferRef retained = NULL;
	OSStatus status = CMSampleBufferGetAudioBufferListWithRetainedBlockBuffer(
		sampleBuffer, NULL, buffers, sizeNeeded, NULL, NULL,
		kCMSampleBufferFlag_AudioBufferList_Assure16ByteAlignment, &retained);
	if (status != noErr) { free(buffers); return; }
	UInt32 numBuffers = buffers->mNumberBuffers;
	if (numBuffers == 0) { free(buffers); if (retained) CFRelease(retained); return; }

	// Frame count: bytes per buffer divided by bytes per sample frame in
	// that buffer. Planar stereo has one mono buffer per channel;
	// interleaved has one buffer with mChannelsPerFrame frames.
	size_t frameBytes;
	if (numBuffers == 1) {
		frameBytes = (asbd->mBytesPerPacket > 0 && asbd->mFramesPerPacket > 0)
			? (asbd->mBytesPerPacket / asbd->mFramesPerPacket)
			: (sizeof(float) * (asbd->mChannelsPerFrame > 0 ? asbd->mChannelsPerFrame : 1));
	} else {
		frameBytes = sizeof(float);
	}
	if (frameBytes == 0) { free(buffers); if (retained) CFRelease(retained); return; }

	NSUInteger frames = buffers->mBuffers[0].mDataByteSize / frameBytes;
	for (UInt32 i = 1; i < numBuffers; i++) {
		NSUInteger f = buffers->mBuffers[i].mDataByteSize / frameBytes;
		if (f < frames) frames = f;
	}
	if (frames == 0) { free(buffers); if (retained) CFRelease(retained); return; }

	float *mono = (float *)malloc(sizeof(float) * frames);
	if (mono == NULL) { free(buffers); if (retained) CFRelease(retained); return; }
	for (NSUInteger i = 0; i < frames; i++) {
		float sum = 0;
		for (UInt32 b = 0; b < numBuffers; b++) {
			const float *samples = (const float *)buffers->mBuffers[b].mData;
			if (numBuffers == 1) {
				UInt32 channels = asbd->mChannelsPerFrame > 0 ? asbd->mChannelsPerFrame : 1;
				for (UInt32 c = 0; c < channels; c++) {
					sum += samples[i * channels + c];
				}
				sum /= (float)channels;
			} else {
				sum += samples[i];
			}
		}
		if (numBuffers > 1) sum /= (float)numBuffers;
		mono[i] = sum;
	}
	free(buffers);
	if (retained) CFRelease(retained);
	goAudioCallback(mono, (int)frames);
}

- (void)stream:(SCStream *)stream didStopWithError:(NSError *)error {
	if (oataraWantsStop) return;
	const char *msg = strdup([[NSString stringWithFormat:@"System audio stream stopped (%@). Restarting capture.", error.localizedDescription] UTF8String]);
	goSystemStreamStopped(msg);
	dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.5 * NSEC_PER_SEC)), dispatch_get_global_queue(QOS_CLASS_DEFAULT, 0), ^{
		if (!oataraWantsStop) {
			oataraStartCapture();
		}
	});
}
@end


const char *oataraStartCapture(void) {
	oataraWantsStop = NO;
	if (@available(macOS 13.0, *)) {
		// fall through to the guarded body below
	} else {
		return strdup("System audio capture needs macOS 13 or newer");
	}
	__block const char *errMsg = NULL;
	dispatch_semaphore_t sem = dispatch_semaphore_create(0);
	[SCShareableContent getShareableContentWithCompletionHandler:^(SCShareableContent *content, NSError *error) {
		@autoreleasepool {
			if (error != nil) {
				errMsg = strdup([[NSString stringWithFormat:@"Screen Recording permission is required for system audio (%@)", error.localizedDescription] UTF8String]);
				dispatch_semaphore_signal(sem);
				return;
			}
			if (content.displays.count == 0) {
				errMsg = strdup("No display available for audio capture");
				dispatch_semaphore_signal(sem);
				return;
			}
			SCDisplay *display = content.displays.firstObject;
			SCContentFilter *filter = [[SCContentFilter alloc] initWithDisplay:display excludingWindows:@[]];
			SCStreamConfiguration *config = [[SCStreamConfiguration alloc] init];
			config.capturesAudio = YES;
			if (@available(macOS 14.4, *)) {
				config.excludesCurrentProcessAudio = YES;
			}
			config.sampleRate = 48000;
			config.channelCount = 2;
			config.width = 2;
			config.height = 2;

			oataraHandler = [[OataraAudioHandler alloc] init];
			oataraStream = [[SCStream alloc] initWithFilter:filter configuration:config delegate:oataraHandler];
			dispatch_queue_t queue = dispatch_queue_create("com.oatara.sysaudio", DISPATCH_QUEUE_CONCURRENT);
			NSError *addError = nil;
			if (![oataraStream addStreamOutput:oataraHandler type:SCStreamOutputTypeAudio sampleHandlerQueue:queue error:&addError]) {
				errMsg = strdup([[NSString stringWithFormat:@"Cannot attach audio handler: %@", addError.localizedDescription] UTF8String]);
				dispatch_semaphore_signal(sem);
				return;
			}
			[oataraStream startCaptureWithCompletionHandler:^(NSError *startError) {
				if (startError != nil) {
					errMsg = strdup([[NSString stringWithFormat:@"Screen Recording permission is required for system audio (%@)", startError.localizedDescription] UTF8String]);
				}
				dispatch_semaphore_signal(sem);
			}];
		}
	}];
	dispatch_semaphore_wait(sem, DISPATCH_TIME_FOREVER);
	// ARC manages the semaphore; an explicit release is forbidden.
	return errMsg;
}

void oataraStopCapture(void) {
	oataraWantsStop = YES;
	if (oataraStream != nil) {
		[oataraStream stopCaptureWithCompletionHandler:nil];
		oataraStream = nil;
	}
	oataraHandler = nil;
}
