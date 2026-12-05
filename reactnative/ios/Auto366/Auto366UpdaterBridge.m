//
// Auto366UpdaterBridge.m
//
// Objective-C bridge for the Swift `Auto366Updater` module. React Native's legacy
// module registry discovers Objective-C classes, so a Swift module has to be
// declared with `RCT_EXTERN_MODULE` and every exported method has to be listed
// with `RCT_EXTERN_METHOD`.
//
// Keep the selectors in sync with the `@objc(...)` annotations in
// `Auto366Updater.swift`.
//

#import <React/RCTBridgeModule.h>
#import <React/RCTEventEmitter.h>

@interface RCT_EXTERN_MODULE(Auto366Updater, RCTEventEmitter)

RCT_EXTERN_METHOD(checkForUpdates:(NSString *)owner
                  repo:(NSString *)repo
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(downloadUpdate:(NSString *)url
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(installUpdate:(NSString *)filePath
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)

@end
