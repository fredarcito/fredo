#import <Cocoa/Cocoa.h>
#import <QuartzCore/QuartzCore.h>
#include "pet.hpp"
#include "raster.hpp"
#include "hub.hpp"
#include "robot.hpp"

namespace {
constexpr int side = fredo::Ui::size;
constexpr CGFloat extent = 404, margin = 22;
static uint8_t alpha[side * side];
static fredo::Adaptive shape{alpha};

static NSPoint localPoint(NSPoint point) {
    return NSMakePoint(point.x * side / extent, (extent - point.y) * side / extent);
}

static CGImageRef image(const uint16_t *pixels) {
    // Own a separate frame until Core Animation is done compositing it.
    auto bytes = [NSMutableData dataWithLength:side * side * 4];
    auto *p = static_cast<uint8_t *>(bytes.mutableBytes);
    for (int i = 0; i < side * side; ++i) {
        unsigned a = alpha[i];
        if (!a)
            continue;
        const auto c = fredo::unpack(pixels[i]);
        for (int channel = 0; channel < 3; ++channel)
            p[4 * i + channel] = (((c >> (16 - 8 * channel)) & 255) * a + 127) / 255;
        p[4 * i + 3] = a;
    }
    auto provider = CGDataProviderCreateWithCFData((__bridge CFDataRef)bytes);
    auto space = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
    auto result = CGImageCreate(side, side, 8, 32, side * 4, space, kCGImageAlphaPremultipliedLast, provider,
                                nullptr, true, kCGRenderingIntentDefault);
    CGColorSpaceRelease(space);
    CGDataProviderRelease(provider);
    return result;
}
} // namespace

// AppKit normally keeps the whole panel below the menu bar. The transparent
// padding may cross it. FredoPetView constrains the visible body instead.
@interface FredoPetPanel : NSPanel
@end

@implementation FredoPetPanel
- (NSRect)constrainFrameRect:(NSRect)frame toScreen:(NSScreen *)screen {
    return frame;
}
@end

@interface FredoPetView : NSView {
  @public
    fredo::Ui *ui;
    fredo::Robot *robot;
    const uint16_t *rgb;
    bool (*renderFrame)(uint32_t);
    NSPoint anchor, initial, mouseStart;
    BOOL held, moveWindow, moved;
    CFTimeInterval epoch;
}
@end

@implementation FredoPetView
- (BOOL)isOpaque {
    return NO;
}
- (BOOL)acceptsFirstMouse:(NSEvent *)event {
    return YES;
}
- (BOOL)acceptsFirstResponder {
    return YES;
}

- (void)place {
    // The anchor is the resting center. Grow inward at screen edges without
    // accumulating drift or pushing the mascot under the Dock.
    NSScreen *screen = self.window.screen ?: NSScreen.mainScreen;
    for (NSScreen *s in NSScreen.screens)
        if (NSPointInRect(anchor, s.frame)) {
            screen = s;
            break;
        }
    const NSRect area = screen.visibleFrame;
    CGFloat hw = shape.width / 2 + margin, hh = shape.height / 2 + margin;
    CGFloat x = std::clamp(anchor.x, NSMinX(area) + hw, NSMaxX(area) - hw);
    CGFloat y = std::clamp(anchor.y, NSMinY(area) + hh, NSMaxY(area) - shape.height / 2);
    NSPoint point = NSMakePoint(round(x - extent / 2), round(y - extent / 2));
    if (!NSEqualPoints(self.window.frame.origin, point))
        [self.window setFrameOrigin:point];
}

- (void)tick {
    uint32_t now = uint32_t((CACurrentMediaTime() - epoch) * 1000);
    for (int i = 0; i < 16; ++i) {
        auto command = hub::poll();
        if (command.empty())
            break;
        if (!robot->handle(command, now))
            NSLog(@"Unsupported Fredo command");
    }
    robot->update(now);
    if (renderFrame(now)) {
        [self place];
        auto frame = image(rgb);
        [CATransaction begin];
        [CATransaction setDisableActions:YES];
        self.layer.contents = (__bridge id)frame;
        [CATransaction commit];
        CGImageRelease(frame);
    }
    if (!held) {
        const auto p = localPoint(self.window.mouseLocationOutsideOfEventStream);
        BOOL inside =
            NSPointInRect(p, NSMakeRect(0, 0, side, side)) && alpha[int(p.y) * side + int(p.x)] > 24;
        if (self.window.ignoresMouseEvents == inside)
            self.window.ignoresMouseEvents = !inside;
    }
}

- (void)mouseDown:(NSEvent *)event {
    [NSObject cancelPreviousPerformRequestsWithTarget:self];
    held = YES;
    moved = NO;
    const auto p = localPoint(event.locationInWindow);
    moveWindow = ui->screen() == fredo::Ui::Screen::Face || shape.head(p.x / fredo::k, p.y / fredo::k);
    mouseStart = NSEvent.mouseLocation;
    initial = NSMakePoint(NSMidX(self.window.frame), NSMidY(self.window.frame));
    if (!moveWindow)
        ui->pointerDown(p.x, p.y);
}
- (void)mouseDragged:(NSEvent *)event {
    if (!held)
        return;
    if (!moveWindow) {
        auto p = localPoint(event.locationInWindow);
        ui->pointerMove(p.x, p.y);
        return;
    }
    auto mouse = NSEvent.mouseLocation;
    CGFloat dx = mouse.x - mouseStart.x, dy = mouse.y - mouseStart.y;
    if (std::hypot(dx, dy) < 3 && !moved)
        return;
    moved = YES;
    anchor = NSMakePoint(initial.x + dx, initial.y + dy);
    [self place];
}
- (void)tapFace {
    if (ui->screen() != fredo::Ui::Screen::Face)
        return;
    ui->pointerDown(side / 2, side / 2);
    ui->pointerUp(side / 2, side / 2);
}
- (void)mouseUp:(NSEvent *)event {
    if (!held)
        return;
    held = NO;
    auto p = localPoint(event.locationInWindow);
    if (!moveWindow) {
        ui->pointerUp(p.x, p.y);
        return;
    }
    if (moved)
        return;
    if (ui->screen() == fredo::Ui::Screen::Face) {
        if (event.clickCount == 2)
            ui->action(fredo::Ui::Action::Menu);
        else
            [self performSelector:@selector(tapFace) withObject:nil afterDelay:NSEvent.doubleClickInterval];
    } else if (shape.head(p.x / fredo::k, p.y / fredo::k)) {
        ui->pointerDown(p.x, p.y);
        ui->pointerUp(p.x, p.y);
    }
}
- (void)scrollWheel:(NSEvent *)event {
    ui->scroll(-event.scrollingDeltaY * (event.hasPreciseScrollingDeltas ? 1 : 36));
}
- (void)back {
    ui->action(fredo::Ui::Action::Back);
}
- (void)inbox {
    robot->mailbox();
}
- (void)apps {
    ui->action(fredo::Ui::Action::Menu);
}
- (void)quitPet {
    [NSApp terminate:nil];
}
- (void)rightMouseDown:(NSEvent *)event {
    NSMenu *menu = [[NSMenu alloc] initWithTitle:@"Fredo"];
    auto add = [&](NSString *title, SEL action) {
        [menu addItemWithTitle:title action:action keyEquivalent:@""].target = self;
    };
    if (ui->screen() == fredo::Ui::Screen::Face)
        add(@"Aplicaciones", @selector(apps));
    else
        add(@"Volver", @selector(back));
    if (robot->unread())
        add(@"Buzón", @selector(inbox));
    [menu addItem:NSMenuItem.separatorItem];
    add(@"Cerrar Fredo", @selector(quitPet));
    [NSMenu popUpContextMenu:menu withEvent:event forView:self];
}
@end

static FredoPetPanel *makePetPanel() {
    return [[FredoPetPanel alloc]
            initWithContentRect:NSMakeRect(0, 0, extent, extent)
                  styleMask:NSWindowStyleMaskBorderless | NSWindowStyleMaskNonactivatingPanel
                    backing:NSBackingStoreBuffered
                      defer:NO];
}

// Exercise actual AppKit placement without showing another pet or contacting the hub.
int testPetPlacement() {
    @autoreleasepool {
        [NSApplication sharedApplication];
        const NSRect area = NSScreen.mainScreen.visibleFrame;
        auto panel = makePetPanel();
        auto surface = [[FredoPetView alloc] initWithFrame:panel.contentView.bounds];
        panel.contentView = surface;
        surface->anchor = NSMakePoint(NSMidX(area), NSMaxY(area));
        for (float height : {140.f, 254.f, 394.f, 140.f}) {
            shape.height = height;
            [surface place];
            CGFloat gap = NSMaxY(area) - (NSMidY(panel.frame) + height / 2);
            printf("Pet height %.0f, top gap %.1f pt\n", height, gap);
            if (std::abs(gap) > .5)
                return 1;
        }
        return 0;
    }
}

int runPet(fredo::Ui &ui, const uint16_t *rgb, bool (*render)(uint32_t)) {
    @autoreleasepool {
        [NSApplication sharedApplication];
        [NSApp setActivationPolicy:NSApplicationActivationPolicyAccessory];
        ui.setAdaptive(&shape);
        fredo::Robot robot(ui, hub::send);
        hub::connect();
        auto panel = makePetPanel();
        panel.title = @"Fredo";
        panel.opaque = NO;
        panel.backgroundColor = NSColor.clearColor;
        panel.hasShadow = NO;
        panel.hidesOnDeactivate = NO;
        panel.level = NSFloatingWindowLevel;
        panel.collectionBehavior =
            NSWindowCollectionBehaviorCanJoinAllSpaces | NSWindowCollectionBehaviorFullScreenAuxiliary;
        auto surface = [[FredoPetView alloc] initWithFrame:panel.contentView.bounds];
        surface->ui = &ui;
        surface->robot = &robot;
        surface->renderFrame = render;
        surface->rgb = rgb;
        surface->epoch = CACurrentMediaTime();
        surface.layer = [CALayer layer];
        surface.wantsLayer = YES;
        surface.layer.opaque = NO;
        surface.layer.minificationFilter = kCAFilterTrilinear;
        panel.contentView = surface;
        auto area = NSScreen.mainScreen.visibleFrame;
        surface->anchor = NSMakePoint(NSMaxX(area) - 70 - margin, NSMinY(area) + 70 + margin);
        [surface tick];
        [panel orderFrontRegardless];
        auto timer = [NSTimer timerWithTimeInterval:1.0 / 60
                                            repeats:YES
                                              block:^(NSTimer *) {
                                                [surface tick];
                                              }];
        [NSRunLoop.mainRunLoop addTimer:timer forMode:NSRunLoopCommonModes];
        [NSApp run];
        [timer invalidate];
    }
    return 0;
}
