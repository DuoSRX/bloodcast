// The toolkit's Window menu binds Command-M to Minimize, and the menu bar sees
// Command chords before the studio does. Minimize moves to Shift-Command-M so
// the studio can use Command-M for mute.

#import <AppKit/AppKit.h>
#include <stdint.h>

// Returns zero until the menu bar exists, which is when the first window opens.
uint32_t bc_menu_free_command_m(void) {
    for (NSMenuItem *top in NSApp.mainMenu.itemArray) {
        for (NSMenuItem *item in top.submenu.itemArray) {
            if (item.action != @selector(performMiniaturize:)) continue;
            // The capital matters: AppKit keeps matching the old chord if only the mask changes.
            item.keyEquivalent = @"M";
            item.keyEquivalentModifierMask = NSEventModifierFlagCommand | NSEventModifierFlagShift;
            return 1;
        }
    }
    return 0;
}

// Auto-repeat must not bounce the window in and out while the keys are held.
static void toggle_fullscreen(void) {
    NSEvent *event = NSApp.currentEvent;
    if (event.type == NSEventTypeKeyDown && event.isARepeat) return;
    [NSApp.mainWindow toggleFullScreen:nil];
}

// Only the main queue may inspect the active window. Looking it up on
// dispatch also makes a request during teardown harmless.
void bc_menu_toggle_fullscreen(void) {
    if ([NSThread isMainThread]) toggle_fullscreen();
    else dispatch_async(dispatch_get_main_queue(), ^{ toggle_fullscreen(); });
}

// Only for Studio launched by Finder, before opening a guest or window.
uint32_t bc_menu_studio_data_dir(void) {
    @autoreleasepool {
        NSFileManager *files = [NSFileManager defaultManager];
        NSString *home = NSProcessInfo.processInfo.environment[@"HOME"];
        if (!home.length) return 0;
        NSString *dir = [home stringByAppendingPathComponent:@"Library/Application Support/Bloodcast"];
        return [files createDirectoryAtPath:dir withIntermediateDirectories:YES attributes:nil error:NULL]
            && [files changeCurrentDirectoryPath:dir];
    }
}
