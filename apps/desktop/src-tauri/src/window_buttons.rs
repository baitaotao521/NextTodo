//! The main window's three buttons, over the page at its top left, their middle as far from the top as the
//! middle column's buttons' (docs/desktop.md#窗口和图标). AppKit puts them back where it has them in a title bar
//! of its own as it lays the bar out again: as the window's size or title changes, as it turns light or dark,
//! and more; Tauri's `trafficLightPosition` puts them back only as the window draws, which some of those
//! don't make it do. So they are put back each time AppKit has moved them.

use std::ptr::NonNull;

use block2::RcBlock;
use objc2_app_kit::{NSView, NSViewFrameDidChangeNotification, NSWindow, NSWindowButton, NSWindowStyleMask};
use objc2_foundation::{NSNotification, NSNotificationCenter, NSOperationQueue};
use tauri::WebviewWindow;

use crate::widget::ns_window;

/// From the window's left to the close button's.
const LEFT: f64 = 18.0;
/// From the window's top to the buttons' middle: the phone layout's bar is 56 high (styles/desktop.css).
const MIDDLE: f64 = 28.0;

/// Puts them in their place, and again whenever AppKit moves them or their bar. On the main thread.
pub fn keep(window: &WebviewWindow) {
    let ns = ns_window(window).expect("just made");
    place(&ns);
    let close = ns.standardWindowButton(NSWindowButton::CloseButton).expect("the window has a title bar");
    let bar = bar(&close);
    let views: [&NSView; 2] = [&close, &bar];
    for view in views {
        view.setPostsFrameChangedNotifications(true);
        let window = window.clone();
        // As AppKit lays the bar out, it moves them back after each move until it is done: so once it is.
        let moved = RcBlock::new(move |_: NonNull<NSNotification>| {
            let window = window.clone();
            let again = RcBlock::new(move || {
                if let Some(ns) = ns_window(&window) {
                    place(&ns);
                }
            });
            // SAFETY: the block holds only a WebviewWindow, which is Send.
            #[expect(unsafe_code, reason = "objc2-foundation marks it unsafe for a block that may not be Send")]
            unsafe {
                NSOperationQueue::mainQueue().addOperationWithBlock(&again);
            }
        });
        // SAFETY: the block holds only a WebviewWindow, which is Send; with no queue, it runs where the view
        // posts it, on the main thread. The center keeps it as long as the window is, which it is till the app
        // quits: closing it only hides it.
        #[expect(unsafe_code, reason = "objc2-foundation marks it unsafe for a block that may not be Send")]
        unsafe {
            NSNotificationCenter::defaultCenter().addObserverForName_object_queue_usingBlock(
                Some(NSViewFrameDidChangeNotification),
                Some(view.as_ref()),
                None,
                &moved,
            );
        }
    }
}

/// The buttons put in their place, unless they are there or the window is full screen, where they are in the
/// bar the system brings down from the top.
fn place(window: &NSWindow) {
    if window.styleMask().contains(NSWindowStyleMask::FullScreen) {
        return;
    }
    let buttons = [NSWindowButton::CloseButton, NSWindowButton::MiniaturizeButton, NSWindowButton::ZoomButton]
        .map(|b| window.standardWindowButton(b).expect("the window has a title bar"));
    let close = &buttons[0];
    let seen = close.convertRect_toView(close.bounds(), None);
    // The bar is as high as AppKit has it, the buttons as far from its bottom: a higher bar has them lower.
    let lower = MIDDLE - (window.frame().size.height - seen.origin.y - seen.size.height / 2.0);
    let right = LEFT - close.frame().origin.x;
    if lower == 0.0 && right == 0.0 {
        return;
    }
    let bar = bar(close);
    let mut frame = bar.frame();
    frame.size.height += lower;
    frame.origin.y -= lower;
    bar.setFrame(frame);
    for button in &buttons {
        let mut at = button.frame().origin;
        at.x += right;
        button.setFrameOrigin(at);
    }
}

/// What holds the title bar, the buttons and all, along the window's top.
fn bar(close: &NSView) -> objc2::rc::Retained<NSView> {
    // SAFETY: the window holds its title bar, on the main thread, where nothing takes it away meanwhile.
    #[expect(unsafe_code, reason = "objc2-app-kit marks it unsafe as AppKit doesn't retain a view's superview")]
    unsafe { close.superview().and_then(|v| v.superview()) }.expect("the buttons are in the title bar")
}
