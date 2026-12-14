//! Paths on this computer written in descriptions, shown in Finder, Explorer or the file manager: never
//! opened or run, being anyone's text (docs/desktop.md). Picked to be written, or dragged in.

use std::io;
use std::path::{Path, PathBuf};
use std::process::Command;

use nexttodo_core::tr;
use nexttodo_server::error::for_user;
use tauri::{AppHandle, Manager, Url, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

/// Shows `written` selected in the file manager: a path, `~/` the home folder, or a `file:` URL.
#[tauri::command]
pub async fn reveal(app: AppHandle, written: String) -> Result<(), String> {
    let path = match written.strip_prefix("~/") {
        Some(rest) => app.path().home_dir().map_err(|e| e.to_string())?.join(rest),
        // One naming another computer is a path on Windows only, to a network share.
        None => match Url::parse(&written) {
            Ok(url) if url.scheme() == "file" => url.to_file_path().unwrap_or_default(),
            _ => PathBuf::from(&written),
        },
    };
    tauri::async_runtime::spawn_blocking(move || {
        let failed = |e: io::Error| for_user(&tr!("在文件管理器中显示"), &e);
        if !path.is_absolute() || !path.try_exists().map_err(failed)? {
            return Err(tr!("这台电脑上不存在 {{path}}", path = written));
        }
        show(&path).map_err(failed)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The files, or folders, the user picks in `window` to link to in a description; none when they cancel.
#[tauri::command]
pub async fn pick_paths(window: WebviewWindow, folders: bool) -> Result<Vec<String>, String> {
    let dialog = window.dialog().file().set_parent(&window);
    let picked =
        tauri::async_runtime::spawn_blocking(move || if folders { dialog.blocking_pick_folders() } else { dialog.blocking_pick_files() })
            .await
            .map_err(|e| for_user(&tr!("选择文件"), &e))?;
    picked
        .unwrap_or_default()
        .into_iter()
        .map(|p| p.into_path().map(|p| p.display().to_string()).map_err(|e| for_user(&tr!("选择文件"), &e)))
        .collect()
}

/// The folders being dragged, or dragged last, as Finder leaves them on the drag pasteboard: those a page
/// has just had dropped on it, whose paths its drop event doesn't give (docs/desktop.md#附件).
#[cfg(target_os = "macos")]
#[tauri::command]
pub fn dragged_paths() -> Vec<String> {
    use objc2_app_kit::{NSPasteboard, NSPasteboardNameDrag, NSPasteboardTypeFileURL};
    #[expect(unsafe_code, reason = "objc2-app-kit gives AppKit's constants as extern statics")]
    // SAFETY: constants, there as long as AppKit is.
    let (drag, file) = unsafe { (NSPasteboardNameDrag, NSPasteboardTypeFileURL) };
    let items = NSPasteboard::pasteboardWithName(drag).pasteboardItems().map(|items| items.to_vec()).unwrap_or_default();
    items
        .iter()
        .filter_map(|item| Url::parse(&item.stringForType(file)?.to_string()).ok()?.to_file_path().ok())
        .filter(|path| path.is_dir())
        // A folder's comes with a slash at the end.
        .map(|path| path.components().collect::<PathBuf>().display().to_string())
        .collect()
}

/// Tells the page of `window` the paths of the folders it posts to WebView2 as it has them dropped on it,
/// which its drop event doesn't give: as the event the message names, `dropped-paths:<n>`
/// (docs/desktop.md#附件).
#[cfg(windows)]
pub fn tell_dropped_paths(window: &WebviewWindow) -> tauri::Result<()> {
    let to = window.clone();
    window.with_webview(move |webview| {
        if let Err(e) = listen_for_dropped(&webview, to) {
            tracing::warn!("folders dropped won't be linked: {e}");
        }
    })
}

#[cfg(windows)]
#[expect(unsafe_code, reason = "webview2-com marks every COM call unsafe")]
fn listen_for_dropped(webview: &tauri::webview::PlatformWebview, to: WebviewWindow) -> windows::core::Result<()> {
    use tauri::Emitter;
    use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2File, ICoreWebView2WebMessageReceivedEventArgs2};
    use webview2_com::{WebMessageReceivedEventHandler, take_pwstr};
    use windows::core::{Interface, PWSTR};
    let handler = WebMessageReceivedEventHandler::create(Box::new(move |_, args| {
        let Some(args) = args else { return Ok(()) };
        let mut message = PWSTR::null();
        // SAFETY: the event's own arguments, on the web view's thread; the string comes back ours to free.
        let asked = if unsafe { args.TryGetWebMessageAsString(&mut message) }.is_ok() { take_pwstr(message) } else { String::new() };
        // Tauri's own messages, which it takes too.
        if !asked.strip_prefix("dropped-paths:").is_some_and(|n| n.parse::<u32>().is_ok()) {
            return Ok(());
        }
        let paths = (|| -> windows::core::Result<Vec<String>> {
            // SAFETY: as above; each object is one the page posted, a `File` given as a CoreWebView2File.
            unsafe {
                let objects = args.cast::<ICoreWebView2WebMessageReceivedEventArgs2>()?.AdditionalObjects()?;
                let mut count = 0;
                objects.Count(&mut count)?;
                (0..count)
                    .map(|i| {
                        let mut path = PWSTR::null();
                        objects.GetValueAtIndex(i)?.cast::<ICoreWebView2File>()?.Path(&mut path)?;
                        Ok(take_pwstr(path))
                    })
                    .collect()
            }
        })()
        .map_err(|e| e.to_string());
        if let Err(e) = to.emit_to(to.label(), &asked, paths) {
            tracing::warn!("folders dropped not told: {e}");
        }
        Ok(())
    }));
    let mut token = 0;
    // SAFETY: the window's own controller, alive while its webview is, on its thread.
    unsafe { webview.controller().CoreWebView2()?.add_WebMessageReceived(&handler, &mut token) }
}

#[cfg(target_os = "macos")]
pub(crate) fn show(path: &Path) -> io::Result<()> {
    run(Command::new("open").arg("-R").arg(path))
}

#[cfg(windows)]
pub(crate) fn show(path: &Path) -> io::Result<()> {
    use std::os::windows::process::CommandExt;
    // One argument as Explorer reads it, the path quoted: it has no quotes in it on Windows. Explorer
    // says it failed when it did not.
    Command::new("explorer").raw_arg(format!("/select,\"{}\"", path.display())).status().map(drop)
}

/// No file manager selects an item the same way here: the folder it is in, or itself if it is one.
#[cfg(target_os = "linux")]
pub(crate) fn show(path: &Path) -> io::Result<()> {
    let folder = if path.is_dir() { path } else { path.parent().unwrap_or(path) };
    run(Command::new("xdg-open").arg(folder))
}

/// Waits for it to end, failing when it does: not naming the path, which is the user's.
#[cfg(not(windows))]
fn run(command: &mut Command) -> io::Result<()> {
    let status = command.status()?;
    if status.success() { Ok(()) } else { Err(io::Error::other(format!("{}: {status}", command.get_program().display()))) }
}
