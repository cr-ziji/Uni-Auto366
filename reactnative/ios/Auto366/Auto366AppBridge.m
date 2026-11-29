//
// Auto366AppBridge.m
//
// Objective-C bridge for the Swift `Auto366App` module (picture-in-picture
// and app launching). Kept in sync with the `@objc(...)` annotations in
// `Auto366App.swift`.
//

#import <React/RCTBridgeModule.h>

@interface RCT_EXTERN_MODULE(Auto366App, NSObject)

RCT_EXTERN_METHOD(appendLog:(NSString *)level
                  text:(NSString *)text
                  dark:(BOOL)dark)

RCT_EXTERN_METHOD(clearLogs)

RCT_EXTERN_METHOD(enterPip:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(exitPip:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(isPipSupported:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(isInPip:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(launchApp:(nullable NSString *)packageName
                  url:(nullable NSString *)url
                  pictureInPicture:(BOOL)pictureInPicture
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)

@end
