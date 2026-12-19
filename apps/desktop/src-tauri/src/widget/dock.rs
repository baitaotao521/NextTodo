//! A widget dragged to the edge of a screen slides into it as the pointer leaves, the strip left in sight
//! shortening to a bar, and out again as the pointer rests on the bar (docs/desktop.md#桌面小组件, 贴边收起).
//! The window moves here; its page draws the strip shortening, as it is told each way in or out.

use std::collections::HashMap;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewWindow};

use super::is_widget;
use crate::frame::Frame;

/// What stays in sight, in logical pixels: a strip as it slides in, then a bar in the strip's middle.
const STRIP: f64 = 5.0;
const BAR: f64 = 48.0;
/// How near an edge counts as at it, in logical pixels.
const NEAR: f64 = 2.0;
/// Sliding in and shortening the strip, one motion; or lengthening it and sliding out.
const SLIDE: Duration = Duration::from_millis(350);
/// How long the pointer rests on the strip before it slides out, and stays off it before it slides
/// back: passing over does neither. Out at the second look that finds it there.
const ENTER: Duration = Duration::from_millis(50);
const LEAVE: Duration = Duration::from_millis(500);
const STEP: Duration = Duration::from_millis(16);
const LOOK: Duration = Duration::from_millis(50);

/// Whether a widget can dock beside the system's things at an edge, the Dock or the menu bar, what of it
/// slid in shown only beside them (`clip`). Where it cannot, it docks only at an edge with nothing at it:
/// Windows 11's taskbar is only along the bottom, where none docks.
const CLIPS: bool = cfg!(target_os = "macos");

/// The setting, which the file keeps.
pub static ON: AtomicBool = AtomicBool::new(true);

/// Widgets at an edge: over every window meanwhile, whatever they are set to.
static AT_EDGE: Mutex<Vec<String>> = Mutex::new(Vec::new());
/// Widgets in the edge or sliding: their moves are not where they were left.
static SLID: Mutex<Vec<String>> = Mutex::new(Vec::new());
/// Widgets typed in or with a menu open, as their pages say.
static IN_USE: Mutex<Vec<String>> = Mutex::new(Vec::new());
/// Widgets the pointer goes through, as their pages say: they never take it, in the edge or out.
static THROUGH: Mutex<Vec<String>> = Mutex::new(Vec::new());
/// Each widget's last way in or out, and when it started: for its page, loaded since.
static WAYS: Mutex<Vec<(String, Way, Instant)>> = Mutex::new(Vec::new());

pub fn at_edge(label: &str) -> bool {
    AT_EDGE.lock().unwrap().iter().any(|l| l == label)
}

pub fn slid(label: &str) -> bool {
    SLID.lock().unwrap().iter().any(|l| l == label)
}

fn slide(label: &str, sliding: bool) {
    mark(&SLID, label, sliding);
}

pub fn in_use(label: &str, in_use: bool) {
    mark(&IN_USE, label, in_use);
}

pub fn through(label: &str, through: bool) {
    mark(&THROUGH, label, through);
}

#[cfg(target_os = "macos")]
fn passes(label: &str) -> bool {
    THROUGH.lock().unwrap().iter().any(|l| l == label)
}

fn mark(set: &Mutex<Vec<String>>, label: &str, on: bool) {
    let mut set = set.lock().unwrap();
    set.retain(|l| l != label);
    if on {
        set.push(label.to_owned());
    }
}

/// Over every window, again: on Windows the desktop, its owner, takes it back under them as the desktop
/// is clicked, while Tao still counts it over them and would leave it.
fn on_top(window: &WebviewWindow) {
    if let Err(e) = window.set_always_on_top(false).and_then(|()| super::layer(window, true)) {
        tracing::warn!("docked widget not put over the windows: {e}");
    }
}

/// On the desktop, in the units every screen shares: pixels on Windows, points on macOS.
#[derive(Clone, Copy, PartialEq, Debug)]
struct Rect {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

impl Rect {
    fn right(self) -> f64 {
        self.x + self.width
    }

    fn bottom(self) -> f64 {
        self.y + self.height
    }

    fn contains(self, (x, y): (f64, f64)) -> bool {
        (self.x..self.right()).contains(&x) && (self.y..self.bottom()).contains(&y)
    }

    fn overlap(self, other: Rect) -> f64 {
        let across = self.right().min(other.right()) - self.x.max(other.x);
        let down = self.bottom().min(other.bottom()) - self.y.max(other.y);
        across.max(0.0) * down.max(0.0)
    }

    /// What of it is in `other`; of no size where none is.
    fn meet(self, other: Rect) -> Rect {
        let (x, y) = (self.x.max(other.x), self.y.max(other.y));
        Rect { x, y, width: (self.right().min(other.right()) - x).max(0.0), height: (self.bottom().min(other.bottom()) - y).max(0.0) }
    }

    fn toward(self, to: Rect, part: f64) -> Rect {
        let between = |from: f64, to: f64| from + (to - from) * part;
        Rect {
            x: between(self.x, to.x),
            y: between(self.y, to.y),
            width: between(self.width, to.width),
            height: between(self.height, to.height),
        }
    }

    /// At the same place, but for the rounding to pixels or points.
    fn at(self, other: Rect) -> bool {
        (self.x - other.x).abs() < 1.0 && (self.y - other.y).abs() < 1.0
    }
}

/// Logical pixels at `scale` in the desktop's units.
fn units(logical: f64, scale: f64) -> f64 {
    if cfg!(target_os = "macos") { logical } else { logical * scale }
}

/// The desktop's units at `scale` in logical pixels.
fn logical(units: f64, scale: f64) -> f64 {
    if cfg!(target_os = "macos") { units } else { units / scale }
}

/// Tao's pixels at `scale` in the desktop's units: on macOS each screen's are its points times its own
/// scale, the pointer's the main screen's.
fn from_pixels(pixels: f64, scale: f64) -> f64 {
    if cfg!(target_os = "macos") { pixels / scale } else { pixels }
}

struct Screen {
    whole: Rect,
    work: Rect,
    scale: f64,
}

fn screens(app: &AppHandle) -> Vec<Screen> {
    let rect = |at: PhysicalPosition<i32>, size: PhysicalSize<u32>, scale| Rect {
        x: from_pixels(at.x.into(), scale),
        y: from_pixels(at.y.into(), scale),
        width: from_pixels(size.width.into(), scale),
        height: from_pixels(size.height.into(), scale),
    };
    app.available_monitors()
        .unwrap_or_default()
        .iter()
        .map(|m| {
            let scale = m.scale_factor();
            Screen { whole: rect(*m.position(), *m.size(), scale), work: rect(m.work_area().position, m.work_area().size, scale), scale }
        })
        .collect()
}

/// None once it has closed.
fn rect_of(window: &WebviewWindow) -> Option<Rect> {
    let (at, size, scale) = (window.outer_position().ok()?, window.outer_size().ok()?, window.scale_factor().ok()?);
    Some(Rect {
        x: from_pixels(at.x.into(), scale),
        y: from_pixels(at.y.into(), scale),
        width: from_pixels(size.width.into(), scale),
        height: from_pixels(size.height.into(), scale),
    })
}

fn pointer(app: &AppHandle) -> Option<(f64, f64)> {
    let at = app.cursor_position().ok()?;
    let scale = if cfg!(target_os = "macos") { app.primary_monitor().ok()??.scale_factor() } else { 1.0 };
    Some((from_pixels(at.x, scale), from_pixels(at.y, scale)))
}

/// Whether a mouse button is down: it may be being dragged or sized.
#[cfg(target_os = "macos")]
fn pressing() -> bool {
    objc2_app_kit::NSEvent::pressedMouseButtons() != 0
}

#[cfg(windows)]
#[expect(unsafe_code, reason = "the windows crate marks every Win32 call unsafe; this one takes a key's code and returns its state")]
fn pressing() -> bool {
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON, VK_RBUTTON};
    // Both: the right one is the main one for the left-handed.
    [VK_LBUTTON, VK_RBUTTON].into_iter().any(|key| unsafe { GetAsyncKeyState(key.0.into()) } < 0)
}

/// No desktop widgets there.
#[cfg(target_os = "linux")]
fn pressing() -> bool {
    false
}

/// Moves a docked widget, shown only in `work`, where its screen has no Dock or menu bar: it may be at
/// the edge it docks at, where the rest would show through them, and a Dock shorter than the screen shows
/// what is beside it. Both at once on the main thread, for the two never to be seen apart: the NSWindow
/// moved here, as Tao would move it only later, in a dispatch of its own. `inside` the edge, some or all
/// of the way, it is over the menu bar too, as macOS keeps the top of a window under it from going past it;
/// and takes no clicks, for the menu bar or the Dock it is over: it opens by where the pointer is. Out, it is
/// over the windows only (`on_top`), what is cut of a widget taller than the screen not over the Dock.
#[cfg(target_os = "macos")]
fn move_to(window: &WebviewWindow, at: Rect, work: Rect, inside: bool) {
    use objc2_core_foundation::CGPoint;
    use objc2_core_graphics::{CGDisplayPixelsHigh, CGMainDisplayID};
    let made = window.clone();
    let moved = window.run_on_main_thread(move || {
        let Some(ns) = super::ns_window(&made) else { return };
        // Before it moves, which the level it has limits.
        ns.setLevel(if inside { objc2_app_kit::NSStatusWindowLevel } else { objc2_app_kit::NSFloatingWindowLevel });
        // From the top left of the main screen as Tao counts, to Cocoa's bottom left.
        ns.setFrameTopLeftPoint(CGPoint::new(at.x, CGDisplayPixelsHigh(CGMainDisplayID()) as f64 - at.y));
        ns.setIgnoresMouseEvents(inside || passes(made.label()));
        let shown = at.meet(work);
        clip(&ns, (shown != at).then_some((at, shown)));
    });
    if let Err(e) = moved {
        tracing::warn!("docked widget not moved: {e}");
    }
}

/// Moves a docked widget: only at edges with nothing at them (`CLIPS`), slid in it is off the screen.
#[cfg(not(target_os = "macos"))]
fn move_to(window: &WebviewWindow, at: Rect, _work: Rect, _inside: bool) {
    if let Err(e) = window.set_position(PhysicalPosition::new(at.x.round() as i32, at.y.round() as i32)) {
        tracing::warn!("docked widget not moved: {e}");
    }
}

/// Shows only `shown` of the widget at `at`; all of it for neither.
#[cfg(target_os = "macos")]
#[expect(
    unsafe_code,
    reason = "CALayer::setMask is marked unsafe as a mask must be a layer of its own, in no other layer; this one always is"
)]
fn clip(window: &objc2_app_kit::NSWindow, cut: Option<(Rect, Rect)>) {
    use objc2_core_foundation::{CGPoint, CGRect, CGSize};
    use objc2_core_graphics::CGColor;
    use objc2_quartz_core::{CALayer, CATransaction};
    let Some(view) = window.contentView() else { return };
    view.setWantsLayer(true);
    let Some(layer) = view.layer() else { return };
    CATransaction::begin();
    // At once, as the window moves: not eased there.
    CATransaction::setDisableActions(true);
    match cut {
        Some((at, shown)) => {
            let mask = layer.mask().unwrap_or_else(|| {
                let mask = CALayer::new();
                mask.setBackgroundColor(Some(&CGColor::new_generic_gray(0.0, 1.0)));
                // SAFETY: a new layer, in no other.
                unsafe { layer.setMask(Some(&mask)) };
                mask
            });
            // In the layer's units: from its bottom left, flipped view or not.
            let origin = CGPoint::new(shown.x - at.x, at.bottom() - shown.bottom());
            mask.setFrame(CGRect::new(origin, CGSize::new(shown.width, shown.height)));
        }
        // SAFETY: no mask.
        None => unsafe { layer.setMask(None) },
    }
    CATransaction::commit();
}

/// All of it shown again, as it comes off the edge: at a place in the work area, or one bigger than it.
#[cfg(target_os = "macos")]
fn unclip(window: &WebviewWindow) {
    let made = window.clone();
    let shown = window.run_on_main_thread(move || {
        if let Some(ns) = super::ns_window(&made) {
            ns.setIgnoresMouseEvents(passes(made.label()));
            clip(&ns, None);
        }
    });
    if let Err(e) = shown {
        tracing::warn!("docked widget not shown whole: {e}");
    }
}

#[derive(Clone, Copy, PartialEq, Debug, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Edge {
    Left,
    Right,
    Top,
}

/// Where a widget at an edge is all in sight, and where only the strip is.
#[derive(Clone, Copy, PartialEq, Debug)]
struct Place {
    edge: Edge,
    open: Rect,
    shut: Rect,
    /// What of `shut` is in sight, and the middle of it that stays so.
    strip: Rect,
    bar: Rect,
    /// Its screen's, but for the Dock, the menu bar or the taskbar: what of it is shown.
    work: Rect,
}

impl Place {
    /// Where it is all in sight as big as `size`, still at its edge.
    fn sized(&self, size: Rect) -> Rect {
        let x = if self.edge == Edge::Right { self.open.right() - size.width } else { self.open.x };
        Rect { x, width: size.width, height: size.height, ..self.open }
    }

    /// How far the window goes, all of it in sight to the strip.
    fn travel(&self) -> f64 {
        (self.shut.x - self.open.x).abs() + (self.shut.y - self.open.y).abs()
    }

    /// How far each end of the strip goes, to the bar.
    fn cut(&self) -> f64 {
        self.bar.x - self.strip.x + self.bar.y - self.strip.y
    }

    /// The way in: the window's, then an end's.
    fn length(&self) -> f64 {
        self.travel() + self.cut()
    }

    /// Where the window is, `at` that far on the way in.
    fn window(&self, at: f64) -> Rect {
        self.open.toward(self.shut, (at / self.travel()).min(1.0))
    }

    /// What of it is in sight, `at` that far on the way in: the window, or past where it stops, the strip
    /// shortening. Only beside the Dock or the menu bar, not on them.
    fn shown(&self, at: f64) -> Rect {
        let travel = self.travel();
        let seen = if at <= travel { self.window(at) } else { self.strip.toward(self.bar, (at - travel) / self.cut()) };
        seen.meet(self.work)
    }
}

/// The edge of the screen it is mostly on that `at` is at, if any: of its work area, beside the
/// system's things there where it can be (`CLIPS`), else only where there are none, which would cover
/// the strip. Not where another screen is where it slides to, which would show it there.
fn place(at: Rect, screens: &[Screen]) -> Option<Place> {
    let screen = screens.iter().filter(|s| at.overlap(s.whole) > 0.0).max_by(|a, b| at.overlap(a.whole).total_cmp(&at.overlap(b.whole)))?;
    let (whole, work) = (screen.whole, screen.work);
    let (near, strip) = (units(NEAR, screen.scale), units(STRIP, screen.scale));
    // Along the edge: as long as the widget is, at most.
    let (bar_down, bar_across) = (units(BAR, screen.scale).min(at.height), units(BAR, screen.scale).min(at.width));
    // Along the edge, kept in the work area.
    let x = at.x.clamp(work.x, (work.right() - at.width).max(work.x));
    let y = at.y.clamp(work.y, (work.bottom() - at.height).max(work.y));
    let left = (at.x <= work.x + near && (CLIPS || work.x == whole.x)).then_some(Place {
        edge: Edge::Left,
        open: Rect { x: work.x, y, ..at },
        shut: Rect { x: work.x - at.width + strip, y, ..at },
        strip: Rect { x: work.x, y, width: strip, height: at.height },
        bar: Rect { x: work.x, y: y + (at.height - bar_down) / 2.0, width: strip, height: bar_down },
        work,
    });
    let right = (at.right() >= work.right() - near && (CLIPS || work.right() == whole.right())).then_some(Place {
        edge: Edge::Right,
        open: Rect { x: work.right() - at.width, y, ..at },
        shut: Rect { x: work.right() - strip, y, ..at },
        strip: Rect { x: work.right() - strip, y, width: strip, height: at.height },
        bar: Rect { x: work.right() - strip, y: y + (at.height - bar_down) / 2.0, width: strip, height: bar_down },
        work,
    });
    let top = (at.y <= work.y + near && (CLIPS || work.y == whole.y)).then_some(Place {
        edge: Edge::Top,
        open: Rect { x, y: work.y, ..at },
        shut: Rect { x, y: work.y - at.height + strip, ..at },
        strip: Rect { x, y: work.y, width: at.width, height: strip },
        bar: Rect { x: x + (at.width - bar_across) / 2.0, y: work.y, width: bar_across, height: strip },
        work,
    });
    [left, right, top].into_iter().flatten().find(|p| screens.iter().all(|s| std::ptr::eq(s, screen) || s.whole.overlap(p.shut) == 0.0))
}

enum State {
    /// At an edge, in sight, where it is placed anew each time; the pointer off it and the page not in
    /// use since `away`.
    Open { away: Option<Instant> },
    /// In the edge; the pointer on the bar since `over`.
    Shut { place: Place, over: Option<Instant> },
    /// On the way in, or `out`, from `from` that far on the way in (`Place::length`), taking `time`.
    Sliding { place: Place, from: f64, out: bool, start: Instant, time: Duration },
}

/// A way in or out, as a widget's page is told it to draw the strip shortening along, in logical pixels:
/// the edge; from and to how far on the way in; how far of that the window goes, then each end of the
/// strip, as wide as `strip`; how long the window is along the edge, `side`, by which the page has its
/// own pixels; how long it takes, of which `elapsed` has gone as it is told, in milliseconds: the page
/// counts from there on its own clock, which drifts from the system's by seconds a day.
#[derive(Clone, Copy, Serialize)]
pub struct Way {
    edge: Edge,
    from: f64,
    to: f64,
    travel: f64,
    cut: f64,
    strip: f64,
    side: f64,
    ms: f64,
    elapsed: f64,
}

/// Starts a widget on its way in, or `out`, from `from` that far on the way in; at once where the system
/// is set to reduce motion.
fn go(app: &AppHandle, label: &str, window: &WebviewWindow, place: Place, from: f64, out: bool) -> State {
    let time = if still() { Duration::ZERO } else { SLIDE };
    // In at once: the window first, or the page could draw the bar on it all still in sight a moment. Out,
    // the page goes first anyway: the window moves at the next step.
    if time.is_zero() && !out {
        move_to(window, place.shut, place.work, true);
    }
    tell(app, label, window, place, from, if out { 0.0 } else { place.length() }, time);
    State::Sliding { place, from, out, start: Instant::now(), time }
}

/// Tells a widget's page of its way from `from` to `to` on the way in, taking `time`.
fn tell(app: &AppHandle, label: &str, window: &WebviewWindow, place: Place, from: f64, to: f64, time: Duration) {
    let scale = window.scale_factor().unwrap_or(1.0);
    let px = |units: f64| logical(units, scale);
    let way = Way {
        edge: place.edge,
        from: px(from),
        to: px(to),
        travel: px(place.travel()),
        cut: px(place.cut()),
        strip: STRIP,
        side: px(if place.edge == Edge::Top { place.open.width } else { place.open.height }),
        ms: time.as_secs_f64() * 1000.0,
        elapsed: 0.0,
    };
    {
        let mut ways = WAYS.lock().unwrap();
        ways.retain(|(l, ..)| l != label);
        ways.push((label.to_owned(), way, Instant::now()));
    }
    if let Err(e) = app.emit_to(label, "dock", way) {
        tracing::warn!("docked widget's page not told: {e}");
    }
}

/// The last way in or out of a widget, for its page.
pub fn way(label: &str) -> Option<Way> {
    WAYS.lock()
        .unwrap()
        .iter()
        .find(|(l, ..)| l == label)
        .map(|&(_, way, start)| Way { elapsed: start.elapsed().as_secs_f64() * 1000.0, ..way })
}

/// Whether the system is set to reduce motion.
#[cfg(target_os = "macos")]
pub(crate) fn still() -> bool {
    objc2_app_kit::NSWorkspace::sharedWorkspace().accessibilityDisplayShouldReduceMotion()
}

#[cfg(windows)]
#[expect(unsafe_code, reason = "the windows crate marks every Win32 call unsafe; this one writes a BOOL")]
pub(crate) fn still() -> bool {
    use windows::Win32::UI::WindowsAndMessaging::{SPI_GETCLIENTAREAANIMATION, SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS, SystemParametersInfoW};
    let mut animated = windows::core::BOOL(1);
    // SAFETY: the BOOL this action writes, alive for the call.
    let read = unsafe {
        SystemParametersInfoW(SPI_GETCLIENTAREAANIMATION, 0, Some((&raw mut animated).cast()), SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0))
    };
    read.is_ok() && !animated.as_bool()
}

/// No desktop widgets there.
#[cfg(target_os = "linux")]
pub(crate) fn still() -> bool {
    false
}

/// Looks at the pointer while there are widgets, and slides those at an edge in and out.
pub fn watch(app: AppHandle) {
    std::thread::spawn(move || {
        let mut docked = HashMap::new();
        loop {
            let sliding = step(&app, &mut docked);
            std::thread::sleep(if sliding { STEP } else { LOOK });
        }
    });
}

/// Whether one is sliding.
fn step(app: &AppHandle, docked: &mut HashMap<String, State>) -> bool {
    let widgets: Vec<(String, WebviewWindow)> = app.webview_windows().into_iter().filter(|(label, _)| is_widget(label)).collect();
    docked.retain(|label, _| widgets.iter().any(|(l, _)| l == label));
    for set in [&AT_EDGE, &SLID, &IN_USE, &THROUGH] {
        set.lock().unwrap().retain(|label| widgets.iter().any(|(l, _)| l == label));
    }
    WAYS.lock().unwrap().retain(|(label, ..)| widgets.iter().any(|(l, _)| l == label));
    if widgets.is_empty() {
        return false;
    }
    let (on, screens, pointer) = (ON.load(Ordering::Relaxed), screens(app), pointer(app));
    let on_it = |rect: Rect| pointer.is_some_and(|at| rect.contains(at));
    let now = Instant::now();
    let mut sliding = false;
    for (label, window) in widgets {
        let in_use = IN_USE.lock().unwrap().contains(&label);
        let state = match docked.remove(&label) {
            Some(State::Sliding { place, from, out, start, time }) => {
                let part = if time.is_zero() { 1.0 } else { (start.elapsed().as_secs_f64() / time.as_secs_f64()).min(1.0) };
                let to = if out { 0.0 } else { place.length() };
                let at = from + (to - from) * (1.0 - (1.0 - part).powi(3));
                if !out && (on_it(place.shown(at)) || in_use) {
                    // Used again on its way in: back out from where it is.
                    sliding = true;
                    Some(go(app, &label, &window, place, at, true))
                } else {
                    move_to(&window, place.window(at), place.work, at > 0.0);
                    if part < 1.0 {
                        sliding = true;
                        Some(State::Sliding { place, from, out, start, time })
                    } else if out {
                        slide(&label, false);
                        // Out where its screen was, gone since.
                        if !screens.is_empty() && !screens.iter().any(|s| s.whole.overlap(place.open) > 0.0) {
                            #[cfg(target_os = "macos")]
                            unclip(&window);
                            super::rescue(app, &window);
                        }
                        Some(State::Open { away: None })
                    } else {
                        Some(State::Shut { place, over: None })
                    }
                }
            }
            Some(State::Shut { place, over }) => match rect_of(&window) {
                None => None,
                // Moved meanwhile, by the system as its screen went say: from where it is, as any.
                Some(here) if !here.at(place.shut) => {
                    slide(&label, false);
                    #[cfg(target_os = "macos")]
                    unclip(&window);
                    on_top(&window);
                    tell(app, &label, &window, place, 0.0, 0.0, Duration::ZERO);
                    Some(State::Open { away: None })
                }
                // Where it goes as it is now: resized meanwhile, by the system as its screen's scale changed
                // say, it would be out of sight all of it where it was shut.
                Some(here) => match on.then(|| self::place(place.sized(here), &screens)).flatten() {
                    Some(now_at) if now_at == place => {
                        let over = on_it(place.bar).then(|| over.unwrap_or(now));
                        if in_use || over.is_some_and(|since| now - since >= ENTER) {
                            on_top(&window);
                            sliding = true;
                            Some(go(app, &label, &window, place, place.length(), true))
                        } else {
                            Some(State::Shut { place, over })
                        }
                    }
                    // The screen or the widget's size changed, and the edge is still free: in it as it is now.
                    Some(now_at) if now_at.edge == place.edge => {
                        super::keep(app, &label, frame(now_at.open, window.scale_factor().unwrap_or(1.0)));
                        move_to(&window, now_at.shut, now_at.work, true);
                        tell(app, &label, &window, now_at, now_at.length(), now_at.length(), Duration::ZERO);
                        Some(State::Shut { place: now_at, over: None })
                    }
                    // Out once the setting is off or the edge taken, as Open comes off the edge.
                    _ => {
                        on_top(&window);
                        sliding = true;
                        Some(go(app, &label, &window, place, place.length(), true))
                    }
                },
            },
            open => match (on.then(|| rect_of(&window).and_then(|at| place(at, &screens).map(|p| (at, p)))).flatten(), open) {
                (None, Some(_)) => {
                    super::unlayer(app, &window);
                    #[cfg(target_os = "macos")]
                    unclip(&window);
                    None
                }
                (None, None) => None,
                (Some((at, place)), open) => {
                    let away = match open {
                        Some(State::Open { away, .. }) => away,
                        _ => {
                            on_top(&window);
                            None
                        }
                    };
                    // Let go of, all of it in sight.
                    let at = if !at.at(place.open) && !pressing() {
                        move_to(&window, place.open, place.work, false);
                        place.open
                    } else {
                        at
                    };
                    let away = (!(on_it(at.meet(place.work)) || in_use)).then(|| away.unwrap_or(now));
                    if away.is_some_and(|since| now - since >= LEAVE) {
                        // Where it was left is where it opens.
                        super::keep(app, &label, frame(place.open, window.scale_factor().unwrap_or(1.0)));
                        slide(&label, true);
                        on_top(&window);
                        sliding = true;
                        Some(go(app, &label, &window, place, 0.0, false))
                    } else {
                        Some(State::Open { away })
                    }
                }
            },
        };
        mark(&AT_EDGE, &label, state.is_some());
        if let Some(state) = state {
            docked.insert(label, state);
        }
    }
    sliding
}

fn frame(at: Rect, scale: f64) -> Frame {
    Frame { x: logical(at.x, scale), y: logical(at.y, scale), width: logical(at.width, scale), height: logical(at.height, scale), scale }
}

#[cfg(test)]
mod tests {
    use super::*;

    const fn rect(x: f64, y: f64, width: f64, height: f64) -> Rect {
        Rect { x, y, width, height }
    }

    /// A screen at scale 1, its taskbar along the bottom.
    fn screen(x: f64, width: f64) -> Screen {
        Screen { whole: rect(x, 0.0, width, 1080.0), work: rect(x, 0.0, width, 1040.0), scale: 1.0 }
    }

    #[test]
    fn docks_at_a_free_edge_and_brings_it_back_in_sight() {
        let left = place(rect(-40.0, 1000.0, 340.0, 440.0), &[screen(0.0, 1920.0)]).unwrap();
        assert_eq!(left.edge, Edge::Left);
        assert_eq!(left.open, rect(0.0, 600.0, 340.0, 440.0));
        assert_eq!(left.shut, rect(-335.0, 600.0, 340.0, 440.0));
        assert_eq!(left.strip, rect(0.0, 600.0, 5.0, 440.0));
        let top = place(rect(500.0, 0.0, 340.0, 440.0), &[screen(0.0, 1920.0)]).unwrap();
        assert_eq!((top.edge, top.shut.y), (Edge::Top, -435.0));
    }

    #[test]
    fn made_smaller_in_an_edge_stays_in_it() {
        let screens = [screen(0.0, 1920.0)];
        for at in [rect(0.0, 300.0, 510.0, 660.0), rect(1410.0, 300.0, 510.0, 660.0), rect(700.0, 0.0, 510.0, 660.0)] {
            let before = place(at, &screens).unwrap();
            let after = place(before.sized(rect(0.0, 0.0, 340.0, 440.0)), &screens).unwrap();
            assert_eq!(after.edge, before.edge);
            // Shut, as much of it in sight as before.
            let seen = after.shut.meet(after.work);
            assert_eq!(seen.width.min(seen.height), STRIP);
        }
    }

    #[test]
    fn slides_in_then_shortens_the_strip_to_a_bar_in_its_middle() {
        let left = place(rect(0.0, 600.0, 340.0, 440.0), &[screen(0.0, 1920.0)]).unwrap();
        assert_eq!(left.bar, rect(0.0, 796.0, 5.0, 48.0));
        assert_eq!(left.length(), 335.0 + 196.0);
        // Half the window's way: half of it in sight.
        assert_eq!(left.shown(167.5), rect(0.0, 600.0, 172.5, 440.0));
        // Past it, the window stays, and each end of the strip goes half its way.
        assert_eq!(left.window(400.0), left.shut);
        assert_eq!(left.shown(335.0 + 98.0), rect(0.0, 698.0, 5.0, 244.0));
        assert_eq!(left.shown(left.length()), left.bar);
    }

    #[test]
    fn does_not_dock_by_the_taskbar_or_another_screen() {
        assert!(place(rect(500.0, 600.0, 340.0, 440.0), &[screen(0.0, 1920.0)]).is_none());
        let two = [screen(0.0, 1920.0), screen(1920.0, 1920.0)];
        assert!(place(rect(1580.0, 300.0, 340.0, 440.0), &two).is_none());
        assert_eq!(place(rect(3500.0, 300.0, 340.0, 440.0), &two).unwrap().edge, Edge::Right);
        // One lower down on the left: it would show there, though not beside the middle of the widget.
        let lower = Screen { whole: rect(-1280.0, 400.0, 1280.0, 1024.0), work: rect(-1280.0, 400.0, 1280.0, 984.0), scale: 1.0 };
        let [main, _] = two;
        let beside = [main, lower];
        assert!(place(rect(0.0, 100.0, 340.0, 440.0), &beside).is_none());
        assert_eq!(place(rect(0.0, -40.0, 340.0, 440.0), &beside).unwrap().edge, Edge::Top);
    }

    #[test]
    fn docks_beside_the_dock_and_the_menu_bar_where_it_clips() {
        // macOS's: the Dock on the left, the menu bar along the top.
        let mac = [Screen { whole: rect(0.0, 0.0, 2304.0, 1296.0), work: rect(64.0, 30.0, 2240.0, 1266.0), scale: 1.0 }];
        let left = place(rect(64.0, 300.0, 340.0, 440.0), &mac);
        let top = place(rect(500.0, 30.0, 340.0, 440.0), &mac);
        if CLIPS {
            let left = left.unwrap();
            assert_eq!((left.open.x, left.shut.x, left.strip.x), (64.0, 64.0 - 340.0 + 5.0, 64.0));
            assert_eq!(left.work, mac[0].work);
            let top = top.unwrap();
            assert_eq!((top.open.y, top.shut.y, top.strip.y), (30.0, 30.0 - 440.0 + 5.0, 30.0));
        } else {
            assert_eq!((left, top), (None, None));
        }
    }

    #[test]
    fn only_what_is_shown_of_it_counts_as_on_it() {
        let work = rect(64.0, 30.0, 2240.0, 1266.0);
        // On its way into the Dock on the left, with the pointer gone onto the Dock.
        let at = rect(-10.0, 300.0, 340.0, 440.0);
        assert!(at.contains((32.0, 500.0)));
        assert!(!at.meet(work).contains((32.0, 500.0)));
        assert!(at.meet(work).contains((100.0, 500.0)));
        assert_eq!(at.meet(work), rect(64.0, 300.0, 266.0, 440.0));
        assert_eq!(at.meet(rect(400.0, 0.0, 10.0, 10.0)).width, 0.0, "none of it");
    }
}
