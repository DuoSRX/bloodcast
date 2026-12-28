// macOS GameController.framework bridge for Dreamcast Maple port input.
//
// Discovers USB and Bluetooth controllers exposing GCExtendedGamepad (Xbox,
// DualSense, DualShock 4, Switch Pro, MFi) and maps them into active-low
// Dreamcast PadState fields with a radial deadzone on the left thumbstick.

#import <CoreHaptics/CoreHaptics.h>
#import <Foundation/Foundation.h>
#import <GameController/GameController.h>
#include <math.h>
#include <stdint.h>
#include <stdlib.h>

static const float BC_STICK_DEADZONE = 0.12f;

// The window thread exclusively owns the slots. Engine callbacks may run
// after disconnection, so they retain only this independent, atomic flag.
@interface BCMotorSignal : NSObject
@property (atomic) BOOL invalid;
@end
@implementation BCMotorSignal
@end

typedef struct {
    GCController *controller;
    CHHapticEngine *engine;
    id<CHHapticAdvancedPatternPlayer> player;
    BCMotorSignal *signal;
    float intensity, frequency;
    BOOL playing;
    NSTimeInterval retry_at;
} BcSlot;

typedef struct {
    BcSlot slots[4];
} BcGamepadCtx;

static uint8_t clamp_u8(long v) {
    if (v < 0) return 0;
    if (v > 255) return 255;
    return (uint8_t)v;
}

static uint8_t trigger_u8(float value) {
    if (!(value == value) || value <= 0.0f) return 0;
    if (value >= 1.0f) return 255;
    return clamp_u8(lroundf(value * 255.0f));
}

// Core Haptics parameters run from 0 to 1. NaN becomes silence.
static float unit(float value) {
    return value > 0.0f ? fminf(value, 1.0f) : 0.0f;
}

static void map_stick(float raw_x, float raw_y, uint8_t *out_jx, uint8_t *out_jy) {
    float x = (raw_x == raw_x) ? raw_x : 0.0f;
    float y = (raw_y == raw_y) ? raw_y : 0.0f;
    float mag = sqrtf(x * x + y * y);
    if (mag <= BC_STICK_DEADZONE) {
        x = 0.0f;
        y = 0.0f;
    } else {
        float scaled = (mag - BC_STICK_DEADZONE) / (1.0f - BC_STICK_DEADZONE);
        if (scaled > 1.0f) scaled = 1.0f;
        x = (x / mag) * scaled;
        y = (y / mag) * scaled;
    }
    // Dreamcast joy_y: 0 = UP, 255 = DOWN; GameController +1.0 = UP.
    if (out_jx) *out_jx = clamp_u8(lroundf(128.0f + x * 127.0f));
    if (out_jy) *out_jy = clamp_u8(lroundf(128.0f - y * 127.0f));
}

static void close_motor(BcSlot *slot) {
    if (slot->playing) [slot->player stopAtTime:CHHapticTimeImmediate error:NULL];
    [slot->engine stopWithCompletionHandler:nil];
    [slot->player release];
    [slot->engine release];
    [slot->signal release];
    slot->engine = nil;
    slot->player = nil;
    slot->signal = nil;
    slot->playing = NO;
}

static void clear_slot(BcSlot *slot) {
    close_motor(slot);
    [slot->controller release];
    slot->controller = nil;
    slot->retry_at = 0;
}

// Reconcile once per input sample. Removing B never moves C or D, even
// if GameController reorders its list or more than four pads are present.
static uint32_t assign_slots(BcGamepadCtx *ctx, NSArray<GCController *> *pads) {
    uint32_t count = 0;
    for (unsigned i = 0; i < 4; ++i) {
        BcSlot *slot = &ctx->slots[i];
        if (!slot->controller) continue;
        if ([pads indexOfObjectIdenticalTo:slot->controller] == NSNotFound ||
            !slot->controller.extendedGamepad) clear_slot(slot);
        else ++count;
    }
    for (GCController *pad in pads) {
        if (count == 4) break;
        if (!pad.extendedGamepad) continue;
        BcSlot *available = NULL;
        for (unsigned i = 0; i < 4; ++i) {
            BcSlot *slot = &ctx->slots[i];
            if (slot->controller == pad) { available = NULL; break; }
            if (!available && !slot->controller) available = slot;
        }
        if (available) {
            available->controller = [pad retain];
            ++count;
        }
    }
    return count;
}

uint32_t bc_gamepad_count(uint64_t handle) {
    BcGamepadCtx *ctx = (BcGamepadCtx *)(uintptr_t)handle;
    if (!ctx) return 0;
    @autoreleasepool {
        return assign_slots(ctx, [GCController controllers]);
    }
}

uint64_t bc_gamepad_open(void) {
    BcGamepadCtx *ctx = calloc(1, sizeof *ctx);
    if (!ctx) return 0;
    @autoreleasepool {
        [GCController startWirelessControllerDiscoveryWithCompletionHandler:nil];
        bc_gamepad_count((uint64_t)(uintptr_t)ctx);
    }
    return (uint64_t)(uintptr_t)ctx;
}

static BcSlot *slot_at(uint64_t handle, uint32_t port) {
    BcGamepadCtx *ctx = (BcGamepadCtx *)(uintptr_t)handle;
    return ctx && port < 4 ? &ctx->slots[port] : NULL;
}

uint32_t bc_gamepad_connected(uint64_t handle, uint32_t port) {
    BcSlot *slot = slot_at(handle, port);
    return slot && slot->controller;
}

uint64_t bc_gamepad_name(uint64_t handle, uint32_t port, uint8_t *out, size_t cap) {
    BcSlot *slot = slot_at(handle, port);
    if (!slot || !slot->controller || !out) return 0;
    @autoreleasepool {
        NSString *name = slot->controller.vendorName;
        if (!name.length) name = slot->controller.productCategory;
        NSData *data = [name dataUsingEncoding:NSUTF8StringEncoding];
        if (!data.length || data.length > cap) return 0;
        memcpy(out, data.bytes, data.length);
        return data.length;
    }
}

// The continuous event is a carrier. Dynamic intensity multiplies the
// event's intensity and sharpness adds to its base. Update envelopes in
// place rather than retriggering the motors on each video frame.
static BOOL open_motor(BcSlot *slot, GCDeviceHaptics *haptics) {
    GCHapticsLocality locality = [haptics.supportedLocalities containsObject:GCHapticsLocalityHandles]
        ? GCHapticsLocalityHandles : GCHapticsLocalityDefault;
    slot->engine = [[haptics createEngineWithLocality:locality] retain];
    if (!slot->engine) return NO;
    slot->engine.playsHapticsOnly = YES;
    slot->engine.autoShutdownEnabled = YES;
    BCMotorSignal *signal = [[BCMotorSignal alloc] init];
    slot->signal = signal;
    slot->engine.resetHandler = ^{ signal.invalid = YES; };
    slot->engine.stoppedHandler = ^(CHHapticEngineStoppedReason reason) {
        (void)reason;
        signal.invalid = YES;
    };
    if (![slot->engine startAndReturnError:NULL]) return NO;

    CHHapticEventParameter *strength = [[[CHHapticEventParameter alloc]
        initWithParameterID:CHHapticEventParameterIDHapticIntensity value:1] autorelease];
    CHHapticEventParameter *tone = [[[CHHapticEventParameter alloc]
        initWithParameterID:CHHapticEventParameterIDHapticSharpness value:0] autorelease];
    CHHapticEvent *event = [[[CHHapticEvent alloc] initWithEventType:CHHapticEventTypeHapticContinuous
        parameters:@[strength, tone] relativeTime:0 duration:8] autorelease];
    CHHapticPattern *pattern = [[[CHHapticPattern alloc] initWithEvents:@[event] parameters:@[] error:NULL] autorelease];
    if (!pattern) return NO;
    slot->player = [[slot->engine createAdvancedPlayerWithPattern:pattern error:NULL] retain];
    slot->player.loopEnabled = YES;
    return slot->player != nil;
}

// Starting an engine blocks on the haptics server. When a new one fails,
// wait before the next attempt instead of stalling every video frame.
static void motor_failed(BcSlot *slot, BOOL fresh) {
    close_motor(slot);
    if (fresh) slot->retry_at = NSProcessInfo.processInfo.systemUptime + 1;
}

void bc_gamepad_rumble(uint64_t handle, uint32_t port, float intensity, float frequency, uint32_t active) {
    BcSlot *slot = slot_at(handle, port);
    if (!slot || !slot->controller) return;
    intensity = unit(intensity);
    frequency = unit(frequency);
    @autoreleasepool {
        if (slot->signal.invalid) close_motor(slot);
        if (!active || intensity == 0) {
            if (slot->playing && ![slot->player stopAtTime:CHHapticTimeImmediate error:NULL]) close_motor(slot);
            slot->playing = NO;
            return;
        }
        if (slot->playing && slot->intensity == intensity && slot->frequency == frequency) return;
        BOOL fresh = !slot->player;
        if (fresh) {
            if (NSProcessInfo.processInfo.systemUptime < slot->retry_at) return;
            GCDeviceHaptics *haptics = slot->controller.haptics;
            if (!haptics) return;
            if (!open_motor(slot, haptics)) { motor_failed(slot, YES); return; }
        }
        CHHapticDynamicParameter *strength = [[[CHHapticDynamicParameter alloc]
            initWithParameterID:CHHapticDynamicParameterIDHapticIntensityControl value:intensity relativeTime:0] autorelease];
        CHHapticDynamicParameter *tone = [[[CHHapticDynamicParameter alloc]
            initWithParameterID:CHHapticDynamicParameterIDHapticSharpnessControl value:frequency relativeTime:0] autorelease];
        if (!slot->playing) {
            if (![slot->player startAtTime:CHHapticTimeImmediate error:NULL]) { motor_failed(slot, fresh); return; }
            slot->playing = YES;
        }
        if (![slot->player sendParameters:@[strength, tone] atTime:CHHapticTimeImmediate error:NULL]) {
            motor_failed(slot, fresh);
            return;
        }
        slot->intensity = intensity;
        slot->frequency = frequency;
    }
}

uint32_t bc_gamepad_poll_port(
    uint64_t handle,
    uint32_t port,
    uint16_t *out_buttons,
    uint8_t *out_l,
    uint8_t *out_r,
    uint8_t *out_jx,
    uint8_t *out_jy
) {
    BcSlot *slot = slot_at(handle, port);
    if (!slot) return 0;
    @autoreleasepool {
        GCExtendedGamepad *gp = slot->controller.extendedGamepad;
        if (!gp) return 0;

        // Dreamcast Maple protocol buttons are active-low: 1 = released, 0 = pressed.
        uint16_t buttons = 0xFFFFu;
        if (gp.buttonB.pressed) buttons &= (uint16_t)~(1u << 1);
        if (gp.buttonA.pressed) buttons &= (uint16_t)~(1u << 2);
        if (gp.buttonMenu.pressed) buttons &= (uint16_t)~(1u << 3);
        if (gp.dpad.up.pressed) buttons &= (uint16_t)~(1u << 4);
        if (gp.dpad.down.pressed) buttons &= (uint16_t)~(1u << 5);
        if (gp.dpad.left.pressed) buttons &= (uint16_t)~(1u << 6);
        if (gp.dpad.right.pressed) buttons &= (uint16_t)~(1u << 7);
        if (gp.buttonY.pressed) buttons &= (uint16_t)~(1u << 9);
        if (gp.buttonX.pressed) buttons &= (uint16_t)~(1u << 10);

        if (out_buttons) *out_buttons = buttons;
        if (out_l) *out_l = trigger_u8(gp.leftTrigger.value);
        if (out_r) *out_r = trigger_u8(gp.rightTrigger.value);
        map_stick(gp.leftThumbstick.xAxis.value, gp.leftThumbstick.yAxis.value, out_jx, out_jy);
    }
    return 1;
}

void bc_gamepad_close(uint64_t handle) {
    BcGamepadCtx *ctx = (BcGamepadCtx *)(uintptr_t)handle;
    if (!ctx) return;
    @autoreleasepool {
        for (unsigned i = 0; i < 4; ++i) clear_slot(&ctx->slots[i]);
        [GCController stopWirelessControllerDiscovery];
    }
    free(ctx);
}
