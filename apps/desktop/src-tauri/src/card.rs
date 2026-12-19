//! The reminder card: reminders shown at a corner of the screen in a window of their own until handled,
//! rather than as notifications, which Windows takes out of sight in seconds and either system holds back
//! without the user's leave. Its page shows what `reminders.rs` has on it; the tray icon is marked while
//! some wait. See docs/desktop.md#弹窗提醒.

use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use nexttodo_core::tr;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

pub const LABEL: &str = "reminders";

/// Its width in logical pixels: the cards' 360, and the room around them where the page draws their shadow,
/// 12 each way, which is also their margin from the screen's edges (desktop.css): the window is clear outside
/// the cards and has no shadow of its own, so that stacked ones each have theirs.
const WIDTH: f64 = 384.0;

/// What has its page show what is on it now.
const CHANGED: &str = "cards-changed";

/// Whether it is being made: updates close together make it once.
static MAKING: AtomicBool = AtomicBool::new(false);

/// Has the card and the tray icon follow the `waiting` reminders on it: the card in sight when
/// `showing`, closed otherwise. On the main thread, where the window and the tray are; the window is made
/// on another, as making one on it waits for itself on Windows.
pub fn update(app: &AppHandle, waiting: usize, showing: bool) {
    let handle = app.clone();
    let updated = app.run_on_main_thread(move || {
        if let Err(e) = mark(&handle, waiting) {
            tracing::warn!("tray icon not marked: {e}");
        }
        match handle.get_webview_window(LABEL) {
            Some(_) if showing => {
                if let Err(e) = handle.emit_to(LABEL, CHANGED, ()) {
                    tracing::warn!("reminder card not told: {e}");
                }
            }
            Some(card) => {
                if let Err(e) = close(card) {
                    tracing::warn!("reminder card not closed: {e}");
                }
            }
            None if showing && !MAKING.swap(true, Ordering::Relaxed) => {
                tauri::async_runtime::spawn_blocking(move || {
                    let made = build(&handle);
                    MAKING.store(false, Ordering::Relaxed);
                    if let Err(e) = made {
                        tracing::warn!("reminder card not made: {e}");
                    }
                });
            }
            None => {}
        }
    });
    if let Err(e) = updated {
        tracing::warn!("reminder card not updated: {e}");
    }
}

/// Made hidden: its page has it placed and shown once drawn. It takes no focus, also when clicked, and
/// shows on every desktop, over every window.
fn build(app: &AppHandle) -> tauri::Result<()> {
    let builder = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::default())
        .title("NextTodo")
        .inner_size(WIDTH, 160.0)
        .resizable(false)
        .minimizable(false)
        .maximizable(false)
        .decorations(false)
        .always_on_top(true)
        .visible_on_all_workspaces(true)
        .skip_taskbar(true)
        .visible(false)
        .focused(false)
        .focusable(false)
        .accept_first_mouse(true)
        .shadow(false)
        .transparent(true);
    let card = crate::common(builder).build()?;
    #[cfg(target_os = "macos")]
    {
        over_full_screen(&card)?;
        stay_behind(&card)?;
    }
    #[cfg(windows)]
    no_transitions(card.hwnd()?);
    let _ = card;
    Ok(())
}

/// Shows it over an app full screen too, as notifications do, and leaves it out of ⌘`.
#[cfg(target_os = "macos")]
fn over_full_screen(card: &WebviewWindow) -> tauri::Result<()> {
    use objc2_app_kit::NSWindowCollectionBehavior;
    let made = card.clone();
    card.run_on_main_thread(move || {
        let Some(window) = crate::widget::ns_window(&made) else { return };
        let behavior = NSWindowCollectionBehavior::FullScreenAuxiliary | NSWindowCollectionBehavior::IgnoresCycle;
        window.setCollectionBehavior(window.collectionBehavior() | behavior);
    })
}

/// Has the card answer the mouse as the window in use does while the app in use keeps the focus, which tao
/// has no settings for. A click on a window of an app behind brings the app to the front, its main window
/// with it, but not on a panel set not to: the card is set so too, with what those set, there being no public
/// way for a window. And WebKit leaves the mouse out of the page of a window other than the key window,
/// which the card can't become: such windows of tao's tell it they are, before the card shows, as WebKit
/// asks again then. AppKit and the system still know which is, and keep the focus there; tao's `is_focused`
/// says yes for the card too.
#[cfg(target_os = "macos")]
#[expect(unsafe_code, reason = "calls a private AppKit method, and adds one to tao's window class, as AppKit calls it")]
fn stay_behind(card: &WebviewWindow) -> tauri::Result<()> {
    use objc2::runtime::{AnyClass, Bool, Imp, NSObjectProtocol, Sel};
    use objc2::{ClassType, Encode, msg_send, sel};
    use objc2_app_kit::{NSView, NSWindow};
    extern "C-unwind" fn key(window: &NSWindow, _: Sel) -> Bool {
        // SAFETY: NSWindow's own answer, which takes nothing.
        Bool::new(!window.canBecomeKeyWindow() || unsafe { msg_send![super(window, NSWindow::class()), isKeyWindow] })
    }
    static ADDED: std::sync::Once = std::sync::Once::new();
    card.with_webview(|webview| {
        // SAFETY: what Wry gives as the inner web view on macOS is its WKWebView, alive while the window is.
        let view = unsafe { &*webview.inner().cast::<NSView>() };
        let window = view.window().expect("the card's web view in it");
        // As Wry has it in a window shown focused. Otherwise, shown taking itself for the key window, the
        // card picks one as if tabbed into, and WebKit marks its first button as reached with the keyboard.
        window.makeFirstResponder(Some(view));
        if window.respondsToSelector(sel!(_setPreventsActivation:)) {
            // SAFETY: it takes a BOOL, as NSPanel calls it.
            let () = unsafe { msg_send![&*window, _setPreventsActivation: true] };
        } else {
            tracing::warn!("reminder card: AppKit has no _setPreventsActivation:, a click on it brings the app to the front");
        }
        ADDED.call_once(|| {
            // SAFETY: `class` takes nothing; it answers tao's class also where KVO has put its own in between.
            let class: &AnyClass = unsafe { msg_send![&*window, class] };
            let types = std::ffi::CString::new(format!("{}@:", Bool::ENCODING)).expect("no NUL");
            // SAFETY: a function of the window and the selector, returning a BOOL, as AppKit calls isKeyWindow;
            // the class keeps it for good.
            let added = unsafe {
                let key = std::mem::transmute::<extern "C-unwind" fn(&NSWindow, Sel) -> Bool, Imp>(key);
                objc2::ffi::class_addMethod(std::ptr::from_ref(class).cast_mut(), sel!(isKeyWindow), key, types.as_ptr())
            };
            if !added.as_bool() {
                tracing::warn!("reminder card: {class:?} has isKeyWindow of its own, the card's page doesn't follow the mouse");
            }
        });
    })
}

/// It slides in and out itself, as notifications do, rather than as Windows animates windows.
#[cfg(windows)]
#[expect(unsafe_code, reason = "the windows crate marks every Win32 call unsafe; this one reads a BOOL it is given")]
fn no_transitions(card: windows::Win32::Foundation::HWND) {
    use windows::Win32::Graphics::Dwm::{DWMWA_TRANSITIONS_FORCEDISABLED, DwmSetWindowAttribute};
    let off = windows::core::BOOL(1);
    // SAFETY: the BOOL the attribute takes, alive for the call. Without it the window only animates twice.
    let _ = unsafe { DwmSetWindowAttribute(card, DWMWA_TRANSITIONS_FORCEDISABLED, (&raw const off).cast(), size_of_val(&off) as u32) };
}

/// How long it takes to slide in from beyond the screen's edge, or out of sight again, as notifications
/// do; and how often it moves meanwhile.
const SLIDE: Duration = Duration::from_millis(350);
const STEP: Duration = Duration::from_millis(16);

/// Where the card is placed, from the screen's top left in the units it is moved in, and its bottom; how far
/// to the right it is beyond the screen's edge; and its way in or out, as a part of that, if it is on one.
struct Place {
    at: (f64, f64),
    bottom: f64,
    off: f64,
    way: Option<Way>,
}

impl Place {
    /// Whether it slides in from beyond the screen's edge and back, not where the system is set to reduce
    /// motion, or one of the `screens` there now has it cross that one.
    fn slides(&self, screens: &[tauri::Monitor]) -> bool {
        let right = self.at.0 + self.off;
        let crossed =
            |[left, top, _, bottom]: [f64; 4]| (right..right + self.off).contains(&left) && top < self.bottom && self.at.1 < bottom;
        !crate::widget::dock::still() && !screens.iter().map(bounds).any(crossed)
    }
}

#[derive(Clone, Copy)]
struct Way {
    from: f64,
    to: f64,
    start: Instant,
}

impl Way {
    /// How far off it is now: going in it slows down to its place, going out it speeds up.
    fn now(self) -> f64 {
        let t = (self.start.elapsed().as_secs_f64() / SLIDE.as_secs_f64()).min(1.0);
        let eased = if self.to < self.from { 1.0 - (1.0 - t).powi(3) } else { t.powi(3) };
        self.from + (self.to - self.from) * eased
    }

    fn done(self) -> bool {
        self.start.elapsed() >= SLIDE
    }
}

/// Where the card is, from when it is placed until it is gone.
static PLACE: Mutex<Option<Place>> = Mutex::new(None);

/// Puts the card `height` high in its corner of the main screen's work area, where notifications show:
/// the bottom right on Windows, the top right under the menu bar on macOS; there once it has come in. No
/// higher than the work area: its page scrolls what is beyond.
pub fn place(card: &WebviewWindow, height: f64) -> tauri::Result<()> {
    let Some(screen) = card.primary_monitor()? else { return Ok(()) };
    let scale = screen.scale_factor();
    // In pixels, as the screen gives them.
    let area = screen.work_area();
    let (width, height) = (WIDTH * scale, (height * scale).min(f64::from(area.size.height)));
    let x = f64::from(area.position.x) + f64::from(area.size.width) - width;
    #[cfg(target_os = "macos")]
    let at = {
        let y = f64::from(area.position.y);
        // macOS sizes and places windows in points, the same on every screen.
        card.set_size(tauri::LogicalSize::new(WIDTH, height / scale))?;
        (x / scale, y / scale)
    };
    #[cfg(not(target_os = "macos"))]
    let at = {
        let y = f64::from(area.position.y) + f64::from(area.size.height) - height;
        card.set_size(tauri::PhysicalSize::new(width, height))?;
        // That is where its page goes: on Windows a window's position counts the invisible border around it
        // too, as the panel's does.
        let (page, window) = (card.inner_position()?, card.outer_position()?);
        (x - f64::from(page.x - window.x), y - f64::from(page.y - window.y))
    };
    let (bottom, off) = (at.1 + height / unit(&screen), bounds(&screen)[2] - at.0);
    let mut place = PLACE.lock().expect("never poisoned");
    let way = place.as_ref().and_then(|p| p.way);
    *place = Some(Place { at, bottom, off, way });
    // On its way, it moves there.
    if way.is_none() {
        move_to(card, at.0, at.1)?;
    }
    Ok(())
}

/// A screen's left, top, right and bottom edges, in the units the card is moved in.
fn bounds(screen: &tauri::Monitor) -> [f64; 4] {
    let (at, size, unit) = (screen.position(), screen.size(), unit(screen));
    let (x, y) = (f64::from(at.x) / unit, f64::from(at.y) / unit);
    [x, y, x + f64::from(size.width) / unit, y + f64::from(size.height) / unit]
}

/// The pixels on `screen` in a unit the card is moved in: macOS moves windows in points, the same on every
/// screen; Windows in pixels.
fn unit(screen: &tauri::Monitor) -> f64 {
    if cfg!(target_os = "macos") { screen.scale_factor() } else { 1.0 }
}

#[cfg(target_os = "macos")]
fn move_to(card: &WebviewWindow, x: f64, y: f64) -> tauri::Result<()> {
    card.set_position(tauri::LogicalPosition::new(x, y))
}

#[cfg(not(target_os = "macos"))]
fn move_to(card: &WebviewWindow, x: f64, y: f64) -> tauri::Result<()> {
    card.set_position(tauri::PhysicalPosition::new(x, y))
}

/// Shows it, placed, the focus left with the app in use: sliding in from beyond the screen's edge, also as
/// it goes out; at once where the system is set to reduce motion, or another screen is beside.
pub fn show(card: &WebviewWindow) -> tauri::Result<()> {
    let (shown, screens) = (card.is_visible()?, card.available_monitors()?);
    {
        let mut place = PLACE.lock().expect("never poisoned");
        let Some(p) = place.as_mut() else { return Ok(()) };
        let off = match p.way {
            Some(way) if way.to > way.from => way.now(),
            Some(_) => return Ok(()),
            None if shown => return Ok(()),
            None => 1.0,
        };
        if !p.slides(&screens) {
            p.way = None;
            move_to(card, p.at.0, p.at.1)?;
        } else {
            let going = p.way.is_some();
            p.way = Some(Way { from: off, to: 0.0, start: Instant::now() });
            move_to(card, p.at.0 + p.off * off, p.at.1)?;
            if !going {
                slide(card.clone());
            }
        }
    }
    if shown {
        return Ok(());
    }
    // By Win32, as tao's show takes the focus; its page told, as seen::show does.
    #[cfg(windows)]
    {
        show_inactive(card.hwnd()?);
        crate::seen::tell(card)?;
    }
    // A window that can't become the key window shows without taking the focus.
    #[cfg(not(windows))]
    card.show()?;
    Ok(())
}

/// Closes it: sliding out of sight first, unless shown again meanwhile. On the main thread.
fn close(card: WebviewWindow) -> tauri::Result<()> {
    let (shown, screens) = (card.is_visible()?, card.available_monitors()?);
    let mut place = PLACE.lock().expect("never poisoned");
    let way = place.as_ref().and_then(|p| p.way);
    match place.as_mut() {
        Some(p) if shown && p.slides(&screens) && way.is_none_or(|w| w.to < w.from) => {
            p.way = Some(Way { from: way.map_or(0.0, Way::now), to: 1.0, start: Instant::now() });
            if way.is_none() {
                slide(card);
            }
        }
        // Out of sight already, or on its way out.
        Some(_) if way.is_some_and(|w| w.to > w.from) => {}
        _ => {
            *place = None;
            drop(place);
            destroy(&card);
        }
    }
    Ok(())
}

/// Moves it on its way in or out until there, then closes it if it went out; another way taken meanwhile
/// goes on from where it is.
fn slide(card: WebviewWindow) {
    std::thread::spawn(move || {
        loop {
            std::thread::sleep(STEP);
            // Moved with the place let go of: a window is moved on the main thread, which may want it.
            let (x, y, way) = {
                let place = PLACE.lock().expect("never poisoned");
                let Some(Place { at, off, way: Some(way), .. }) = *place else { return };
                (at.0 + off * way.now(), at.1, way)
            };
            if let Err(e) = move_to(&card, x, y) {
                tracing::warn!("reminder card not moved: {e}");
            }
            if !way.done() {
                continue;
            }
            let mut place = PLACE.lock().expect("never poisoned");
            let Some(p) = place.as_mut() else { return };
            if p.way.map(|w| w.start) != Some(way.start) {
                continue;
            }
            p.way = None;
            if way.to > way.from {
                *place = None;
                drop(place);
                let closing = card.clone();
                // Not if placed again meanwhile, to be shown.
                let closed = card.run_on_main_thread(move || {
                    if PLACE.lock().expect("never poisoned").is_none() {
                        destroy(&closing);
                    }
                });
                if let Err(e) = closed {
                    tracing::warn!("reminder card not closed: {e}");
                }
            }
            return;
        }
    });
}

fn destroy(card: &WebviewWindow) {
    if let Err(e) = card.destroy() {
        tracing::warn!("reminder card not closed: {e}");
    }
}

/// Tao shows a window with `SW_SHOW`, which activates it, focusable or not.
#[cfg(windows)]
#[expect(unsafe_code, reason = "the windows crate marks every Win32 call unsafe; this one takes a handle and a flag")]
fn show_inactive(card: windows::Win32::Foundation::HWND) {
    use windows::Win32::UI::WindowsAndMessaging::{SW_SHOWNOACTIVATE, ShowWindow};
    // SAFETY: a window handle, which, gone meanwhile, only makes the call fail; it returns whether the window
    // was visible before, nothing to check.
    let _ = unsafe { ShowWindow(card, SW_SHOWNOACTIVATE) };
}

/// Plays the system's sound for something come up: on Windows its notifications', on macOS the alert sound
/// chosen in the sound settings.
pub fn ring() {
    #[cfg(target_os = "macos")]
    objc2_app_kit::NSBeep();
    #[cfg(windows)]
    ring_notification();
}

#[cfg(windows)]
#[expect(unsafe_code, reason = "the windows crate marks every Win32 call unsafe; this one takes a constant name and flags")]
fn ring_notification() {
    use windows::Win32::Media::Audio::{PlaySoundW, SND_ALIAS, SND_ASYNC, SND_NODEFAULT};
    // SAFETY: a constant string, no module; played while the call returns. None, set so in the sound
    // settings, plays nothing, rather than the default sound.
    let _ = unsafe { PlaySoundW(windows::core::w!("Notification.Default"), None, SND_ALIAS | SND_ASYNC | SND_NODEFAULT) };
}

/// Whether something full screen has the screen, which the card doesn't cover: on Windows an app full
/// screen, a game or presentation mode, as notifications hold back for; on macOS an app in front hiding the
/// menu bar too, as a slideshow or a game does, but not one full screen as apps usually are, over which
/// notifications show too. On the main thread.
pub fn busy() -> bool {
    #[cfg(windows)]
    {
        use windows::Win32::UI::Shell::{QUNS_BUSY, QUNS_PRESENTATION_MODE, QUNS_RUNNING_D3D_FULL_SCREEN};
        matches!(notification_state(), Some(QUNS_BUSY | QUNS_PRESENTATION_MODE | QUNS_RUNNING_D3D_FULL_SCREEN))
    }
    #[cfg(target_os = "macos")]
    {
        use objc2_app_kit::{NSApplication, NSApplicationPresentationOptions};
        let mtm = objc2::MainThreadMarker::new().expect("on the main thread");
        NSApplication::sharedApplication(mtm).currentSystemPresentationOptions().contains(NSApplicationPresentationOptions::HideMenuBar)
    }
    #[cfg(target_os = "linux")]
    false
}

/// What Windows says of the user's notifications now; none where it can't tell, as before sign-in.
#[cfg(windows)]
#[expect(unsafe_code, reason = "the windows crate marks every Win32 call unsafe; this one takes nothing")]
fn notification_state() -> Option<windows::Win32::UI::Shell::QUERY_USER_NOTIFICATION_STATE> {
    // SAFETY: no arguments; it returns a value.
    unsafe { windows::Win32::UI::Shell::SHQueryUserNotificationState() }.ok()
}

/// Marks the tray icon while `waiting` reminders on the card are not handled: a red dot on the icon on
/// Windows, their number beside it on macOS, and so its tooltip and the menu's “查看提醒”.
pub fn mark(app: &AppHandle, waiting: usize) -> tauri::Result<()> {
    // Not made yet as the first reminders come, it is made marked.
    let Some(tray) = app.tray_by_id(crate::TRAY) else { return Ok(()) };
    tray.set_menu(Some(crate::menu(app, waiting)?))?;
    let tip = if waiting == 0 { "NextTodo".to_owned() } else { tr!("NextTodo · {{count}} 条提醒未处理", count = waiting) };
    tray.set_tooltip(Some(tip))?;
    #[cfg(target_os = "macos")]
    tray.set_title((waiting > 0).then(|| waiting.to_string()))?;
    #[cfg(windows)]
    tray.set_icon(Some(tray_icon(crate::app_icon::chosen(app), waiting)))?;
    Ok(())
}

/// The tray's icon: `icon`, the app icon chosen, with a red dot at its top right while `waiting` reminders
/// are not handled.
#[cfg(windows)]
pub fn tray_icon(icon: tauri::image::Image<'static>, waiting: usize) -> tauri::image::Image<'static> {
    if waiting == 0 { icon } else { dotted(&icon) }
}

/// Bright, to be seen on a light taskbar and a dark one, as badges are.
#[cfg(any(windows, test))]
const RED: [f64; 3] = [229.0, 72.0, 77.0];

/// `icon` with a red dot at its top right, what is under the dot and a gap around it cut out, as badges
/// are; its edge smoothed.
#[cfg(any(windows, test))]
fn dotted(icon: &tauri::image::Image<'_>) -> tauri::image::Image<'static> {
    let (width, height) = (icon.width(), icon.height());
    let size = f64::from(width.min(height));
    let (cx, cy, radius, gap) = (f64::from(width) - size * 0.25, size * 0.25, size * 0.22, size * 0.06);
    let mut rgba = icon.rgba().to_vec();
    for (i, pixel) in rgba.as_chunks_mut::<4>().0.iter_mut().enumerate() {
        let (x, y) = (f64::from(i as u32 % width) + 0.5, f64::from(i as u32 / width) + 0.5);
        let d = ((x - cx).powi(2) + (y - cy).powi(2)).sqrt();
        // How much of the pixel the dot covers, and the dot with the gap.
        let dot = (radius - d + 0.5).clamp(0.0, 1.0);
        let cut = (radius + gap - d + 0.5).clamp(0.0, 1.0);
        let under = f64::from(pixel[3]) / 255.0 * (1.0 - cut);
        let alpha = dot + under * (1.0 - dot);
        if alpha > 0.0 {
            for (c, red) in pixel[..3].iter_mut().zip(RED) {
                *c = ((red * dot + f64::from(*c) * under * (1.0 - dot)) / alpha).round() as u8;
            }
        }
        pixel[3] = (alpha * 255.0).round() as u8;
    }
    tauri::image::Image::new_owned(rgba, width, height)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_dot_covers_the_top_right_with_a_gap_around_it_and_leaves_the_rest() {
        let white = tauri::image::Image::new_owned([255; 64 * 64 * 4].to_vec(), 64, 64);
        let dotted = dotted(&white);
        let at = |x: usize, y: usize| &dotted.rgba()[(y * 64 + x) * 4..][..4];
        // The dot's centre, at 48, 16 with a radius of 14; its gap, 4 wide beyond it; and away from both.
        assert_eq!(at(48, 16), [229, 72, 77, 255]);
        assert_eq!(at(48, 16 + 14 + 2)[3], 0);
        assert_eq!(at(10, 50), [255, 255, 255, 255]);
    }
}
