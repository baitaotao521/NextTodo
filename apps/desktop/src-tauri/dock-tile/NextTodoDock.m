// The Dock's plug-in: draws the app icon chosen in the settings on the app's tile in the Dock while the
// app is not running, which the app can't (docs/desktop.md#app-图标). The Dock loads it in a process of
// its own.
#import <Cocoa/Cocoa.h>

@interface NextTodoDockTile : NSObject <NSDockTilePlugIn>
@property(nonatomic, strong) NSDockTile *tile;
@property(nonatomic, strong) id changed;
@end

@implementation NextTodoDockTile

/// The app this plug-in is in: Contents/PlugIns/NextTodoDock.docktileplugin within it.
- (NSBundle *)app {
    NSURL *plugin = [NSBundle bundleForClass:self.class].bundleURL;
    return [NSBundle bundleWithURL:plugin.URLByDeletingLastPathComponent.URLByDeletingLastPathComponent.URLByDeletingLastPathComponent];
}

/// The icon the app saved in its config directory; none, the installer's, without one.
- (void)draw {
    NSBundle *app = self.app;
    NSURL *support = [NSFileManager.defaultManager URLsForDirectory:NSApplicationSupportDirectory inDomains:NSUserDomainMask].firstObject;
    NSURL *file = [[support URLByAppendingPathComponent:app.bundleIdentifier] URLByAppendingPathComponent:@"app-icon"];
    NSString *icon = [NSString stringWithContentsOfURL:file encoding:NSUTF8StringEncoding error:nil];
    NSString *png = [NSString stringWithFormat:@"app-icons/%@.png", icon];
    NSImage *image = icon ? [[NSImage alloc] initWithContentsOfURL:[app.resourceURL URLByAppendingPathComponent:png]] : nil;
    self.tile.contentView = image ? [NSImageView imageViewWithImage:image] : nil;
    [self.tile display];
}

- (void)setDockTile:(NSDockTile *)tile {
    NSDistributedNotificationCenter *center = NSDistributedNotificationCenter.defaultCenter;
    if (self.changed) [center removeObserver:self.changed];
    self.changed = nil;
    self.tile = tile;
    if (!tile) return;
    // The app says so as the icon is changed.
    __weak NextTodoDockTile *me = self;
    NSString *name = [self.app.bundleIdentifier stringByAppendingString:@".app-icon"];
    self.changed = [center addObserverForName:name object:nil queue:NSOperationQueue.mainQueue usingBlock:^(NSNotification *n) {
        [me draw];
    }];
    [self draw];
}

@end
