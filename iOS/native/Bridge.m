#import <React/RCTBridgeModule.h>
@interface RCT_EXTERN_MODULE(OrbitPhone, NSObject)
RCT_EXTERN_METHOD(call:(NSString *)action args:(NSDictionary *)args resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject)
@end
