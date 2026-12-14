//! What was copied in another app while the main window was away, offered to be added when it has a
//! date or time in it. Not on Linux, where under Wayland an app reads the clipboard through GTK only. See
//! docs/desktop.md#剪贴板里的事项.

use std::sync::Mutex;

use nexttodo_core::tr;
use nexttodo_server::error::for_user;
use serde::Serialize;
use tauri::State;

/// How the clipboard was as the main window last lost the focus.
#[derive(Default)]
pub struct Marked(Mutex<Option<Mark>>);

impl Marked {
    /// Whether the clipboard is no longer as marked: then marked `now`.
    fn renew(&self, now: &Mark) -> bool {
        let mut was = self.0.lock().unwrap();
        let renewed = was.as_ref() != Some(now);
        if renewed {
            *was = Some(now.to_owned());
        }
        renewed
    }
}

/// On macOS its change count, which the system doesn't tell the user of reading; on Windows its text.
#[cfg(target_os = "macos")]
type Mark = isize;
#[cfg(windows)]
type Mark = Option<String>;

/// What was copied, for the page: its text, which it looks for a date or time in; or, on macOS, where
/// reading it would have the system ask the user, that the system takes it for an event, as of the change
/// count `change`.
#[derive(Serialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Offer {
    Text {
        text: String,
    },
    #[cfg(target_os = "macos")]
    Event {
        change: isize,
    },
}

#[tauri::command]
pub fn clipboard_mark(marked: State<'_, Marked>) -> Result<(), String> {
    *marked.0.lock().unwrap() = Some(mark()?);
    Ok(())
}

/// What was copied since the mark, once: it is marked again.
#[tauri::command]
pub async fn clipboard_offer(marked: State<'_, Marked>) -> Result<Option<Offer>, String> {
    let now = mark()?;
    if !marked.renew(&now) {
        return Ok(None);
    }
    offer(now).await
}

#[cfg(windows)]
fn mark() -> Result<Mark, String> {
    match arboard::Clipboard::new().and_then(|mut c| c.get_text()) {
        Ok(text) => Ok(Some(text)),
        Err(arboard::Error::ContentNotAvailable) => Ok(None),
        Err(e) => Err(for_user(&tr!("读取剪贴板"), &e)),
    }
}

#[cfg(windows)]
async fn offer(now: Mark) -> Result<Option<Offer>, String> {
    Ok(now.map(|text| Offer::Text { text }))
}

#[cfg(target_os = "macos")]
use objc2_app_kit::NSPasteboard;

#[cfg(target_os = "macos")]
fn mark() -> Result<Mark, String> {
    Ok(NSPasteboard::generalPasteboard().changeCount())
}

/// Read only where the system doesn't ask the user: before macOS 15.4, or allowed always.
#[cfg(target_os = "macos")]
async fn offer(now: Mark) -> Result<Option<Offer>, String> {
    use objc2_app_kit::NSPasteboardAccessBehavior;
    let behavior = objc2::available!(macos = 15.4).then(|| NSPasteboard::generalPasteboard().accessBehavior());
    if behavior.is_none_or(|b| b == NSPasteboardAccessBehavior::AlwaysAllow) {
        return Ok(text().map(|text| Offer::Text { text }));
    }
    if behavior == Some(NSPasteboardAccessBehavior::AlwaysDeny) {
        return Ok(None);
    }
    Ok(event().await?.then_some(Offer::Event { change: now }))
}

/// The text the user agreed to add, read now: the system may ask them to allow it. None when it isn't
/// there, or not as of the change count `change` they were asked about.
#[cfg(target_os = "macos")]
#[tauri::command]
pub fn clipboard_text(change: isize) -> Option<String> {
    (NSPasteboard::generalPasteboard().changeCount() == change).then(text).flatten()
}

/// Whether the system takes what is on it for an event, without reading it.
#[cfg(target_os = "macos")]
async fn event() -> Result<bool, String> {
    detect().await.map_err(|e| for_user(&tr!("识别剪贴板"), &e))?.map_err(|e| for_user(&tr!("识别剪贴板"), &std::io::Error::other(e)))
}

/// Asks AppKit, which keeps the block until it answers through it. Only on macOS 15.4 or later.
#[cfg(target_os = "macos")]
#[expect(unsafe_code, reason = "the block gets raw pointers")]
fn detect() -> tokio::sync::oneshot::Receiver<Result<bool, String>> {
    use block2::RcBlock;
    use objc2_app_kit::NSPasteboardDetectionPattern;
    use objc2_foundation::{NSError, NSSet};
    let pattern = calendar_event();
    let (sent, told) = tokio::sync::oneshot::channel();
    let sent = Mutex::new(Some(sent));
    let done = RcBlock::new(move |found: *mut NSSet<NSPasteboardDetectionPattern>, error: *mut NSError| {
        // SAFETY: AppKit gives either, valid for the call.
        let result = match unsafe { found.as_ref() } {
            Some(found) => Ok(found.containsObject(pattern)),
            None => Err(unsafe { error.as_ref() }.map(|e| e.localizedDescription().to_string()).unwrap_or_default()),
        };
        if let Some(sent) = sent.lock().unwrap().take() {
            let _ = sent.send(result);
        }
    });
    NSPasteboard::generalPasteboard().detectPatternsForPatterns_completionHandler(&NSSet::from_slice(&[pattern]), &done);
    told
}

/// AppKit's constant for an event, looked up as the app runs: linked to, the app wouldn't start on the
/// macOS before 15.4 it supports, which have it not.
#[cfg(target_os = "macos")]
const CALENDAR_EVENT: &std::ffi::CStr = c"NSPasteboardDetectionPatternCalendarEvent";

#[cfg(target_os = "macos")]
#[expect(unsafe_code, reason = "a constant found by name")]
fn calendar_event() -> &'static objc2_app_kit::NSPasteboardDetectionPattern {
    // SAFETY: on macOS 15.4 or later, which `detect` is only called on, AppKit has the constant: an
    // NSString it keeps for good.
    unsafe { &**libc::dlsym(libc::RTLD_DEFAULT, CALENDAR_EVENT.as_ptr()).cast::<*const objc2_app_kit::NSPasteboardDetectionPattern>() }
}

#[cfg(target_os = "macos")]
#[expect(unsafe_code, reason = "objc2-app-kit marks AppKit's constants unsafe to read")]
fn text() -> Option<String> {
    use objc2_app_kit::NSPasteboardTypeString;
    // SAFETY: a constant AppKit defines.
    NSPasteboard::generalPasteboard().stringForType(unsafe { NSPasteboardTypeString }).map(|s| s.to_string())
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    /// Without linking to it, as the app doesn't: the tests run on the macOS before 15.4 too.
    #[test]
    #[expect(unsafe_code, reason = "a constant found by name")]
    fn finds_the_event_pattern_by_name() {
        if objc2::available!(macos = 15.4) {
            // SAFETY: a lookup only.
            assert!(!unsafe { libc::dlsym(libc::RTLD_DEFAULT, super::CALENDAR_EVENT.as_ptr()) }.is_null());
            assert!(!super::calendar_event().is_empty());
        }
    }
}
