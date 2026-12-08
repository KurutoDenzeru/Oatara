#import <React/RCTBridgeModule.h>
#import <React/RCTEventEmitter.h>

@interface RCT_EXTERN_MODULE(MuesliShell, RCTEventEmitter)

RCT_EXTERN_METHOD(openSection:(NSString *)section)
RCT_EXTERN_METHOD(openSettings)
RCT_EXTERN_METHOD(currentSection:(RCTPromiseResolveBlock)resolve
                  reject:(RCTPromiseRejectBlock)reject)

@end
