// Standalone harness built by the Studio tests. GameController snapshots
// provide real pollable inputs. A counting engine and player let the test
// force resets and late callbacks without vibrating the user's controllers.
#import "gamepad_macos.m"
#include <assert.h>

static int started, stopped, updates, engines, players;

@interface TestPlayer : NSObject
@property (nonatomic) BOOL loopEnabled;
@end
@implementation TestPlayer
- (id)init { if ((self = [super init])) ++players; return self; }
- (BOOL)startAtTime:(double)t error:(NSError **)err {
    (void)t; (void)err; assert(self.loopEnabled); started++; return YES;
}
- (BOOL)sendParameters:(NSArray *)parameters atTime:(double)t error:(NSError **)err {
    (void)t; (void)err; assert(parameters.count == 2); updates++; return YES;
}
- (BOOL)stopAtTime:(double)t error:(NSError **)err {
    (void)t; (void)err; stopped++; return YES;
}
- (void)dealloc { --players; [super dealloc]; }
@end

@interface TestEngine : NSObject
@property (nonatomic) BOOL autoShutdownEnabled, playsHapticsOnly;
@property (copy) CHHapticEngineResetHandler resetHandler;
@property (copy) CHHapticEngineStoppedHandler stoppedHandler;
@end
@implementation TestEngine
- (id)init { if ((self = [super init])) ++engines; return self; }
- (BOOL)startAndReturnError:(NSError **)err { (void)err; return YES; }
- (id)createAdvancedPlayerWithPattern:(CHHapticPattern *)p error:(NSError **)err {
    (void)err; assert(p.duration > 0); return [[[TestPlayer alloc] init] autorelease];
}
- (void)stopWithCompletionHandler:(CHHapticCompletionHandler)handler { (void)handler; }
- (void)dealloc { --engines; [_resetHandler release]; [_stoppedHandler release]; [super dealloc]; }
@end

@interface TestPad : NSObject
@end
@implementation TestPad
- (id)extendedGamepad { return self; }
- (id)haptics { return self; }
- (NSSet *)supportedLocalities { return [NSSet setWithObject:GCHapticsLocalityHandles]; }
- (id)createEngineWithLocality:(GCHapticsLocality)locality {
    assert([locality isEqualToString:GCHapticsLocalityHandles]);
    return [[[TestEngine alloc] init] autorelease];
}
@end

int main(void) {
    @autoreleasepool {
        BcGamepadCtx *ctx = calloc(1, sizeof *ctx);
        uint64_t handle = (uint64_t)(uintptr_t)ctx;
        GCController *a = [GCController controllerWithExtendedGamepad];
        GCController *b = [GCController controllerWithExtendedGamepad];
        GCController *c = [GCController controllerWithExtendedGamepad];
        GCController *d = [GCController controllerWithExtendedGamepad];
        GCController *e = [GCController controllerWithExtendedGamepad];
        GCController *micro = [GCController controllerWithMicroGamepad];
        assert(assign_slots(ctx, @[a, micro, b, c, d, e]) == 4);
        assert(ctx->slots[0].controller == a && ctx->slots[3].controller == d);
        assert(assign_slots(ctx, @[d, a, c]) == 3);
        assert(!bc_gamepad_connected(handle, 1) && bc_gamepad_connected(handle, 3));
        assert(!bc_gamepad_connected(handle, 4));
        assert(assign_slots(ctx, @[c, e, a, d]) == 4);
        assert(ctx->slots[1].controller == e && ctx->slots[2].controller == c);
        [d.extendedGamepad.buttonA setValue:1];
        uint16_t buttons = 0;
        assert(bc_gamepad_poll_port(handle, 3, &buttons, NULL, NULL, NULL, NULL));
        assert(buttons == 0xFFFB);
        bc_gamepad_rumble(handle, 1, .3, .6, 1);
        assert(!ctx->slots[1].player);
        GCController *test = (GCController *)[[[TestPad alloc] init] autorelease];
        assert(assign_slots(ctx, @[test]) == 1);
        bc_gamepad_rumble(handle, 0, .3, .6, 1);
        bc_gamepad_rumble(handle, 0, .3, .6, 1);
        bc_gamepad_rumble(handle, 0, .4, .6, 1);
        assert(started == 1 && updates == 2);
        CHHapticEngineResetHandler lateReset = [ctx->slots[0].engine.resetHandler copy];
        lateReset();
        bc_gamepad_rumble(handle, 0, .4, .6, 1);
        assert(started == 2 && stopped == 1);
        ctx->slots[0].engine.stoppedHandler(CHHapticEngineStoppedReasonIdleTimeout);
        bc_gamepad_rumble(handle, 0, .4, .6, 1);
        assert(started == 3 && stopped == 2);
        bc_gamepad_rumble(handle, 0, 0, 0, 0);
        assert(stopped == 3 && !ctx->slots[0].playing);
        bc_gamepad_rumble(handle, 0, .4, .6, 1);
        assert(assign_slots(ctx, @[]) == 0);
        assert(stopped == 4 && players == 0 && engines == 0);
        assert(assign_slots(ctx, @[test]) == 1);
        bc_gamepad_rumble(handle, 0, .4, .6, 1);
        bc_gamepad_close(handle);
        lateReset();
        [lateReset release];
        assert(stopped == 5 && players == 0 && engines == 0);
        puts("PASS snapshots, slot stability, input, envelopes, callbacks, disconnect and shutdown");
    }
}
