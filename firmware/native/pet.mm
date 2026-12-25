#import <Cocoa/Cocoa.h>
#import <QuartzCore/QuartzCore.h>
#include "pet.hpp"
#include "raster.hpp"
#include "hub.hpp"
#include "robot.hpp"
#include <iostream>
#include <thread>

namespace {
constexpr int side = fredo::Ui::size;
// Window points per unit of the views' 404-unit design space: the device's
// round screen, shown at a desktop size.
constexpr CGFloat unit = .75;
constexpr CGFloat extent = 404 * unit, margin = 22 * unit;
static uint8_t alpha[side * side];
static fredo::Adaptive shape{alpha};

static constexpr NSInteger sizes[] = {80, 100, 120, 140, 160, 180};
static constexpr NSInteger opacities[] = {20, 30, 40, 50, 60, 70, 80, 90, 100};

static NSPoint localPoint(NSPoint point, CGFloat scale) {
    point.x = extent / 2 + (point.x - extent / 2) / scale;
    point.y = extent / 2 + (point.y - extent / 2) / scale;
    return NSMakePoint(point.x * side / extent, (extent - point.y) * side / extent);
}

static CGImageRef image(const fredo::Ui::Pixel *pixels) {
    // Own a separate frame until Core Animation is done compositing it.
    auto bytes = [NSMutableData dataWithLength:side * side * 4];
    auto *p = static_cast<uint32_t *>(bytes.mutableBytes);
    for (int i = 0; i < side * side; ++i) {
        unsigned a = alpha[i];
        if (!a)
            continue;
        const auto c = fredo::unpack(pixels[i]);
        // XRGB8888 already has the native channel order. Only antialiased edges need blending.
        p[i] = (a << 24) | (a == 255 ? c : fredo::mix(0, c, a / 255.f));
    }
    auto provider = CGDataProviderCreateWithCFData((__bridge CFDataRef)bytes);
    auto space = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
    auto result = CGImageCreate(side, side, 8, 32, side * 4, space, CGBitmapInfo(kCGBitmapByteOrder32Little) | CGBitmapInfo(kCGImageAlphaPremultipliedFirst), provider,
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
- (BOOL)canBecomeKeyWindow { return YES; }
- (NSRect)constrainFrameRect:(NSRect)frame toScreen:(NSScreen *)screen {
    return frame;
}
@end

static NSColor *rgbColor(uint32_t c) {
    return [NSColor colorWithSRGBRed:(c >> 16 & 255) / 255. green:(c >> 8 & 255) / 255. blue:(c & 255) / 255. alpha:1];
}
// The composer's text over the pill of its "field" text, in view units (404 × 404)
// times unit. The box is the view's only element, centered at 221 (top-down) and
// 88 tall; the text starts 12 below its top edge, like its side padding.
constexpr CGFloat fieldWidth = 240 * unit, fieldHeight = 64 * unit, fieldX = extent / 2 - fieldWidth / 2,
                  fieldY = extent - (221 - 88 / 2 + 12) * unit - fieldHeight;

static void requestAssistant(NSString *path, NSDictionary *body, void (^done)(NSDictionary *)) {
    const char *port = std::getenv("FREDO_PORT");
    NSString *url = [NSString stringWithFormat:@"http://127.0.0.1:%d/assistant/%@", port ? atoi(port) : 7777, path];
    NSMutableURLRequest *request = [NSMutableURLRequest requestWithURL:[NSURL URLWithString:url]];
    request.timeoutInterval = 330; // the hub allows an answer 5 min
    request.cachePolicy = NSURLRequestReloadIgnoringLocalCacheData;
    // It is the person who types here: the answer may use what Fredo remembers of them.
    if (hub::key()) [request setValue:@(hub::key()) forHTTPHeaderField:@"Authorization"];
    if (body) {
        request.HTTPMethod = @"POST";
        [request setValue:@"application/json" forHTTPHeaderField:@"Content-Type"];
        request.HTTPBody = [NSJSONSerialization dataWithJSONObject:body options:0 error:nil];
    }
    [[NSURLSession.sharedSession dataTaskWithRequest:request completionHandler:^(NSData *data, NSURLResponse *, NSError *) {
        id json = data ? [NSJSONSerialization JSONObjectWithData:data options:0 error:nil] : nil;
        dispatch_async(dispatch_get_main_queue(), ^{ done([json isKindOfClass:NSDictionary.class] ? json : nil); });
    }] resume];
}

@interface FredoPetView : NSView <NSTextFieldDelegate> {
  @public
    fredo::Ui *ui;
    fredo::Robot *robot;
    const fredo::Ui::Pixel *rgb;
    bool (*renderFrame)(uint32_t);
    NSPoint anchor, initial, mouseStart;
    BOOL held, moveWindow, moved;
    CFTimeInterval epoch, lastFrame;
    NSUserDefaults *preferences;
    CALayer *bodyLayer;
    NSInteger restSize, opacity;
    fredo::Adaptive::Axis animatedSize, animatedOpacity;
    CGFloat scale;
    NSDictionary *agents;
    NSTextField *field;
    fredo::View composer, welcome;
    BOOL configuring, reviewCodex, connected;
    BOOL waiting;
    BOOL replying; // the composer continues the last answer ("Responder")
    NSUInteger generation;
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

- (void)loadSettings:(NSUserDefaults *)defaults {
    preferences = defaults;
    restSize = [defaults integerForKey:@"RestSize"];
    opacity = [defaults integerForKey:@"RestOpacity"];
    if (std::find(std::begin(sizes), std::end(sizes), restSize) == std::end(sizes))
        restSize = 140;
    if (std::find(std::begin(opacities), std::end(opacities), opacity) == std::end(opacities))
        opacity = 100;
    ui->eyesOnly = [defaults boolForKey:@"EyesOnly"];
    ui->restSize = restSize;
    ui->restOpacity = opacity;
    animatedSize = {float(restSize)};
    animatedOpacity = {float(opacity)};
}

// The desktop app shows the same settings: one line of JSON for each change.
- (void)report {
    if (ui->agentSetup) return;
    printf("{\"size\":%ld,\"opacity\":%ld,\"eyes\":%s}\n", (long)restSize, (long)opacity, ui->eyesOnly ? "true" : "false");
    fflush(stdout);
}
- (void)saveSettings {
    ui->restSize = restSize;
    ui->restOpacity = opacity;
    [preferences setInteger:restSize forKey:@"RestSize"];
    [preferences setInteger:opacity forKey:@"RestOpacity"];
    [preferences setBool:ui->eyesOnly forKey:@"EyesOnly"];
    [self report];
}
// From the app, in the same form. Only the values the menu offers.
- (void)change:(NSDictionary *)settings {
    NSNumber *size = settings[@"size"], *light = settings[@"opacity"], *eyes = settings[@"eyes"];
    if ([size isKindOfClass:NSNumber.class] && std::find(std::begin(sizes), std::end(sizes), size.integerValue) != std::end(sizes))
        restSize = size.integerValue;
    if ([light isKindOfClass:NSNumber.class] && std::find(std::begin(opacities), std::end(opacities), light.integerValue) != std::end(opacities))
        opacity = light.integerValue;
    if ([eyes isKindOfClass:NSNumber.class])
        ui->eyesOnly = eyes.boolValue;
    [self saveSettings];
}
// Where the person left it, unless that screen is gone.
- (void)restorePlace {
    NSString *saved = [preferences stringForKey:@"Place"];
    if (!saved) return;
    const NSPoint point = NSPointFromString(saved);
    for (NSScreen *s in NSScreen.screens)
        if (NSPointInRect(point, s.frame)) anchor = point;
}

- (void)applyAppearance:(float)dt {
    animatedSize.approach(restSize, dt, 23);
    animatedOpacity.approach(opacity, dt, 23);
    // Keep every detail, including the mailbox badge, in the same coordinate space.
    const float idle = 1 - std::clamp(shape.open.value, 0.f, 1.f);
    scale = 1 + idle * (animatedSize.value / 140 - 1);
    bodyLayer.transform = CATransform3DMakeScale(scale, scale, 1);
    bodyLayer.opacity = std::clamp(1 + idle * (animatedOpacity.value / 100 - 1), .2f, 1.f);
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
    CGFloat hw = shape.width * unit * scale / 2 + margin, hh = shape.height * unit * scale / 2 + margin;
    CGFloat x = std::clamp(anchor.x, NSMinX(area) + hw, NSMaxX(area) - hw);
    CGFloat y = std::clamp(anchor.y, NSMinY(area) + hh, NSMaxY(area) - shape.height * unit * scale / 2);
    // Whole screen pixels: the window is 303 pt, so half points are common.
    const CGFloat px = screen.backingScaleFactor;
    NSPoint point = NSMakePoint(round((x - extent / 2) * px) / px, round((y - extent / 2) * px) / px);
    if (!NSEqualPoints(self.window.frame.origin, point))
        [self.window setFrameOrigin:point];
}

// Only a tap in this private View may launch setup. A remote view with the
// same button keys has no access to this callback.
- (void)onboard:(NSArray<NSString *> *)selection {
    if (configuring || field || waiting || robot->reading()) return;
    NSDictionary *env = NSProcessInfo.processInfo.environment;
    NSString *cli = env[@"FREDO_CLI"], *node = env[@"FREDO_NODE"];
    if (!cli || !node) return;
    configuring = YES;
    const BOOL applying = selection.count > 0;
    if (applying) {
        welcome.load(R"({"root":"x","elements":{"x":{"type":"label","props":{"text":"Conectando…"}}}})",0);
        ui->showView(welcome);
    }
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED,0), ^{
        NSTask *task = [NSTask new];
        task.executableURL = [NSURL fileURLWithPath:node];
        NSMutableArray *args = [NSMutableArray array];
        if ([cli.pathExtension isEqual:@"ts"]) [args addObjectsFromArray:@[@"--experimental-strip-types",@"--no-warnings"]];
        [args addObjectsFromArray:@[cli,@"onboard"]];
        [args addObjectsFromArray:selection];
        task.arguments = args;
        NSPipe *pipe = [NSPipe pipe];
        task.standardOutput = pipe;
        NSDictionary *output = nil;
        if ([task launchAndReturnError:nil]) {
            NSData *data = [pipe.fileHandleForReading readDataToEndOfFile];
            [task waitUntilExit];
            if (!task.terminationStatus && data.length)
                output = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
        }
        dispatch_async(dispatch_get_main_queue(), ^{
            self->configuring = NO;
            if (self->field || self->waiting) return;
            // A permission may temporarily cover setup. Update the underlying
            // view without taking the mailbox away from the user.
            bool covered = self->robot->reading();
            if (applying ? (!covered && !self->ui->showingView(self->welcome))
                         : (covered || self->ui->screen()!=fredo::Ui::Screen::Face)) return;
            NSString *claude = output[@"claude"] ?: @"failed";
            NSString *codex = output[@"codex"] ?: @"failed";
            [self reloadAgents];
            if (!fredo::Robot::onboarding(self->welcome,claude.UTF8String,codex.UTF8String,applying)) return;
            if (!covered) self->ui->showView(self->welcome);
            BOOL ok = applying && ![claude isEqual:@"failed"] && ![codex isEqual:@"failed"];
            self->reviewCodex = ok && [codex isEqual:@"review"];
            self->connected = ok && !self->reviewCodex;
            if (ok)
                [self->preferences setBool:YES forKey:@"Onboarded"];
        });
    });
}
- (void)connectAgents {
    if (robot->reading() || waiting || field || configuring) return;
    if (ui->screen()!=fredo::Ui::Screen::Face) robot->handle(R"({"type":"clear"})",0);
    [self onboard:@[]];
}
- (void)welcomeAction:(BOOL)connect index:(int)index {
    if (!ui->showingView(welcome) || configuring) return;
    if (!index) {
        [preferences setBool:YES forKey:@"Onboarded"];
        robot->handle(R"({"type":"clear"})",0);
        if (connected) ui->express("happy");
        return;
    }
    if (!connect) {
        if (reviewCodex) [self onboard:@[@"--codex",@"--check"]];
        else [self connectAgents];
        return;
    }
    NSMutableArray *args = [NSMutableArray array];
    if (welcome.value("claude")) [args addObject:@"--claude"];
    if (welcome.value("codex")) [args addObject:@"--codex"];
    if (!args.count) { NSBeep(); return; }
    [self onboard:args];
}
- (void)refreshAgents:(NSDictionary *)change {
    requestAssistant(@"agents", change, ^(NSDictionary *result) {
        self->agents = result;
    });
}
- (void)chooseAgent:(NSMenuItem *)item {
    [self refreshAgents:@{@"selected": item.representedObject}];
}
- (void)hideField {
    [field removeFromSuperview];
    field = nil;
    [self.window resignKeyWindow];
}
- (void)replyFredo {
    [self openComposer:YES];
}
- (void)askFredo {
    [self openComposer:NO];
}
- (void)openComposer:(BOOL)reply {
    if (robot->reading() || field || waiting) return;
    replying = reply;
    // No title: the eyes and a text area; the placeholder says what to do.
    const char *json = R"({"root":"r","elements":{"r":{"type":"center","children":["b"]},"b":{"type":"text","props":{"text":" ","field":true,"rows":3}}}})";
    if (!composer.load(json, 0)) return;
    ui->showView(composer);
    // Only the text and the caret: the pill under it is the shared view's (a "field" text).
    field = [[NSTextField alloc] initWithFrame:NSMakeRect(fieldX, fieldY, fieldWidth, fieldHeight)];
    field.font = [NSFont systemFontOfSize:round(17 * unit)];
    field.placeholderAttributedString = [[NSAttributedString alloc] initWithString:reply ? @"Respondele a Claude…" : @"Preguntale a Fredo…"
        attributes:@{NSForegroundColorAttributeName: rgbColor(0x9eb1c9), NSFontAttributeName: field.font}];
    field.textColor = rgbColor(0xf3f8ff);
    field.appearance = [NSAppearance appearanceNamed:NSAppearanceNameDarkAqua];
    field.bordered = NO;
    field.bezeled = NO;
    field.drawsBackground = NO;
    // A text area: lines wrap; Return sends, Option-Return adds a line.
    field.usesSingleLineMode = NO;
    field.cell.wraps = YES;
    field.cell.scrollable = NO;
    field.cell.lineBreakMode = NSLineBreakByWordWrapping;
    field.maximumNumberOfLines = 0;
    field.focusRingType = NSFocusRingTypeNone;
    field.target = self;
    field.action = @selector(submitQuestion:);
    field.delegate = self;
    field.alphaValue = 0;
    [self addSubview:field];
    [self.window makeKeyAndOrderFront:nil];
    [self.window makeFirstResponder:field];
    if ([field.currentEditor isKindOfClass:NSTextView.class])
        ((NSTextView *)field.currentEditor).insertionPointColor = rgbColor(0x71d9ff);
}
- (BOOL)control:(NSControl *)control textView:(NSTextView *)editor doCommandBySelector:(SEL)selector {
    if (selector != @selector(cancelOperation:)) return NO;
    [self back];
    return YES;
}
- (void)submitQuestion:(NSTextField *)sender {
    NSString *question = [sender.stringValue stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
    if (!question.length || question.length > 1000 || !ui->showingView(composer)) { NSBeep(); return; }
    [self hideField];
    waiting = YES;
    NSUInteger ticket = ++generation;
    // Back to the face: while it thinks, only the eyes show it (face.json motion.thinking).
    robot->handle(R"({"type":"clear"})", 0);
    robot->handle(R"({"type":"status","state":"thinking"})", 0);
    requestAssistant(@"question", @{@"question":question, @"reply":@(replying)}, ^(NSDictionary *result) {
        if (ticket != self->generation) return;
        self->waiting = NO;
        auto *bot = self->robot;
        if (bot->state()=="thinking") bot->handle(R"({"type":"status","state":"idle"})",0);
        // Something else opened meanwhile (an app, a view): the answer does not cover it.
        if (self->ui->showingView() && !bot->reading()) return;
        const uint32_t now = uint32_t((CACurrentMediaTime()-self->epoch)*1000);
        if ([result[@"type"] isEqual:@"view"]) {
            // Try the plain answer if the generated layout exceeds the screen budget.
            for (NSDictionary *candidate in @[result, result[@"fallback"] ?: @{}]) {
                if (![candidate[@"type"] isEqual:@"view"]) continue;
                NSDictionary *message = @{@"type":@"view", @"view":candidate[@"view"]};
                NSData *json = [NSJSONSerialization dataWithJSONObject:message options:0 error:nil];
                if (bot->handle(std::string((const char *)json.bytes,json.length),now)) {
                    NSLog(@"Fredo received assistant card");
                    return;
                }
            }
        }
        bot->handle(R"({"type":"view","view":{"root":"x","elements":{"x":{"type":"text","props":{"text":"No pude conectar con el hub."}}}}})",now);
    });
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
    if (field) {
        if (!ui->showingView(composer) && !robot->reading()) [self hideField];
        else {
            field.hidden = robot->reading();
            field.alphaValue = shape.reveal;
        }
    }
    robot->update(now);
    if (renderFrame(now)) {
        auto frame = image(rgb);
        [CATransaction begin];
        [CATransaction setDisableActions:YES];
        const auto time = CACurrentMediaTime();
        [self applyAppearance:std::min(.064, time - lastFrame)];
        lastFrame = time;
        [self place];
        bodyLayer.contents = (__bridge id)frame;
        [CATransaction commit];
        CGImageRelease(frame);
    }
    if (!held) {
        const auto p = localPoint(self.window.mouseLocationOutsideOfEventStream, scale);
        BOOL inside =
            NSPointInRect(p, NSMakeRect(0, 0, side, side)) && alpha[int(p.y) * side + int(p.x)] > 24;
        // Keep the eyes draggable while blinking and in the gap between pupils.
        if (ui->eyesOnly && ui->screen()==fredo::Ui::Screen::Face &&
            std::abs(p.x-side/2)<56*fredo::k && std::abs(p.y-side/2)<33*fredo::k) inside = YES;
        if (inside && ui->screen() == fredo::Ui::Screen::Face)
            ui->pointerMove(p.x, p.y);
        if (self.window.ignoresMouseEvents == inside)
            self.window.ignoresMouseEvents = !inside;
    }
}

- (void)mouseDown:(NSEvent *)event {
    [NSObject cancelPreviousPerformRequestsWithTarget:self];
    held = YES;
    moved = NO;
    const auto p = localPoint(event.locationInWindow, scale);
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
        auto p = localPoint(event.locationInWindow, scale);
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
    // Asleep, the first tap only wakes Fredo; the next one asks as usual.
    if (!ui->asleep() && !robot->unread() && robot->state()!="alert") { [self askFredo]; return; }
    ui->pointerDown(side / 2, side / 2);
    ui->pointerUp(side / 2, side / 2);
}
- (void)mouseUp:(NSEvent *)event {
    if (!held)
        return;
    held = NO;
    auto p = localPoint(event.locationInWindow, scale);
    if (!moveWindow) {
        ui->pointerUp(p.x, p.y);
        return;
    }
    if (moved) {
        [preferences setObject:NSStringFromPoint(anchor) forKey:@"Place"];
        return;
    }
    if (ui->screen() == fredo::Ui::Screen::Face) {
        if (event.clickCount == 2)
            ui->action(fredo::Ui::Action::Menu);
        else
            [self performSelector:@selector(tapFace) withObject:nil afterDelay:NSEvent.doubleClickInterval];
    } else if (shape.head(p.x / fredo::k, p.y / fredo::k)) {
        if (ui->showingView(composer) || ui->showingView(welcome)) { [self back]; return; }
        ui->pointerDown(p.x, p.y);
        ui->pointerUp(p.x, p.y);
    }
}
- (void)scrollWheel:(NSEvent *)event {
    ui->scroll(-event.scrollingDeltaY * (event.hasPreciseScrollingDeltas ? 1 : 36));
}
- (void)back {
    if (ui->showingView(welcome)) {
        robot->handle(R"({"type":"clear"})",0);
        return;
    }
    if (waiting && !ui->showingView()) { // Esc while it thinks: forget the answer
        ++generation;
        waiting = NO;
        if (robot->state()=="thinking") robot->handle(R"({"type":"status","state":"idle"})",0);
        return;
    }
    if (ui->showingView(composer)) {
        [self hideField];
        ++generation;
        if (waiting && robot->state()=="thinking") robot->handle(R"({"type":"status","state":"idle"})",0);
        waiting = NO;
        robot->handle(R"({"type":"clear"})",0);
        return;
    }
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
- (void)setRestSize:(NSMenuItem *)item {
    restSize = item.tag;
    [self saveSettings];
}
- (void)setRestOpacity:(NSMenuItem *)item {
    opacity = item.tag;
    [self saveSettings];
}
- (void)toggleEyes:(NSMenuItem *)item {
    ui->eyesOnly = !ui->eyesOnly;
    [self saveSettings];
}
- (NSMenu *)settingsMenu {
    NSMenu *settings = [[NSMenu alloc] initWithTitle:@"Configuración"];
    auto group = [](NSMenu *parent, NSString *title) {
        NSMenu *menu = [[NSMenu alloc] initWithTitle:title];
        [parent addItemWithTitle:title action:nullptr keyEquivalent:@""].submenu = menu;
        return menu;
    };
    auto choice = [&](NSMenu *menu, NSString *title, SEL action, NSInteger value, NSInteger current) {
        NSMenuItem *item = [menu addItemWithTitle:title action:action keyEquivalent:@""];
        item.target = self;
        item.tag = value;
        item.state = value == current ? NSControlStateValueOn : NSControlStateValueOff;
    };
    NSMenu *character = group(settings, @"Personaje"); // the same names as on the board
    NSMenu *sizeMenu = group(character, @"Tamaño en reposo");
    NSArray *names = @[@"Mini", @"Pequeño", @"Medio", @"Normal", @"Grande", @"Extra"];
    int i = 0;
    for (NSInteger size : sizes)
        choice(sizeMenu, [NSString stringWithFormat:@"%@ · %ld pt", names[i++], lround(size * unit)],
               @selector(setRestSize:), size, restSize);
    NSMenu *opacityMenu = group(character, @"Opacidad en reposo");
    for (NSInteger value : opacities)
        choice(opacityMenu, [NSString stringWithFormat:@"%ld %%", (long)value],
               @selector(setRestOpacity:), value, opacity);
    choice(character, @"Solo ojos", @selector(toggleEyes:), 1, ui->eyesOnly);
    if (ui->agentSetup)
        [settings addItemWithTitle:@"Conectar agentes…" action:@selector(connectAgents) keyEquivalent:@""].target = self;
    [settings addItemWithTitle:@"Quién contesta" action:nullptr keyEquivalent:@""].submenu = [self agentMenu];
    return settings;
}
- (NSMenu *)agentMenu {
    NSMenu *ia = [[NSMenu alloc] initWithTitle:@"Quién contesta"];
    for (NSDictionary *one in agents[@"assistants"]) {
        NSString *state = one[@"state"];
        NSString *hint = [state isEqual:@"ready"] ? @"" : [state isEqual:@"login"] ? @" · Iniciá sesión" :
            [state isEqual:@"missing"] ? @" · Sin instalar" : @" · Sin verificar";
        NSString *model = one[@"using"] ? [@" · " stringByAppendingString:one[@"using"]] : @"";
        auto item = [ia addItemWithTitle:[NSString stringWithFormat:@"%@%@%@", one[@"name"], model, hint] action:@selector(chooseAgent:) keyEquivalent:@""];
        item.target = self;
        item.representedObject = one[@"id"];
        item.state = [agents[@"selected"] isEqual:one[@"id"]] ? NSControlStateValueOn : NSControlStateValueOff;
    }
    [ia addItem:NSMenuItem.separatorItem];
    [ia addItemWithTitle:@"Actualizar" action:@selector(reloadAgents) keyEquivalent:@""].target = self;
    return ia;
}
- (void)reloadAgents { [self refreshAgents:nil]; }
- (void)rightMouseDown:(NSEvent *)event {
    NSMenu *menu = [[NSMenu alloc] initWithTitle:@"Fredo"];
    auto add = [&](NSString *title, SEL action) {
        [menu addItemWithTitle:title action:action keyEquivalent:@""].target = self;
    };
    if (!robot->reading() && !waiting && !field) add(@"Preguntarle a Fredo", @selector(askFredo));
    if (ui->screen() == fredo::Ui::Screen::Face)
        add(@"Aplicaciones", @selector(apps));
    else
        add(@"Volver", @selector(back));
    if (robot->unread())
        add(@"Buzón", @selector(inbox));
    [menu addItem:NSMenuItem.separatorItem];
    [menu addItemWithTitle:@"Configuración" action:nullptr keyEquivalent:@""].submenu = [self settingsMenu];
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
int testPetPlacement(fredo::Ui &ui) {
    @autoreleasepool {
        [NSApplication sharedApplication];
        const NSRect area = NSScreen.mainScreen.visibleFrame;
        auto panel = makePetPanel();
        auto surface = [[FredoPetView alloc] initWithFrame:panel.contentView.bounds];
        panel.contentView = surface;
        surface->ui = &ui;
        surface->anchor = NSMakePoint(NSMidX(area), NSMaxY(area));
        NSString *suite = [@"com.usefredo.test." stringByAppendingString:NSUUID.UUID.UUIDString];
        NSUserDefaults *defaults = [[NSUserDefaults alloc] initWithSuiteName:suite];
        [surface loadSettings:defaults];
        surface->bodyLayer = [CALayer layer];
        if (surface->restSize != 140 || surface->opacity != 100) return 1;
        NSMenu *settings = [surface settingsMenu];
        NSInteger index = 0;
        for (NSInteger size : sizes) {
            [settings.itemArray[0].submenu.itemArray[0].submenu performActionForItemAtIndex:index++];
            [surface applyAppearance:1];
            const auto point = localPoint(NSMakePoint(extent / 2 + size * unit / 2, extent / 2), surface->scale);
            if (std::abs(point.x - (extent / 2 + 70 * unit) * side / extent) > .5)
                return 1;
        }
        NSMenu *character = settings.itemArray[0].submenu;
        [character.itemArray[0].submenu performActionForItemAtIndex:0];
        [character.itemArray[1].submenu performActionForItemAtIndex:4];
        [character performActionForItemAtIndex:2];
        [surface loadSettings:[[NSUserDefaults alloc] initWithSuiteName:suite]];
        [defaults removePersistentDomainForName:suite];
        if (surface->restSize != 80 || surface->opacity != 60 || !surface->ui->eyesOnly) return 1;
        [surface change:@{@"eyes": @NO}];
        // What the app sends: only offered values, and the rest stays.
        [surface change:@{@"size": @81, @"opacity": @"x", @"eyes": @YES}];
        if (surface->restSize != 80 || surface->opacity != 60 || !surface->ui->eyesOnly) return 1;
        [surface change:@{@"size": @120, @"eyes": @NO}];
        if (surface->restSize != 120 || surface->ui->eyesOnly) return 1;
        [surface change:@{@"size": @80}];
        for (float height : {140.f, 254.f, 394.f, 140.f}) {
            shape.open.value = height == 140 ? 0 : 1;
            [surface applyAppearance:0];
            const CGFloat expected = height == 140 ? 80 : height;
            if (std::abs(surface->scale * height - expected) > .01 ||
                std::abs(surface->bodyLayer.opacity - (height == 140 ? .6 : 1)) > .01)
                return 1;
            shape.height = height;
            [surface place];
            CGFloat gap = NSMaxY(area) - (NSMidY(panel.frame) + expected * unit / 2);
            printf("Pet height %.0f, top gap %.1f pt\n", expected, gap);
            if (std::abs(gap) > .5)
                return 1;
        }
        return 0;
    }
}

int runPet(fredo::Ui &ui, const fredo::Ui::Pixel *rgb, bool (*render)(uint32_t)) {
    @autoreleasepool {
        [NSApplication sharedApplication];
        [NSApp setActivationPolicy:NSApplicationActivationPolicyAccessory];
        ui.setAdaptive(&shape);
        // The desktop app writes its key on our stdin, then settings, and holds it
        // open: when the app goes, however it goes, so does the pet.
        ui.agentSetup = !std::getenv("FREDO_APP");
        if (!ui.agentSetup) {
            std::string key;
            if (!std::getline(std::cin, key)) return 0;
            hub::setKey(key);
        }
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
        // "Responder" on an agent's answer card (the hub's REPLY_KEY button).
        robot.tapContext = (__bridge void *)surface;
        robot.onViewTap = [](const char *key, int, void *context) {
            if (std::string(key) != "reply") return;
            FredoPetView *view = (__bridge FredoPetView *)context;
            dispatch_async(dispatch_get_main_queue(), ^{ [view replyFredo]; });
        };
        ui.settingContext = (__bridge void *)surface;
        ui.onSetting = [](const char *key, int index, double value, void *ctx) {
            FredoPetView *view = (__bridge FredoPetView *)ctx;
            if (!strcmp(key,"size")) {
                view->restSize = lround(value / unit);
                [view saveSettings];
            } else if (!strcmp(key,"opacity")) {
                view->opacity = lround(value);
                [view saveSettings];
            } else if (!strcmp(key,"eyes")) {
                [view saveSettings];
            } else if (!strcmp(key,"settings")) {
                dispatch_async(dispatch_get_main_queue(), ^{
                    if (!index && view->ui->agentSetup) [view connectAgents];
                    else [[view agentMenu] popUpMenuPositioningItem:nil atLocation:view.window.mouseLocationOutsideOfEventStream inView:view];
                });
            }
        };
        surface->welcome.context = (__bridge void *)surface;
        surface->welcome.onChange = [](const char *key, int index, double, void *ctx) {
            const BOOL connect = !strcmp(key, "connect");
            if (!connect && strcmp(key, "finish")) return;
            FredoPetView *view = (__bridge FredoPetView *)ctx;
            dispatch_async(dispatch_get_main_queue(), ^{ [view welcomeAction:connect index:index]; });
        };
        surface->renderFrame = render;
        surface->rgb = rgb;
        surface->epoch = CACurrentMediaTime();

        surface.wantsLayer = YES;
        surface.layer.opaque = NO;
        surface->bodyLayer = [CALayer layer];
        surface->bodyLayer.frame = surface.bounds;
        surface->bodyLayer.contentsScale = side / extent;
        surface->bodyLayer.minificationFilter = kCAFilterTrilinear;
        [surface.layer addSublayer:surface->bodyLayer];
        [surface loadSettings:[[NSUserDefaults alloc] initWithSuiteName:@"com.usefredo.pet"]];
        panel.contentView = surface;
        auto area = NSScreen.mainScreen.visibleFrame;
        CGFloat inset = surface->restSize * unit / 2 + margin;
        surface->anchor = NSMakePoint(NSMaxX(area) - inset, NSMinY(area) + inset);
        [surface restorePlace];
        [surface tick];
        [panel orderFrontRegardless];
        if (!ui.agentSetup) {
            [surface report];
            std::thread([surface] {
                for (std::string line; std::getline(std::cin, line);) @autoreleasepool {
                    NSData *data = [NSData dataWithBytes:line.data() length:line.size()];
                    id settings = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
                    if ([settings isKindOfClass:NSDictionary.class])
                        dispatch_async(dispatch_get_main_queue(), ^{ [surface change:settings]; });
                }
                dispatch_async(dispatch_get_main_queue(), ^{ [NSApp terminate:nil]; });
            }).detach();
        }
        NSArray *args = NSProcessInfo.processInfo.arguments;
        if (ui.agentSetup && ![surface->preferences boolForKey:@"Onboarded"] && ![args containsObject:@"--question"])
            [surface onboard:@[]];
        else [surface reloadAgents];
        if (args.count == 3 && [args[1] isEqual:@"--question"]) {
            dispatch_after(dispatch_time(DISPATCH_TIME_NOW, NSEC_PER_SEC), dispatch_get_main_queue(), ^{
                [surface askFredo];
                if (!surface->field) return;
                surface->field.stringValue = args[2];
                dispatch_after(dispatch_time(DISPATCH_TIME_NOW, NSEC_PER_SEC), dispatch_get_main_queue(), ^{
                    if (surface->field) [surface submitQuestion:surface->field];
                });
            });
        }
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
