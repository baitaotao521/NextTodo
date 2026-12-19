//! Whether a window's page is in sight, as `document.hidden` tells it: not while the window is hidden or
//! minimized. WebKit follows its window; WebView2 doesn't, and is to be told (docs/desktop.md#窗口和图标),
//! as it is to keep less in memory meanwhile.
//! Told, it would slow the page's timers down, to once a second and after five minutes once a minute,
//! but for `--disable-background-timer-throttling` (`common` in lib.rs): the page runs on in a hidden
//! window, as `backgroundThrottling` has it on macOS.

use tauri::WebviewWindow;

/// Shows `window`, and tells its page.
pub fn show(window: &WebviewWindow) -> tauri::Result<()> {
    window.show()?;
    #[cfg(windows)]
    tell(window)?;
    Ok(())
}

/// Hides `window`, and tells its page.
pub fn hide(window: &WebviewWindow) -> tauri::Result<()> {
    window.hide()?;
    #[cfg(windows)]
    tell(window)?;
    Ok(())
}

/// Tells the page of `window` whether it is in sight as the window is now: as it is shown or hidden, and
/// as it is minimized or restored, which comes as a resize.
#[cfg(windows)]
pub fn tell(window: &WebviewWindow) -> tauri::Result<()> {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL, ICoreWebView2_19,
    };
    use windows::core::Interface;
    let seen = window.is_visible()? && !window.is_minimized()?;
    let memory = if seen { COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL } else { COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW };
    window.with_webview(move |w| {
        #[expect(unsafe_code, reason = "the windows crate marks every COM call unsafe; these take a flag")]
        // SAFETY: the controller and its web view are the window's own, alive while its webview is, on its thread.
        unsafe {
            let controller = w.controller();
            if let Err(e) = controller.SetIsVisible(seen) {
                tracing::warn!("telling the page whether it is in sight: {e}");
            }
            // ICoreWebView2_19 since WebView2 114.
            if let Err(e) = controller.CoreWebView2().and_then(|v| v.cast::<ICoreWebView2_19>()?.SetMemoryUsageTargetLevel(memory)) {
                tracing::warn!("telling the page how much memory to keep: {e}");
            }
        }
    })
}
