// Standalone harness built by the Studio tests. GameController snapshots
// provide real pollable inputs. A counting engine and player let the test
// force resets and late callbacks without vibrating the user's controllers.
#import "gamepad_macos.m"
#include <assert.h>

static int started, stopped, updates, engines, players, opened;
static BOOL broken_engine, broken_player;
static float strength, tone;

@interface TestPlayer : NSObject
@property (nonatomic) BOOL loopEnabled;
@end
@implementation TestPlayer
- (id)init { if ((self = [super init])) ++players; return self; }
- (BOOL)startAtTime:(double)t error:(NSError **)err {
    (void)t; (void)err; assert(self.loopEnabled); if (broken_player) return NO; started++; return YES;
}
- (BOOL)sendParameters:(NSArray *)parameters atTime:(double)t error:(NSError **)err {
    (void)t; (void)err; assert(parameters.count == 2); updates++;
    strength = [(CHHapticDynamicParameter *)parameters[0] value];
    tone = [(CHHapticDynamicParameter *)parameters[1] value];
    return YES;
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
- (id)init { if ((self = [super init])) { ++engines; ++opened; } return self; }
- (BOOL)startAndReturnError:(NSError **)err { (void)err; return !broken_engine; }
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

// A dead haptics server must cost one attempt per second, not one per frame.
static void test_failures(void) {
    BcGamepadCtx *ctx = calloc(1, sizeof *ctx);
    uint64_t handle = (uint64_t)(uintptr_t)ctx;
    GCController *pad = (GCController *)[[[TestPad alloc] init] autorelease];
    for (int kind = 0; kind < 2; ++kind) {
        assign_slots(ctx, @[pad]);
        broken_engine = kind == 0;
        broken_player = kind == 1;
        opened = 0;
        for (int frame = 0; frame < 120; ++frame) bc_gamepad_rumble(handle, 0, .5, .5, 1);
        assert(opened == 1 && engines == 0 && players == 0);
        ctx->slots[0].retry_at = 0;
        broken_engine = broken_player = NO;
        bc_gamepad_rumble(handle, 0, .5, .5, 1);
        assert(opened == 2 && ctx->slots[0].playing);
        assign_slots(ctx, @[]);
        assert(engines == 0 && players == 0);
    }
    // A pad that comes back is a new device and may start at once.
    broken_engine = YES;
    assign_slots(ctx, @[pad]);
    bc_gamepad_rumble(handle, 0, .5, .5, 1);
    broken_engine = NO;
    assign_slots(ctx, @[]);
    assign_slots(ctx, @[pad]);
    bc_gamepad_rumble(handle, 0, .5, .5, 1);
    assert(ctx->slots[0].playing);
    bc_gamepad_close(handle);
}

static void test_ranges(void) {
    BcGamepadCtx *ctx = calloc(1, sizeof *ctx);
    uint64_t handle = (uint64_t)(uintptr_t)ctx;
    assign_slots(ctx, @[(GCController *)[[[TestPad alloc] init] autorelease]]);
    bc_gamepad_rumble(handle, 0, 8, -3, 1);
    assert(strength == 1 && tone == 0);
    bc_gamepad_rumble(handle, 0, .5, INFINITY, 1);
    assert(strength == .5f && tone == 1);
    updates = 0;
    for (int frame = 0; frame < 60; ++frame) bc_gamepad_rumble(handle, 0, .5, NAN, 1);
    assert(updates == 1 && tone == 0);
    for (int i = 0; i < 3; ++i) {
        const float silent[] = {NAN, -1, 0};
        bc_gamepad_rumble(handle, 0, .5, .5, 1);
        assert(ctx->slots[0].playing);
        bc_gamepad_rumble(handle, 0, silent[i], .5, 1);
        assert(!ctx->slots[0].playing);
    }
    bc_gamepad_rumble(handle, 4, 1, 1, 1);
    bc_gamepad_rumble(handle, UINT32_MAX, 1, 1, 1);
    bc_gamepad_rumble(0, 0, 1, 1, 1);
    bc_gamepad_close(handle);
    assert(engines == 0 && players == 0);
}

int main(void) {
    @autoreleasepool {
        test_failures();
        test_ranges();
        started = stopped = updates = 0;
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
