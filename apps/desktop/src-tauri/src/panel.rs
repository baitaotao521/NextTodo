//! The menu bar or tray panel: what is next or a folder, ticked off and added to without the main
//! window, under the menu bar icon or above the tray's. See docs/desktop.md#菜单栏小窗.

use std::io::ErrorKind;
use std::path::PathBuf;
use std::sync::Mutex;
#[cfg(not(target_os = "linux"))]
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use nexttodo_core::tr;
use nexttodo_server::error::for_user;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder, Window};

pub const LABEL: &str = "panel";

/// Its size, and the gap between it and the icon, in logical pixels.
const WIDTH: f64 = 360.0;
const HEIGHT: f64 = 480.0;
const GAP: f64 = 4.0;

/// When it last hid for losing the focus.
#[derive(Default)]
pub struct Hidden(Mutex<Option<Instant>>);

/// Made hidden as the app starts, so that it opens at once.
pub fn build(app: &AppHandle) -> tauri::Result<()> {
    let builder = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::default())
        .title("NextTodo")
        .inner_size(WIDTH, HEIGHT)
        .resizable(false)
        .decorations(false)
        .always_on_top(true)
        .visible_on_all_workspaces(true)
        .skip_taskbar(true)
        .visible(false)
        .shadow(!crate::windows_10())
        // Files dragged in reach the page, to be added as attachments (docs/desktop.md#附件).
        .disable_drag_drop_handler()
        // Rounded: Windows 11 rounds the corners itself; elsewhere the page draws them, clear outside them,
        // and on Windows 10 without a shadow, which would be square around them.
        .transparent(true);
    let _panel = crate::common(builder).build()?;
    #[cfg(windows)]
    {
        crate::reveal::tell_dropped_paths(&_panel)?;
        if !crate::windows_10() {
            rounded(_panel.hwnd()?);
        }
    }
    Ok(())
}

/// Windows 11 rounds the corners of a window with a shadow, but of a clear one only when asked to.
#[cfg(windows)]
#[expect(unsafe_code, reason = "the windows crate marks every Win32 call unsafe; this one reads a value it is given")]
fn rounded(panel: windows::Win32::Foundation::HWND) {
    use windows::Win32::Graphics::Dwm::{DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUND, DwmSetWindowAttribute};
    let round = DWMWCP_ROUND;
    // SAFETY: the value the attribute takes, alive for the call.
    let _ = unsafe { DwmSetWindowAttribute(panel, DWMWA_WINDOW_CORNER_PREFERENCE, (&raw const round).cast(), size_of_val(&round) as u32) };
}

/// The app in front as it last opened, when another one (macOS): it has the focus back as it closes.
#[cfg(target_os = "macos")]
static FROM: Mutex<Option<i32>> = Mutex::new(None);

/// Opens it, with the quick add field focused; again when open, from the menu.
pub fn open(app: &AppHandle) {
    let panel = app.get_webview_window(LABEL).expect("made as the app starts");
    // Open already, this app is in front: the one to go back to is that of before.
    #[cfg(target_os = "macos")]
    if !panel.is_visible().unwrap_or(false) {
        let front = objc2_app_kit::NSWorkspace::sharedWorkspace().frontmostApplication().map(|a| a.processIdentifier());
        *FROM.lock().unwrap() = front.filter(|&pid| pid != std::process::id() as i32);
    }
    place(app, &panel);
    // Nothing to do about a window that the system won't show. Pinned, it may have been minimized
    // with every window (Windows).
    let _ = panel.unminimize().and_then(|()| crate::seen::show(&panel)).and_then(|()| panel.set_focus());
    let _ = app.emit_to(LABEL, "shown", ());
}

/// Opens it, or closes it when open.
pub fn toggle(app: &AppHandle) {
    let panel = app.get_webview_window(LABEL).expect("made as the app starts");
    if panel.is_visible().unwrap_or(false) && !panel.is_minimized().unwrap_or(false) {
        hide_panel(app.clone());
    } else {
        open(app);
    }
}

/// Closes it: with the icon or the shortcut, or Esc in the page. On macOS, opened from another app,
/// it gives that app the focus back, hiding as it loses it: closed with this app still in front, it
/// would leave the focus to the main window, which macOS brings forward. Should that app be gone, or
/// not take the focus, it just hides; as it does without the focus, pinned, where giving it away would
/// take it from where it is.
#[tauri::command]
pub fn hide_panel(app: AppHandle) {
    #[cfg(target_os = "macos")]
    if app.get_webview_window(LABEL).expect("made as the app starts").is_focused().unwrap_or(false) {
        let from = *FROM.lock().unwrap();
        CLOSING.store(true, Ordering::Relaxed);
        if from
            .and_then(objc2_app_kit::NSRunningApplication::runningApplicationWithProcessIdentifier)
            .is_some_and(|from| from.activateWithOptions(objc2_app_kit::NSApplicationActivationOptions::empty()))
        {
            return;
        }
        CLOSING.store(false, Ordering::Relaxed);
    }
    let _ = crate::seen::hide(&app.get_webview_window(LABEL).expect("made as the app starts"));
}

/// A click on the icon. On Windows the tray takes the focus first, which hides the panel: that click
/// closes it rather than opening it again.
pub fn clicked(app: &AppHandle) {
    let hidden = *app.state::<Hidden>().0.lock().unwrap();
    if !hidden.is_some_and(|at| at.elapsed() < Duration::from_millis(500)) {
        toggle(app);
    }
}

/// Closing, with the focus given back to the app it came from (macOS): pinned too, it hides as it loses it.
#[cfg(target_os = "macos")]
static CLOSING: AtomicBool = AtomicBool::new(false);

/// Another window or app has taken the focus: it hides, unless pinned or for a file dialog of its own,
/// which gives the focus back as it closes. Pinned, the app it gives the focus back to as it closes is the
/// one in front now (macOS).
pub fn blurred(window: &Window) {
    #[cfg(target_os = "macos")]
    let closing = CLOSING.swap(false, Ordering::Relaxed);
    #[cfg(not(target_os = "macos"))]
    let closing = false;
    #[cfg(not(target_os = "linux"))]
    if !closing && asking(&crate::webview(window)) {
        ASKING.store(true, Ordering::Relaxed);
        return;
    }
    if !closing && pinned(window.app_handle()).unwrap_or(false) {
        #[cfg(target_os = "macos")]
        {
            let front = objc2_app_kit::NSWorkspace::sharedWorkspace().frontmostApplication().map(|a| a.processIdentifier());
            *FROM.lock().unwrap() = front.filter(|&pid| pid != std::process::id() as i32);
        }
        return;
    }
    *window.state::<Hidden>().0.lock().unwrap() = Some(Instant::now());
    let _ = crate::seen::hide(&crate::webview(window));
}

/// A file dialog of its own is up, or was: as one closes, macOS may give the focus to the app's window in
/// front, a widget docked say, rather than back to it.
#[cfg(not(target_os = "linux"))]
static ASKING: AtomicBool = AtomicBool::new(false);

/// A window of the app has the focus: given back to the panel, should its file dialog have left it elsewhere
/// as it closed. A dialog on the panel only, still up, leaves the other windows to be used meanwhile.
#[cfg(not(target_os = "linux"))]
pub fn focused(window: &Window) {
    if !ASKING.load(Ordering::Relaxed) {
        return;
    }
    let panel = window.app_handle().get_webview_window(LABEL).expect("made as the app starts");
    let elsewhere = window.label() != LABEL && panel.is_visible().unwrap_or(false);
    if elsewhere && asking(&panel) {
        return;
    }
    ASKING.store(false, Ordering::Relaxed);
    if elsewhere {
        let _ = panel.set_focus();
    }
}

/// Whether a file dialog is up, the page's (`<input type="file">`) or the shell's: wry runs the page's
/// modal, the dialog plugin puts the shell's on the window that asked.
#[cfg(target_os = "macos")]
fn asking(panel: &tauri::WebviewWindow) -> bool {
    let mtm = objc2::MainThreadMarker::new().expect("on the main thread");
    objc2_app_kit::NSApplication::sharedApplication(mtm).modalWindow().is_some()
        || crate::widget::ns_window(panel).is_some_and(|ns| ns.attachedSheet().is_some())
}

/// Whether a file dialog is up, which turns off the window it belongs to while it is: the page's file
/// picker or the shell's.
#[cfg(windows)]
#[expect(unsafe_code, reason = "a Win32 call")]
fn asking(panel: &tauri::WebviewWindow) -> bool {
    // SAFETY: the panel's own window handle.
    panel.hwnd().is_ok_and(|hwnd| !unsafe { windows::Win32::UI::Input::KeyboardAndMouse::IsWindowEnabled(hwnd) }.as_bool())
}

/// The file there while it is pinned (docs/desktop.md#置顶).
fn pin_file(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_config_dir().map_err(|e| for_user(&tr!("查找 App 的配置目录"), &e))?.join("panel-pinned"))
}

fn pinned(app: &AppHandle) -> Result<bool, String> {
    std::fs::exists(pin_file(app)?).map_err(|e| for_user(&tr!("读取小窗的置顶状态"), &e))
}

#[tauri::command]
pub fn panel_pinned(app: AppHandle) -> Result<bool, String> {
    pinned(&app)
}

#[tauri::command]
pub fn pin_panel(app: AppHandle, pinned: bool) -> Result<(), String> {
    let file = pin_file(&app)?;
    let done = if pinned {
        std::fs::create_dir_all(file.parent().expect("in the config directory")).and_then(|()| std::fs::write(&file, ""))
    } else {
        std::fs::remove_file(&file).or_else(|e| if e.kind() == ErrorKind::NotFound { Ok(()) } else { Err(e) })
    };
    done.map_err(|e| for_user(&tr!("保存小窗的置顶状态"), &e))
}

/// Under the icon, or above it when it is in the lower half of its screen, as a tray at the bottom
/// is; within the screen's work area, or against its left and top edges when too small for it. Where
/// it was when the icon has no place on screen.
fn place(app: &AppHandle, panel: &tauri::WebviewWindow) {
    let tray = app.tray_by_id(crate::TRAY).expect("made as the app starts");
    let Ok(Some(icon)) = tray.rect() else { return };
    // In physical pixels, as the tray gives them.
    let (at, size) = (icon.position.to_physical::<f64>(1.0), icon.size.to_physical::<f64>(1.0));
    let (middle, center) = (at.y + size.height / 2.0, at.x + size.width / 2.0);
    // The screen the icon is on. On some macOS versions tao lists no screens (nor finds one from a
    // point): the main one there, which has the menu bar.
    let screens = panel.available_monitors().unwrap_or_default();
    let on = screens.into_iter().find(|s| {
        let (corner, size) = (s.position().cast::<f64>(), s.size().cast::<f64>());
        (corner.x..corner.x + size.width).contains(&center) && (corner.y..corner.y + size.height).contains(&middle)
    });
    let Some(screen) = on.or_else(|| panel.primary_monitor().ok().flatten()) else { return };
    let scale = screen.scale_factor();
    let area = screen.work_area();
    let (left, top) = (f64::from(area.position.x), f64::from(area.position.y));
    let (right, bottom) = (left + f64::from(area.size.width), top + f64::from(area.size.height));
    let (width, height, gap) = (WIDTH * scale, HEIGHT * scale, GAP * scale);
    // Hidden, it keeps its size in pixels through a change of its screen's scale, as Remote Desktop
    // brings. Twice: tao adds the frame the window has, which the first call brings to the new scale.
    // Moved to another screen, Windows sizes it for that one's scale itself.
    #[cfg(windows)]
    if panel.current_monitor().ok().flatten().is_some_and(|m| m.position() == screen.position()) {
        for _ in 0..2 {
            let _ = panel.set_size(tauri::PhysicalSize::new(width, height));
        }
    }
    let x = (center - width / 2.0).min(right - width).max(left);
    let y = if middle < (top + bottom) / 2.0 { at.y + size.height + gap } else { at.y - height - gap };
    let y = y.min(bottom - height).max(top);
    // That is where its page goes: on Windows a window's position counts the invisible resize border
    // around it too, 13 pixels on the left at 200%.
    let (Ok(page), Ok(window)) = (panel.inner_position(), panel.outer_position()) else { return };
    let (x, y) = (x - f64::from(page.x - window.x), y - f64::from(page.y - window.y));
    // macOS places windows in points, the same on every screen; Windows in each screen's pixels.
    #[cfg(target_os = "macos")]
    let to = tauri::LogicalPosition::new(x / scale, y / scale);
    #[cfg(not(target_os = "macos"))]
    let to = tauri::PhysicalPosition::new(x, y);
    let _ = panel.set_position(to);
}
