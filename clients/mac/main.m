#import <Cocoa/Cocoa.h>
#import <WebKit/WebKit.h>
#include "TitleHit.h"

static NSString *const Name = @"最强英语自习室";
static NSString *const Home = @"http://127.0.0.1:8008/";
static BOOL isStudyURL(NSURL *url) {
    NSURL *home = [NSURL URLWithString:Home];
    return ![url user] && ![url password] && [[url scheme] isEqual:[home scheme]]
        && [[url host] isEqual:[home host]]
        && ((!url.port && !home.port) || [url.port isEqual:home.port]);
}

static NSMenu *submenu(NSMenu *parent, NSString *title) {
    NSMenu *menu = [[[NSMenu alloc] initWithTitle:title] autorelease];
    [[parent addItemWithTitle:title action:NULL keyEquivalent:@""] setSubmenu:menu];
    return menu;
}

// Only the main learning window uses a transparent, integrated title bar.
// Its WKWebView fills the entire window, so a normal WebKit mouse handler
// cannot stand in for native AppKit window dragging.
@interface StudyWindow : NSWindow {
    SainTitleLayout layout;
}
- (void)updateTitleLayout:(id)payload;
@end

@implementation StudyWindow
- (void)updateTitleLayout:(id)payload {
    if (![payload isKindOfClass:[NSArray class]] || [(NSArray *)payload count]!=10) return;
    double v[10];
    for (NSUInteger i=0; i<10; ++i) {
        id number=[(NSArray *)payload objectAtIndex:i];
        if (![number isKindOfClass:[NSNumber class]]) return;
        v[i]=[number doubleValue];
        if (!(v[i]>=-32768 && v[i]<=32768)) return;
    }
    NSRect bounds=[[self contentView] bounds];
    if (v[0]<=0 || v[1]<0 || v[1]>56 || v[2]>v[4] || v[3]>v[5] ||
        v[6]>v[8] || v[7]>v[9]) return;
    double scale=bounds.size.width / v[0];
    if (scale<0.5 || scale>3.0) return;
    layout=(SainTitleLayout){bounds.size.width, v[1]*scale,
        {v[2]*scale,v[3]*scale,v[4]*scale,v[5]*scale},
        {v[6]*scale,v[7]*scale,v[8]*scale,v[9]*scale},1};
}
- (void)sendEvent:(NSEvent *)event {
    if ([event type]==NSEventTypeLeftMouseDown &&
        ([self styleMask] & NSWindowStyleMaskFullSizeContentView) &&
        !([self styleMask] & NSWindowStyleMaskFullScreen) &&
        !([event modifierFlags] & NSEventModifierFlagControl) && ![self attachedSheet]) {
        NSView *view=[self contentView];
        NSRect bounds=[view bounds];
        NSPoint point=[view convertPoint:[event locationInWindow] fromView:nil];
        double x=point.x-bounds.origin.x, y=point.y-bounds.origin.y;
        if (![view isFlipped]) y=bounds.size.height-y;
        if (sainDraggable(layout,bounds.size.width,x,y)) {
            if ([event clickCount]==2) [self performZoom:nil];
            else [self performWindowDragWithEvent:event];
            return;
        }
    }
    [super sendEvent:event];
}
@end

@interface StudyApp : NSObject <NSApplicationDelegate, WKUIDelegate, WKNavigationDelegate, WKDownloadDelegate, WKScriptMessageHandler> {
    StudyWindow *mainWindow;
    WKWebView *study;
    BOOL reporting;
}
@end

@implementation StudyApp
- (void)userContentController:(WKUserContentController *)controller didReceiveScriptMessage:(WKScriptMessage *)message {
    if ([message webView]!=study || ![[message frameInfo] isMainFrame] ||
        !isStudyURL([study URL])) return;
    [mainWindow updateTitleLayout:[message body]];
}
- (void)toggleNativeTitle:(NSMenuItem *)item {
    NSUInteger mask=[mainWindow styleMask];
    if (mask & NSWindowStyleMaskFullScreen) return;
    BOOL standard=(mask & NSWindowStyleMaskFullSizeContentView)!=0;
    [mainWindow setStyleMask:mask ^ NSWindowStyleMaskFullSizeContentView];
    [mainWindow setTitleVisibility:standard ? NSWindowTitleVisible : NSWindowTitleHidden];
    [mainWindow setTitlebarAppearsTransparent:!standard];
    [item setState:standard ? 1 : 0];
    [mainWindow makeKeyAndOrderFront:nil];
}
- (void)centerStudy:(id)sender {
    if (!([mainWindow styleMask] & NSWindowStyleMaskFullScreen)) [mainWindow center];
    [mainWindow makeKeyAndOrderFront:nil];
}
- (void)navigate:(NSString *)url {
    [mainWindow makeKeyAndOrderFront:nil];
    [study loadRequest:[NSURLRequest requestWithURL:[NSURL URLWithString:url]]];
}
- (void)home:(id)sender { [self navigate:Home]; }
- (void)catalog:(id)sender {
    [mainWindow makeKeyAndOrderFront:nil];
    if (isStudyURL([study URL])) [study evaluateJavaScript:@"window.dispatchEvent(new Event('sain:catalog'))" completionHandler:nil];
}
- (void)focusLesson:(id)sender {
    [mainWindow makeKeyAndOrderFront:nil];
    if (isStudyURL([study URL])) [study evaluateJavaScript:@"window.dispatchEvent(new Event('sain:focus'))" completionHandler:nil];
}
- (void)account:(id)sender { [self navigate:[Home stringByAppendingString:@"_eg/account"]]; }
- (void)refresh:(id)sender {
    if ([study URL]) [study reload]; else [self home:nil];
}
- (void)menu {
    NSMenu *bar = [[NSMenu new] autorelease];
    NSMenu *app = submenu(bar, Name);
    [app addItemWithTitle:@"关于自习室" action:@selector(orderFrontStandardAboutPanel:) keyEquivalent:@""];
    [app addItemWithTitle:@"隐藏自习室" action:@selector(hide:) keyEquivalent:@"h"];
    [app addItemWithTitle:@"退出自习室" action:@selector(terminate:) keyEquivalent:@"q"];
    NSMenu *learn = submenu(bar, @"学习");
    [[learn addItemWithTitle:@"回到首页" action:@selector(home:) keyEquivalent:@""] setTarget:self];
    [[learn addItemWithTitle:@"搜索课程" action:@selector(catalog:) keyEquivalent:@"k"] setTarget:self];
    [[learn addItemWithTitle:@"切换专注模式" action:@selector(focusLesson:) keyEquivalent:@"F"] setTarget:self];
    [[learn addItemWithTitle:@"刷新" action:@selector(refresh:) keyEquivalent:@"r"] setTarget:self];
    [[learn addItemWithTitle:@"当前登录设备" action:@selector(account:) keyEquivalent:@""] setTarget:self];
    NSMenu *edit = submenu(bar, @"编辑");
    [edit addItemWithTitle:@"撤销" action:@selector(undo:) keyEquivalent:@"z"];
    [edit addItemWithTitle:@"重做" action:@selector(redo:) keyEquivalent:@"Z"];
    [edit addItemWithTitle:@"剪切" action:@selector(cut:) keyEquivalent:@"x"];
    [edit addItemWithTitle:@"拷贝" action:@selector(copy:) keyEquivalent:@"c"];
    [edit addItemWithTitle:@"粘贴" action:@selector(paste:) keyEquivalent:@"v"];
    [edit addItemWithTitle:@"全选" action:@selector(selectAll:) keyEquivalent:@"a"];
    NSMenu *window = submenu(bar, @"窗口");
    [[window addItemWithTitle:@"使用系统标题栏" action:@selector(toggleNativeTitle:) keyEquivalent:@""] setTarget:self];
    [[window addItemWithTitle:@"主窗口居中" action:@selector(centerStudy:) keyEquivalent:@""] setTarget:self];
    [window addItemWithTitle:@"最小化" action:@selector(performMiniaturize:) keyEquivalent:@"m"];
    [window addItemWithTitle:@"切换全屏" action:@selector(toggleFullScreen:) keyEquivalent:@""];
    [window addItemWithTitle:@"关闭窗口" action:@selector(performClose:) keyEquivalent:@"w"];
    [[NSApplication sharedApplication] setMainMenu:bar];
}
- (WKWebView *)openWindow:(WKWebViewConfiguration *)config primary:(BOOL)primary {
    NSRect frame = primary ? NSMakeRect(0,0,1290,800) : NSMakeRect(0,0,930,780);
    NSWindow *w = [(primary ? [StudyWindow alloc] : [NSWindow alloc]) initWithContentRect:frame
        styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable |
                  NSWindowStyleMaskMiniaturizable | NSWindowStyleMaskResizable | (primary ? NSWindowStyleMaskFullSizeContentView : 0)
        backing:NSBackingStoreBuffered defer:NO];
    if (primary) {
        mainWindow = (StudyWindow *)w;
        [w setMovable:YES];
        [w setTitlebarAppearsTransparent:YES];
        [w setTitleVisibility:NSWindowTitleHidden];
    }
    [w setReleasedWhenClosed:!primary];
    [w setTitle:primary ? Name : @"教材与练习 · 最强英语自习室"];
    [w setMinSize:(NSSize){560,420}];
    WKWebView *view = [[[WKWebView alloc] initWithFrame:[[w contentView] bounds]
                                        configuration:config] autorelease];
    [view setAutoresizingMask:NSViewWidthSizable | NSViewHeightSizable];
    [view setUIDelegate:self];
    [view setNavigationDelegate:self];
    [view setAllowsBackForwardNavigationGestures:YES];
    [w setContentView:view];
    [w center];
    if (primary) [w setFrameAutosaveName:@"SainStudyMain"];
    [w makeKeyAndOrderFront:nil];
    [w makeFirstResponder:view];
    return view;
}
- (void)applicationDidFinishLaunching:(NSNotification *)note {
    [self menu];
    WKWebViewConfiguration *cfg = [[WKWebViewConfiguration new] autorelease];
    NSString *version=[[NSBundle mainBundle] objectForInfoDictionaryKey:@"CFBundleShortVersionString"];
    [cfg setApplicationNameForUserAgent:[@"SainStudyDesktop/" stringByAppendingString:version]];
    NSString *path=[[NSBundle mainBundle] pathForResource:@"TitleRegions" ofType:@"js"];
    NSString *script=path ? [NSString stringWithContentsOfFile:path encoding:NSUTF8StringEncoding error:NULL] : nil;
    if (script) {
        script = [script stringByReplacingOccurrencesOfString:@"__STUDY_HOME__" withString:Home];
        WKUserContentController *controller=[cfg userContentController];
        [controller addScriptMessageHandler:self name:@"sainTitleLayout"];
        WKUserScript *regions=[[[WKUserScript alloc] initWithSource:script
           injectionTime:WKUserScriptInjectionTimeAtDocumentEnd forMainFrameOnly:YES] autorelease];
        [controller addUserScript:regions];
    }
    [cfg setMediaTypesRequiringUserActionForPlayback:0];
    study = [self openWindow:cfg primary:YES];
    [self home:nil];
    [[NSApplication sharedApplication] activateIgnoringOtherApps:YES];
}
- (BOOL)applicationShouldTerminateAfterLastWindowClosed:(NSApplication *)app { return YES; }
- (BOOL)applicationShouldHandleReopen:(NSApplication *)app hasVisibleWindows:(BOOL)visible {
    [mainWindow makeKeyAndOrderFront:nil];
    return YES;
}
- (WKWebView *)webView:(WKWebView *)view createWebViewWithConfiguration:(WKWebViewConfiguration *)config
   forNavigationAction:(WKNavigationAction *)action windowFeatures:(WKWindowFeatures *)features {
    if (isStudyURL([[action request] URL])) return [self openWindow:config primary:NO];
    return nil;
}
- (void)webView:(WKWebView *)view decidePolicyForNavigationAction:(WKNavigationAction *)action
    decisionHandler:(void (^)(WKNavigationActionPolicy))reply {
    NSURL *url = [[action request] URL];
    if (isStudyURL([view URL]) && [action shouldPerformDownload] &&
        (isStudyURL(url) || [[url absoluteString] hasPrefix:@"data:image/png;base64,"] ||
         [[url absoluteString] hasPrefix:[@"blob:" stringByAppendingString:Home]])) {
        reply(WKNavigationActionPolicyDownload);
    } else if (isStudyURL(url) || [[url absoluteString] isEqualToString:@"about:blank"] ||
        [[url absoluteString] hasPrefix:[@"blob:" stringByAppendingString:Home]]) {
        reply(WKNavigationActionPolicyAllow);
    } else {
        if (![action targetFrame] && [[[url scheme] lowercaseString] isEqualToString:@"https"])
            [[NSWorkspace sharedWorkspace] openURL:url];
        reply(WKNavigationActionPolicyCancel);
    }
}
- (void)webView:(WKWebView *)view navigationAction:(WKNavigationAction *)action didBecomeDownload:(WKDownload *)download {
    [download setDelegate:self];
}
- (void)download:(WKDownload *)download decideDestinationUsingResponse:(NSURLResponse *)response
    suggestedFilename:(NSString *)name completionHandler:(void (^)(NSURL *))reply {
    NSSavePanel *panel = [NSSavePanel savePanel];
    [panel setNameFieldStringValue:name];
    reply([panel runModal] == 1 ? [panel URL] : nil);
}
- (void)webView:(WKWebView *)view runOpenPanelWithParameters:(WKOpenPanelParameters *)parameters
    initiatedByFrame:(WKFrameInfo *)frame completionHandler:(void (^)(NSArray *))reply {
    if (![frame isMainFrame] || !isStudyURL([view URL])) { reply(nil); return; }
    NSOpenPanel *panel = [NSOpenPanel openPanel];
    [panel setAllowsMultipleSelection:[parameters allowsMultipleSelection]];
    reply([panel runModal] == 1 ? [panel URLs] : nil);
}
- (void)connectionError {
    if (reporting) return;
    reporting = YES;
    NSAlert *alert = [[NSAlert new] autorelease];
    [alert setMessageText:@"暂时无法打开自习室"];
    [alert setInformativeText:@"请检查网络，并确认运行英语站的 Windows 电脑已开机，服务器已启动。"];
    [alert addButtonWithTitle:@"重新连接"];
    [alert addButtonWithTitle:@"稍后再试"];
    NSInteger result = [alert runModal];
    reporting = NO;
    if (result == NSAlertFirstButtonReturn) [self home:nil];
}
- (void)webView:(WKWebView *)view didFailProvisionalNavigation:(WKNavigation *)nav withError:(NSError *)err {
    if ([err code] != NSURLErrorCancelled && [err code] != 102) [self connectionError];
}
- (void)webView:(WKWebView *)view didFailNavigation:(WKNavigation *)nav withError:(NSError *)err {
    if ([err code] != NSURLErrorCancelled && [err code] != 102) [self connectionError];
}
- (void)webView:(WKWebView *)view decidePolicyForNavigationResponse:(WKNavigationResponse *)response
    decisionHandler:(void (^)(WKNavigationResponsePolicy))reply {
    NSURLResponse *r = [response response];
    BOOL unavailable = [response isForMainFrame] && [r isKindOfClass:[NSHTTPURLResponse class]]
        && [(NSHTTPURLResponse *)r statusCode] >= 500;
    reply(unavailable ? WKNavigationResponsePolicyCancel : WKNavigationResponsePolicyAllow);
    if (unavailable) [self connectionError];
}
- (void)webViewWebContentProcessDidTerminate:(WKWebView *)view { [view reload]; }
@end

int main(void) {
    @autoreleasepool {
        NSApplication *app = [NSApplication sharedApplication];
        [app setActivationPolicy:NSApplicationActivationPolicyRegular];
        StudyApp *delegate = [StudyApp new];
        [app setDelegate:delegate];
        [app run];
        [delegate release];
    }
    return 0;
}
