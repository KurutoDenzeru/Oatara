//go:build darwin

package osintegrate

/*
#cgo LDFLAGS: -framework Foundation -framework PDFKit -framework Vision
#import <Foundation/Foundation.h>
#import <PDFKit/PDFKit.h>
#import <Vision/Vision.h>
#include <stdlib.h>
#include <string.h>

static const char *oataraPDFText(const void *bytes, size_t length) {
	@autoreleasepool {
		NSData *data = [NSData dataWithBytes:bytes length:length];
		PDFDocument *doc = [[PDFDocument alloc] initWithData:data];
		if (doc == nil) return strdup("");
		NSString *text = doc.string ?: @"";
		return strdup([text UTF8String]);
	}
}

static const char *oataraImageText(const void *bytes, size_t length) {
	@autoreleasepool {
		NSData *data = [NSData dataWithBytes:bytes length:length];
		VNImageRequestHandler *handler = [[VNImageRequestHandler alloc] initWithData:data options:@{}];
		VNRecognizeTextRequest *request = [[VNRecognizeTextRequest alloc] init];
		request.recognitionLevel = VNRequestTextRecognitionLevelAccurate;
		request.usesLanguageCorrection = YES;
		NSError *error = nil;
		[handler performRequests:@[request] error:&error];
		NSMutableArray<NSString *> *lines = [NSMutableArray array];
		for (VNRecognizedTextObservation *observation in request.results) {
			VNRecognizedText *candidate = [[observation topCandidates:1] firstObject];
			if (candidate.string.length > 0) {
				[lines addObject:candidate.string];
			}
		}
		NSString *text = [lines componentsJoinedByString:@"\n"];
		return strdup([text UTF8String]);
	}
}
*/
import "C"

import (
	"fmt"
	"unsafe"
)

// ExtractPDFText extracts plain text from PDF data using PDFKit.
func ExtractPDFText(data []byte) (string, error) {
	if len(data) == 0 {
		return "", fmt.Errorf("empty PDF")
	}
	raw := C.oataraPDFText(unsafe.Pointer(&data[0]), C.size_t(len(data)))
	if raw == nil {
		return "", fmt.Errorf("could not read PDF")
	}
	defer C.free(unsafe.Pointer(raw))
	return C.GoString(raw), nil
}

// OCRImageText extracts text from image data using Vision.
func OCRImageText(data []byte) (string, error) {
	if len(data) == 0 {
		return "", fmt.Errorf("empty image")
	}
	raw := C.oataraImageText(unsafe.Pointer(&data[0]), C.size_t(len(data)))
	if raw == nil {
		return "", fmt.Errorf("could not read image")
	}
	defer C.free(unsafe.Pointer(raw))
	return C.GoString(raw), nil
}
