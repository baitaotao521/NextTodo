//! Where the main window was left and how large, maximized or not, for the next start
//! (docs/desktop.md#窗口和图标).

use std::error::Error;
use std::io::ErrorKind;
use std::path::PathBuf;
use std::sync::LazyLock;
use std::sync::mpsc::{self, Receiver, Sender};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, LogicalSize, Manager, WebviewWindow, Window};

use crate::frame::{self, Frame};

/// How long it stays put before it is kept.
const SETTLE: Duration = Duration::from_secs(1);

#[derive(Default, Serialize, Deserialize)]
struct Kept {
    /// Where it was and how large while not maximized; none before it was first moved or sized.
    frame: Option<Frame>,
    maximized: bool,
}

fn file(app: &AppHandle) -> tauri::Result<PathBuf> {
    Ok(app.path().app_config_dir()?.join("window.json"))
}

fn kept(app: &AppHandle) -> Result<Kept, Box<dyn Error>> {
    match std::fs::read(file(app)?) {
        Ok(json) => Ok(serde_json::from_slice(&json)?),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(Kept::default()),
        Err(e) => Err(e.into()),
    }
}

/// Puts the window, made hidden, where it was left; where the system puts it if that screen is gone or
/// scaled otherwise. On Linux only as large: under Wayland a window neither knows where it is nor says.
pub fn restore(window: &WebviewWindow) -> Result<(), Box<dyn Error>> {
    let kept = kept(window.app_handle())?;
    match kept.frame {
        Some(frame) if cfg!(target_os = "linux") => window.set_size(LogicalSize::new(frame.width, frame.height))?,
        Some(frame) if frame::on_screen(window.app_handle(), &frame) => frame::set_frame(window, frame)?,
        _ => {}
    }
    if kept.maximized {
        window.maximize()?;
    }
    Ok(())
}

static MOVES: LazyLock<Sender<Window>> = LazyLock::new(|| {
    let (moves, settled) = mpsc::channel();
    std::thread::spawn(move || settle(settled));
    moves
});

/// Kept once it has stayed put for `SETTLE`: on Windows and Linux it is told moved before it is told
/// maximized, and a drag moves it many times.
pub fn moved(window: &Window) {
    // An error only means the thread panicked, which said so.
    let _ = MOVES.send(window.clone());
}

fn settle(moves: Receiver<Window>) {
    while let Ok(mut window) = moves.recv() {
        while let Ok(later) = moves.recv_timeout(SETTLE) {
            window = later;
        }
        if let Err(e) = keep(&window) {
            tracing::warn!("main window's place not kept: {e}");
        }
    }
}

fn keep(window: &Window) -> Result<(), Box<dyn Error>> {
    let Some(now) = now(window)? else { return Ok(()) };
    let app = window.app_handle();
    let mut kept = kept(app)?;
    kept.maximized = now.maximized;
    kept.frame = now.frame.or(kept.frame);
    crate::write_json(&file(app)?, &kept)?;
    Ok(())
}

/// As it is now, read at once on the main thread: each getter called from here is a message of its own,
/// and the window may change between them. None while minimized, when on Windows it is off every screen,
/// or full screen, when it has no frame of its own.
fn now(window: &Window) -> Result<Option<Kept>, Box<dyn Error>> {
    let (tell, told) = mpsc::channel();
    let read = window.clone();
    window.run_on_main_thread(move || {
        let now = (|| {
            if read.is_minimized()? || read.is_fullscreen()? {
                return tauri::Result::Ok(None);
            }
            let maximized = read.is_maximized()?;
            Ok(Some(Kept { frame: if maximized { None } else { frame::frame_of(&read) }, maximized }))
        })();
        // An error only means the thread asking has gone.
        let _ = tell.send(now);
    })?;
    Ok(told.recv()??)
}
