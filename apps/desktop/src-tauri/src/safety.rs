//! For the plugins' safe mode (docs/design/plugins/fallback.md#出错和安全模式): the pages found stuck, by the ids they go
//! by. A page notes the plugins it runs while in sight, and a note its page didn't take away pauses them at the
//! next start; but a page hears nothing of the app quitting, nor of its window closing, and leaves its note. So
//! the app asks each page running plugins whether it answers, and the pages take such a note only from a page
//! found stuck.

use std::collections::{HashMap, HashSet};
use std::io::ErrorKind;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use nexttodo_core::tr;
use nexttodo_server::error::for_user;
use tauri::{AppHandle, Manager, State, WebviewWindow};

/// How often it asks, and how long a page may not answer before it counts as stuck: as on Android.
const ASK_EVERY: Duration = Duration::from_secs(2);
const STUCK: Duration = Duration::from_secs(6);

pub struct Safety {
    /// Where the pages found stuck are, a line each, written at once: the app may be ended the next moment.
    file: PathBuf,
    pages: Mutex<Pages>,
}

struct Pages {
    /// The pages running plugins in sight, by their window.
    watched: HashMap<String, Watch>,
    stuck: HashSet<String>,
}

struct Watch {
    page: String,
    answered: Instant,
}

impl Safety {
    fn write(&self, stuck: &HashSet<String>) -> std::io::Result<()> {
        std::fs::create_dir_all(self.file.parent().expect("in the config directory"))?;
        std::fs::write(&self.file, stuck.iter().map(|p| format!("{p}\n")).collect::<String>())
    }
}

/// Before the pages load, which ask for what was found.
pub fn start(app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let file = app.path().app_config_dir()?.join("stuck-pages");
    let stuck = match std::fs::read_to_string(&file) {
        Ok(lines) => lines.lines().map(str::to_owned).collect(),
        Err(e) if e.kind() == ErrorKind::NotFound => HashSet::new(),
        Err(e) => return Err(e.into()),
    };
    app.manage(Safety { file, pages: Mutex::new(Pages { watched: HashMap::new(), stuck }) });
    let app = app.clone();
    std::thread::spawn(move || {
        loop {
            std::thread::sleep(ASK_EVERY);
            ask(&app);
        }
    });
    Ok(())
}

/// The page of `window`, by the id `page` it goes by, runs plugins in sight; none: not now.
#[tauri::command]
pub fn watch_page(window: WebviewWindow, safety: State<Safety>, page: Option<String>) {
    let mut pages = safety.pages.lock().unwrap();
    match page {
        Some(page) => pages.watched.insert(window.label().to_owned(), Watch { page, answered: Instant::now() }),
        None => pages.watched.remove(window.label()),
    };
}

/// Of `pages`, those found stuck; the others are forgotten, no note being left of them.
#[tauri::command]
pub fn stuck_pages(safety: State<Safety>, pages: HashSet<String>) -> Result<Vec<String>, String> {
    let mut all = safety.pages.lock().unwrap();
    let before = all.stuck.len();
    all.stuck.retain(|p| pages.contains(p));
    if all.stuck.len() < before {
        safety.write(&all.stuck).map_err(|e| for_user(&tr!("读取插件上次的运行情况"), &e))?;
    }
    Ok(all.stuck.iter().cloned().collect())
}

/// Asks each page watched whether it answers: a plugin's endless loop holds it up, and one whose renderer went
/// answers nothing but an error.
fn ask(app: &AppHandle) {
    let safety = app.state::<Safety>();
    let mut pages = safety.pages.lock().unwrap();
    let Pages { watched, stuck } = &mut *pages;
    let mut noted = false;
    watched.retain(|label, w| {
        let Some(window) = app.get_webview_window(label) else { return false };
        let (app, label, page) = (app.clone(), label.clone(), w.page.clone());
        // One that can't be asked doesn't answer either.
        let _ = window.eval_with_callback("1", move |answer| {
            if answer == "1" {
                answered(&app, &label, &page);
            }
        });
        noted |= w.answered.elapsed() > STUCK && stuck.insert(w.page.clone());
        true
    });
    if noted && let Err(e) = safety.write(stuck) {
        tracing::warn!("noting a page stuck: {e}");
    }
}

/// The page came through, should it have been found stuck: a plugin long at work. Only while it is the one
/// watched there: asked before its renderer went, the page loaded again in its place answers.
fn answered(app: &AppHandle, label: &str, page: &str) {
    let safety = app.state::<Safety>();
    let mut pages = safety.pages.lock().unwrap();
    let Pages { watched, stuck } = &mut *pages;
    let Some(w) = watched.get_mut(label).filter(|w| w.page == page) else { return };
    w.answered = Instant::now();
    if stuck.remove(page)
        && let Err(e) = safety.write(stuck)
    {
        tracing::warn!("noting a page stuck no longer: {e}");
    }
}

/// The renderer of the page of window `label` went, which a plugin taking its memory may have brought about:
/// noted before the page loads again, as the system has it do (macOS).
#[cfg(target_os = "macos")]
pub fn gone(app: &AppHandle, label: &str) {
    let safety = app.state::<Safety>();
    let mut pages = safety.pages.lock().unwrap();
    let Pages { watched, stuck } = &mut *pages;
    if let Some(w) = watched.remove(label)
        && stuck.insert(w.page)
        && let Err(e) = safety.write(stuck)
    {
        tracing::warn!("noting a page whose renderer went: {e}");
    }
}
