//! The app icon chosen in the settings, kept on this computer and put on as the app runs: the Dock's on
//! macOS, which the Dock's plug-in (dock-tile/) draws while the app is not running; the main window's and
//! the tray's on Windows. Not on Linux, where the desktop takes the icon the .desktop file names. See
//! docs/desktop.md#app-图标.

use std::io::ErrorKind;
use std::path::PathBuf;

use nexttodo_core::tr;
use nexttodo_server::error::for_user;
use tauri::path::BaseDirectory;
use tauri::{AppHandle, Manager};

/// The app's own icon, the installer's.
const DEFAULT: &str = "emerald-dark";

/// The file holding the choice, there only for an icon not the app's own.
fn file(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_config_dir().map_err(|e| for_user(&tr!("查找 App 的配置目录"), &e))?.join("app-icon"))
}

fn saved(app: &AppHandle) -> Result<String, String> {
    match std::fs::read_to_string(file(app)?) {
        Ok(icon) => Ok(icon),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(DEFAULT.to_owned()),
        Err(e) => Err(for_user(&tr!("读取 App 图标的设置"), &e)),
    }
}

/// Puts the saved icon on as the app starts; one it can't read keeps the app's own, as the log says.
pub fn start(app: &AppHandle) {
    let put = saved(app).and_then(|icon| match picture(app, &icon)? {
        // The app has its own already, or in a development build the one Tauri has just put in the Dock.
        None => Ok(()),
        png => put_on(app, png),
    });
    if let Err(e) = put {
        tracing::warn!("app icon not put on: {e}");
    }
}

#[tauri::command]
pub fn app_icon(app: AppHandle) -> Result<String, String> {
    saved(&app)
}

#[tauri::command]
pub fn set_app_icon(app: AppHandle, icon: String) -> Result<(), String> {
    // A name from the page, made into a path below: of the app's icons, `<colour>-<tile>`.
    if icon.is_empty() || !icon.bytes().all(|b| b.is_ascii_lowercase() || b == b'-') {
        return Err(tr!("不存在名为 {{name}} 的图标", name = icon.as_str()));
    }
    let png = picture(&app, &icon)?;
    let file = file(&app)?;
    let saved = if icon == DEFAULT {
        std::fs::remove_file(&file).or_else(|e| if e.kind() == ErrorKind::NotFound { Ok(()) } else { Err(e) })
    } else {
        std::fs::create_dir_all(file.parent().expect("in the config directory")).and_then(|()| std::fs::write(&file, &icon))
    };
    saved.map_err(|e| for_user(&tr!("保存 App 图标的设置"), &e))?;
    #[cfg(target_os = "macos")]
    tell_dock(&app);
    put_on(&app, png)
}

/// Has the Dock's plug-in draw the icon saved, on the tile pinned in the Dock while the app is not running.
#[cfg(target_os = "macos")]
fn tell_dock(app: &AppHandle) {
    use objc2_foundation::{NSDistributedNotificationCenter, NSString};
    let name = NSString::from_str(&format!("{}.app-icon", app.config().identifier));
    // SAFETY: no user info, whose type is what could be wrong.
    #[expect(unsafe_code, reason = "objc2-foundation marks posting unsafe for the user info")]
    unsafe {
        NSDistributedNotificationCenter::defaultCenter().postNotificationName_object_userInfo_deliverImmediately(&name, None, None, true);
    }
}

/// The picture of `icon`, none for the app's own.
fn picture(app: &AppHandle, icon: &str) -> Result<Option<Vec<u8>>, String> {
    if icon == DEFAULT {
        return Ok(None);
    }
    let path = app.path().resolve(format!("app-icons/{icon}.png"), BaseDirectory::Resource).map_err(|e| for_user(&tr!("查找图标"), &e))?;
    match std::fs::read(path) {
        Ok(png) => Ok(Some(png)),
        Err(e) if e.kind() == ErrorKind::NotFound => Err(tr!("不存在名为 {{name}} 的图标", name = icon)),
        Err(e) => Err(for_user(&tr!("读取图标"), &e)),
    }
}

/// In the Dock at once; the app's own again with none.
#[cfg(target_os = "macos")]
fn put_on(app: &AppHandle, png: Option<Vec<u8>>) -> Result<(), String> {
    // None is the bundle's icon, and a development build runs outside one: there the app's own is the one
    // Tauri puts in the Dock as it starts, tauri.conf.json's .icns.
    #[cfg(debug_assertions)]
    let png = png.or_else(|| tauri::is_dev().then(|| include_bytes!("../icons/icon.icns").to_vec()));
    app.run_on_main_thread(move || {
        use objc2::AllocAnyThread;
        let mtm = objc2::MainThreadMarker::new().expect("on the main thread");
        let image = png
            .map(|png| objc2_app_kit::NSImage::initWithData(objc2_app_kit::NSImage::alloc(), &objc2_foundation::NSData::with_bytes(&png)));
        // SAFETY: an image or none, on the main thread, as AppKit wants.
        #[expect(unsafe_code, reason = "objc2-app-kit marks the setter unsafe")]
        unsafe {
            objc2_app_kit::NSApplication::sharedApplication(mtm).setApplicationIconImage(image.flatten().as_deref());
        }
    })
    .map_err(|e| for_user(&tr!("更换图标"), &e))
}

/// The picture `png` of an icon, or the app's own with none.
#[cfg(windows)]
fn image(app: &AppHandle, png: Option<Vec<u8>>) -> Result<tauri::image::Image<'static>, String> {
    match png {
        Some(png) => tauri::image::Image::from_bytes(&png).map(tauri::image::Image::to_owned).map_err(|e| for_user(&tr!("读取图标"), &e)),
        None => Ok(app.default_window_icon().expect("tauri.conf.json has the app icon").clone().to_owned()),
    }
}

/// The icon chosen, for the tray, which marks it (card.rs); the app's own where it can't be read, as the log
/// says.
#[cfg(windows)]
pub fn chosen(app: &AppHandle) -> tauri::image::Image<'static> {
    saved(app).and_then(|icon| picture(app, &icon)).and_then(|png| image(app, png)).unwrap_or_else(|e| {
        tracing::warn!("app icon not read for the tray: {e}");
        image(app, None).expect("the app's own")
    })
}

/// On the main window and the tray; the app's own again with none.
#[cfg(windows)]
fn put_on(app: &AppHandle, png: Option<Vec<u8>>) -> Result<(), String> {
    let image = image(app, png)?;
    let set = |e: tauri::Error| for_user(&tr!("更换图标"), &e);
    app.get_webview_window("main").expect("the main window is made as the app starts").set_icon(image.clone()).map_err(set)?;
    // The main window's page can change it before the tray is made, as making the windows pumps messages;
    // `start` puts the saved one on the tray then.
    match app.tray_by_id(crate::TRAY) {
        Some(tray) => tray.set_icon(Some(crate::card::tray_icon(image, crate::reminders::waiting(app)))).map_err(set),
        None => Ok(()),
    }
}
