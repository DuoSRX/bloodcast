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
