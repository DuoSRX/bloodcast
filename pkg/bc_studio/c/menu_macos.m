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

// Finder delivers documents as Apple events. The toolkit's delegate ignores
// them, and AppKit would then tell the user that the file cannot be opened.
static NSString *document;

@interface BCDocuments : NSObject
@end

@implementation BCDocuments
+ (void)install:(NSNotification *)note {
    (void)note;
    // AppKit has registered its own handler by now. Replace that one.
    [[NSAppleEventManager sharedAppleEventManager] setEventHandler:self andSelector:@selector(open:reply:)
        forEventClass:kCoreEventClass andEventID:kAEOpenDocuments];
}

+ (void)open:(NSAppleEventDescriptor *)event reply:(NSAppleEventDescriptor *)reply {
    (void)reply;
    NSAppleEventDescriptor *files = [event paramDescriptorForKeyword:keyDirectObject];
    // One guest runs at a time, so a multiple selection opens its first file.
    NSAppleEventDescriptor *first = files.descriptorType == typeAEList ? [files descriptorAtIndex:1] : files;
    NSString *path = [first coerceToDescriptorType:typeFileURL].fileURLValue.path;
    if (!path) return;
    [document release];
    document = [path copy];
}
@end

// Call before the first window, whose creation finishes launching the app.
void bc_menu_watch_documents(void) {
    [[NSNotificationCenter defaultCenter] addObserver:[BCDocuments class] selector:@selector(install:)
        name:NSApplicationWillFinishLaunchingNotification object:nil];
}

// Copies the path of the latest document without a terminator and forgets
// it. Returns zero when there is none.
uint64_t bc_menu_next_document(uint8_t *out, size_t length) {
    @autoreleasepool {
        if (!document) return 0;
        NSData *path = [document dataUsingEncoding:NSUTF8StringEncoding];
        [document release];
        document = nil;
        if (path.length > length) return 0;
        memcpy(out, path.bytes, path.length);
        return path.length;
    }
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

// AppKit handles right clicks itself. Sample both buttons and the pointer
// together, in the same top-left logical points used by the Studio scene.
uint32_t bc_menu_pointer(float *xy) {
    @autoreleasepool {
        NSWindow *window = NSApp.keyWindow;
        NSView *view = window.contentView;
        if (!view || !window.isMainWindow || !NSApp.active) return UINT32_MAX;
        NSPoint pt = [view convertPoint:window.mouseLocationOutsideOfEventStream fromView:nil];
        xy[0] = pt.x;
        xy[1] = view.isFlipped ? pt.y : NSHeight(view.bounds) - pt.y;
        return (uint32_t)(NSEvent.pressedMouseButtons & 3);
    }
}
