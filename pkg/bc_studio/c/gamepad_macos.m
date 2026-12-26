// macOS GameController.framework bridge for Dreamcast Maple port input.
//
// Discovers USB and Bluetooth controllers exposing GCExtendedGamepad (Xbox,
// DualSense, DualShock 4, Switch Pro, MFi) and maps them into active-low
// Dreamcast PadState fields with a radial deadzone on the left thumbstick.

#import <Foundation/Foundation.h>
#import <GameController/GameController.h>
#include <math.h>
#include <stdint.h>
#include <stdlib.h>

static const float BC_STICK_DEADZONE = 0.12f;

typedef struct {
    uint32_t open;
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

static GCExtendedGamepad *extended_pad_at(uint32_t port) {
    if (port >= 4) return nil;
    uint32_t index = 0;
    for (GCController *controller in [GCController controllers]) {
        GCExtendedGamepad *gp = controller.extendedGamepad;
        if (!gp) continue;
        if (index == port) return gp;
        index++;
    }
    return nil;
}

uint64_t bc_gamepad_open(void) {
    BcGamepadCtx *ctx = calloc(1, sizeof *ctx);
    if (!ctx) return 0;
    ctx->open = 1;
    @autoreleasepool {
        [GCController startWirelessControllerDiscoveryWithCompletionHandler:nil];
    }
    return (uint64_t)(uintptr_t)ctx;
}

uint32_t bc_gamepad_count(uint64_t handle) {
    if (!handle) return 0;
    uint32_t count = 0;
    @autoreleasepool {
        for (GCController *controller in [GCController controllers]) {
            if (controller.extendedGamepad != nil) count++;
        }
    }
    return count;
}

uint32_t bc_gamepad_poll(
    uint64_t handle,
    uint32_t port,
    uint16_t *out_buttons,
    uint8_t *out_l,
    uint8_t *out_r,
    uint8_t *out_jx,
    uint8_t *out_jy
) {
    if (!handle) return 0;
    @autoreleasepool {
        GCExtendedGamepad *gp = extended_pad_at(port);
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
        [GCController stopWirelessControllerDiscovery];
    }
    free(ctx);
}
