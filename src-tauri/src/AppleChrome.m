// AppKit owns the controls and their materials. The web view owns route state.
#import <AppKit/AppKit.h>
#import <WebKit/WebKit.h>
#import <QuartzCore/QuartzCore.h>
#import <objc/runtime.h>

static NSImage *symbol(NSString *name, CGFloat size) {
    NSImage *image = [NSImage imageWithSystemSymbolName:name accessibilityDescription:nil];
    return [image imageWithSymbolConfiguration:
        [NSImageSymbolConfiguration configurationWithPointSize:size weight:NSFontWeightSemibold]];
}

// Render from the current system at runtime. The web bundle contains no Apple glyphs.
static void installSymbols(WKWebView *web) {
    NSDictionary *symbols = @{
        @"play":@"play.fill", @"pause":@"pause.fill", @"arrow-left":@"chevron.left",
        @"chevron-left":@"chevron.left", @"chevron-right":@"chevron.right",
        @"bookmark":@"bookmark", @"star":@"bookmark", @"plus":@"plus", @"check":@"checkmark",
        @"search":@"magnifyingglass", @"settings":@"gearshape",
        @"download":@"arrow.down.circle", @"trash-2":@"trash", @"film":@"film",
        @"volume-2":@"speaker.wave.2.fill", @"volume-x":@"speaker.slash.fill",
        @"rotate-ccw":@"gobackward.10", @"rotate-cw":@"goforward.10", @"skip-forward":@"forward.end.fill",
        @"maximize-2":@"arrow.up.left.and.arrow.down.right", @"picture-in-picture-2":@"pip.enter",
        @"x":@"xmark", @"folder-open":@"folder", @"clock":@"clock",
        @"sliders-horizontal":@"slider.horizontal.3", @"hard-drive":@"internaldrive",
        @"alert-triangle":@"exclamationmark.triangle", @"copy":@"doc.on.doc",
        @"book-open":@"book", @"heart":@"heart", @"layers":@"square.stack.3d.up",
        @"file-plus-2":@"doc.badge.plus", @"external-link":@"arrow.up.right",
        @"layout-grid":@"square.grid.2x2", @"house":@"house", @"arrow-right":@"arrow.right",
        @"bookmark-filled":@"bookmark.fill", @"captions":@"captions.bubble", @"languages":@"translate",
        @"log-out":@"rectangle.portrait.and.arrow.right", @"shield-check":@"checkmark.shield",
        @"user-plus":@"person.badge.plus", @"users":@"person.2"
    };
    NSMutableString *rules = [NSMutableString string];
    for (NSString *key in symbols) {
        NSImage *icon = symbol(symbols[key], 42);
        if (!icon) continue;
        NSBitmapImageRep *bitmap = [NSBitmapImageRep imageRepWithData:icon.TIFFRepresentation];
        NSData *data = [bitmap representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
        if (!data) continue;
        NSString *selector = [key isEqual:@"bookmark-filled"] ? @"svg.lucide-star[fill='currentColor']" :
            [@"svg.lucide-" stringByAppendingString:key];
        [rules appendFormat:@"%@{background-color:currentColor;-webkit-mask:url(data:image/png;base64,%@) center/contain no-repeat;}%@>*{visibility:hidden;}",
             selector,[data base64EncodedStringWithOptions:0],selector];
    }
    NSData *payload = [NSJSONSerialization dataWithJSONObject:@[rules] options:0 error:nil];
    NSString *json = [[NSString alloc] initWithData:payload encoding:NSUTF8StringEncoding];
    [web evaluateJavaScript:[NSString stringWithFormat:
        @"(()=>{if(document.getElementById('system-symbols'))return;const s=document.createElement('style');s.id='system-symbols';s.textContent=%@[0];document.head.append(s)})()",json] completionHandler:nil];
}

#if __MAC_OS_X_VERSION_MAX_ALLOWED >= 260000
API_AVAILABLE(macos(26.0))
@interface ADToolbar : NSObject
@property(nonatomic,weak) WKWebView *web;
@property(nonatomic,strong) NSArray<NSGlassEffectView *> *groups;
@property(nonatomic,strong) NSMutableArray<NSButton *> *buttons;
@property(nonatomic,strong) NSView *selection;
@end

@implementation ADToolbar
- (void)activate:(NSButton *)sender {
    // Tags are fixed indexes into the route table in App.tsx.
    NSString *script = [NSString stringWithFormat:
        @"window.dispatchEvent(new CustomEvent('ani-navigate',{detail:%ld}))",(long)sender.tag];
    [self.web evaluateJavaScript:script completionHandler:nil];
}

- (NSGlassEffectView *)group:(CGFloat)width {
    NSGlassEffectView *glass = [[NSGlassEffectView alloc] initWithFrame:NSMakeRect(0,0,width,46)];
    glass.cornerRadius = 23;
    glass.style = NSGlassEffectViewStyleRegular;
#if __MAC_OS_X_VERSION_MAX_ALLOWED >= 270000
    if (@available(macOS 27.0,*)) glass.effectIsInteractive = YES;
#endif
    glass.contentView = [[NSView alloc] initWithFrame:glass.bounds];
    glass.translatesAutoresizingMaskIntoConstraints = NO;
    NSView *host = self.web.superview;
    [host addSubview:glass positioned:NSWindowAbove relativeTo:self.web];
    [NSLayoutConstraint activateConstraints:@[
        [glass.bottomAnchor constraintEqualToAnchor:self.web.bottomAnchor constant:-22],
        [glass.widthAnchor constraintEqualToConstant:width],
        [glass.heightAnchor constraintEqualToConstant:46]
    ]];
    return glass;
}

- (instancetype)initWithWeb:(WKWebView *)web {
    if (!(self = [super init])) return nil;
    self.web = web;
    self.buttons = [NSMutableArray array];
    NSArray *titles = @[@"Home", @"Browse", @"My List", @"Downloads", @"Manga", @"Sources", @"Search", @"Settings"];
    NSArray *icons = @[@"house.fill",@"square.grid.2x2.fill",@"bookmark.fill",@"arrow.down.circle.fill",@"book.fill",@"square.stack.3d.up.fill",@"magnifyingglass",@"gearshape.fill"];
    CGFloat widths[] = {84,94,92,122,90,100,46,46};
    NSGlassEffectView *tabs = [self group:592];
    NSGlassEffectView *search = [self group:46];
    NSGlassEffectView *settings = [self group:46];
    self.groups = @[tabs, search, settings];
    [NSLayoutConstraint activateConstraints:@[
        [tabs.centerXAnchor constraintEqualToAnchor:web.centerXAnchor],
        [settings.trailingAnchor constraintEqualToAnchor:web.trailingAnchor constant:-25],
        [search.trailingAnchor constraintEqualToAnchor:settings.leadingAnchor constant:-9],
    ]];
    self.selection = [[NSView alloc] initWithFrame:NSMakeRect(5,5,widths[0],36)];
    self.selection.wantsLayer = YES;
    self.selection.layer.cornerRadius = 18;
    self.selection.layer.backgroundColor = [NSColor colorWithWhite:1 alpha:0.20].CGColor;
    [tabs.contentView addSubview:self.selection];
    CGFloat x = 5;
    for (NSInteger i = 0; i < 8; i++) {
        NSButton *button = [NSButton buttonWithTitle:(i<6?titles[i]:@"") image:symbol(icons[i], i<6?14:17)
            target:self action:@selector(activate:)];
        button.tag = i;
        button.bordered = NO;
        button.imageHugsTitle = YES;
        button.imagePosition = i < 6 ? NSImageLeading : NSImageOnly;
        button.font = [NSFont systemFontOfSize:13 weight:NSFontWeightSemibold];
        button.contentTintColor = NSColor.whiteColor;
        button.toolTip = titles[i];
        [button setAccessibilityLabel:titles[i]];
        button.frame = i<6 ? NSMakeRect(x,5,widths[i],36) : NSMakeRect(0,0,46,46);
        [self.groups[i<6 ? 0 : i-5].contentView addSubview:button];
        [self.buttons addObject:button];
        x += widths[i];
    }
    return self;
}

- (void)update:(NSInteger)index hidden:(BOOL)hidden downloads:(NSUInteger)downloads {
    for (NSView *group in self.groups) group.hidden = hidden;
    self.buttons[3].toolTip = [NSString stringWithFormat:@"Downloads (%lu)",(unsigned long)downloads];
    self.selection.hidden = index >= 6 || index < 0;
    if (!self.selection.hidden) {
        NSRect frame = self.buttons[index].frame;
        if (NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceMotion || hidden) {
            self.selection.frame = frame;
        } else {
            [NSAnimationContext runAnimationGroup:^(NSAnimationContext *context) {
                context.duration = 0.22;
                context.timingFunction = [CAMediaTimingFunction functionWithName:kCAMediaTimingFunctionEaseOut];
                self.selection.animator.frame = frame;
            } completionHandler:nil];
        }
    }
    for (NSButton *button in self.buttons) {
        [button setAccessibilityValue:button.tag == index ? @"Selected" : @""];
        button.contentTintColor = button.tag == index && index >= 6 ? NSColor.systemBlueColor : NSColor.whiteColor;
    }
}
@end
#endif

void ani_update_toolbar(void *raw, int index, bool hidden, unsigned int downloads) {
    WKWebView *web = (__bridge WKWebView *)raw;
    if (!web.superview) return;
    static char installedKey;
    if (!objc_getAssociatedObject(web, &installedKey)) {
        installSymbols(web);
        objc_setAssociatedObject(web, &installedKey, @YES, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    }
#if __MAC_OS_X_VERSION_MAX_ALLOWED >= 260000
    if (@available(macOS 26.0,*)) {
        static char toolbarKey;
        ADToolbar *bar = objc_getAssociatedObject(web, &toolbarKey);
        if (!bar) {
            bar = [[ADToolbar alloc] initWithWeb:web];
            objc_setAssociatedObject(web, &toolbarKey, bar, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
        }
        [bar update:index hidden:hidden downloads:downloads];
        [web evaluateJavaScript:@"document.documentElement.classList.add('native-toolbar')" completionHandler:nil];
    }
#endif
}
