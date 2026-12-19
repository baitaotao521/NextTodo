//! What the community list shows of each plugin on it and sorts it by (docs/design/plugins/install.md): its
//! stars, downloads and when it last came out, counted by this server for itself from GitHub's API, and the icon in its
//! latest release. Kept a day, and in a file beside the database for a restart to go on from; counted in the background
//! while the list is wanted, a plugin at a time, of what the API allows an hour beyond what installing, updating and
//! reading the list again need.

use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::{Mutex, MutexGuard, PoisonError};

use nexttodo_core::model::PluginId;
use nexttodo_plugin_check::Refused;
use serde::{Deserialize, Serialize};

use super::Counted;
use crate::AppState;
use crate::github::LIST_READS;

/// The calls an hour left for installing, the details page and the daily check for updates, and for reading the list
/// again.
const KEEP: u32 = 20 + LIST_READS;
/// The most counting a plugin takes.
const EACH: u32 = 2;
/// How long what was counted stands, in milliseconds.
const A_DAY: i64 = 24 * 3600 * 1000;
/// The biggest icon shown in the list, which carries them.
const ICON_SIZE: usize = 32 * 1024;

#[derive(Default)]
pub struct Counts {
    /// Where they are kept; none in tests.
    file: Option<PathBuf>,
    kept: Mutex<BTreeMap<PluginId, Kept>>,
    wanted: Mutex<Wanted>,
}

/// The plugins on the list as last read, when, and whether they are being counted.
#[derive(Default)]
struct Wanted {
    listed: Vec<PluginId>,
    /// In milliseconds.
    read: i64,
    counting: bool,
}

#[derive(Serialize, Deserialize)]
struct Kept {
    /// When it was counted, in milliseconds.
    at: i64,
    /// None for one without a release, or a repository.
    counted: Option<Counted>,
    /// The SVG of the icon in the package of the release `counted` came out with; none when it can't be read.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    icon: Option<String>,
    /// The repository's name as GitHub writes it, its capitals kept; none till counted.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    name: Option<String>,
}

impl Counts {
    /// Those kept in `file`, if any: one it can't read is counted afresh.
    pub fn open(file: PathBuf) -> Self {
        let kept = match std::fs::read(&file) {
            Ok(bytes) => serde_json::from_slice(&bytes).unwrap_or_else(|e| {
                tracing::warn!(error = %e, "plugin counts unreadable, counting afresh");
                BTreeMap::new()
            }),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => BTreeMap::new(),
            Err(e) => {
                tracing::warn!(error = %e, "plugin counts unreadable, counting afresh");
                BTreeMap::new()
            }
        };
        Counts { file: Some(file), kept: Mutex::new(kept), wanted: Mutex::default() }
    }

    /// What was counted of plugin `id`, however long ago.
    pub fn of(&self, id: &PluginId) -> Option<Counted> {
        self.kept().get(id).and_then(|k| k.counted.clone())
    }

    /// The SVG of plugin `id`'s icon, as last read.
    pub fn icon(&self, id: &PluginId) -> Option<String> {
        self.kept().get(id).and_then(|k| k.icon.clone())
    }

    /// Plugin `id`'s repository's name as GitHub writes it, as last counted.
    pub fn name(&self, id: &PluginId) -> Option<String> {
        self.kept().get(id).and_then(|k| k.name.clone())
    }

    fn kept(&self) -> MutexGuard<'_, BTreeMap<PluginId, Kept>> {
        self.kept.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn wanted(&self) -> MutexGuard<'_, Wanted> {
        self.wanted.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// The plugin to count next of those listed; none when all were counted within a day of the list being read,
    /// which ends the counting with no list read meanwhile left out. Not by the time now: of a long list, the first
    /// counted would be due again before the last, and it would be counted on with no one looking.
    fn next(&self) -> Option<PluginId> {
        let mut wanted = self.wanted();
        let id = next(&wanted.listed, &self.kept(), wanted.read);
        wanted.counting = id.is_some();
        id
    }

    fn save(&self) {
        let Some(file) = &self.file else { return };
        let bytes = serde_json::to_vec(&*self.kept()).expect("counts serialize");
        let part = file.with_extension("json.part");
        // Kept only to spare GitHub after a restart: unwritten, they are counted again then.
        if let Err(e) = std::fs::write(&part, bytes).and_then(|()| std::fs::rename(&part, file)) {
            tracing::warn!(error = %e, "plugin counts not kept");
        }
    }
}

/// Counts in the background those of `listed`, the list as read now, not counted within a day: from now on, those
/// already being counted.
pub fn refresh(st: &AppState, listed: Vec<PluginId>) {
    let mut wanted = st.counts.wanted();
    (wanted.listed, wanted.read) = (listed, st.clock.now());
    if std::mem::replace(&mut wanted.counting, true) {
        return;
    }
    let st = st.clone();
    crate::spawn(async move { count(&st).await });
}

/// Counts those listed not counted within a day, never counted first, then the longest ago; waiting while the API has
/// no more to spare this hour. Stops when GitHub can't be read: one it can't count goes to the back, the next one first
/// when the list is wanted next.
async fn count(st: &AppState) {
    while let Some(id) = st.counts.next() {
        if let Some(wait) = st.github.spare(KEEP + EACH) {
            tokio::time::sleep(wait).await;
            continue;
        }
        let github = st.github.clone();
        let read = crate::spawn_blocking({
            let id = id.clone();
            move || github.count(&id, KEEP)
        })
        .await
        .expect("counting a plugin panicked");
        match read {
            Ok(read) => {
                let (counted, icon, name) = match read {
                    Some(found) => {
                        let icon = icon(st, &id, &found.counted, found.package).await;
                        (Some(found.counted), icon, Some(found.name))
                    }
                    None => (None, None, None),
                };
                st.counts.kept().insert(id, Kept { at: st.clock.now(), counted, icon, name });
            }
            // Turned away for the hour: it waits above.
            Err(_) if st.github.spare(KEEP + EACH).is_some() => continue,
            Err(e) => {
                tracing::warn!(plugin = id.as_str(), error = %e.describe(), "counting a plugin failed");
                let mut kept = st.counts.kept();
                let (counted, icon, name) =
                    kept.get(&id).map_or((None, None, None), |k| (k.counted.clone(), k.icon.clone(), k.name.clone()));
                kept.insert(id, Kept { at: st.clock.now(), counted, icon, name });
                drop(kept);
                st.counts.save();
                st.counts.wanted().counting = false;
                return;
            }
        }
        st.counts.save();
    }
}

/// The SVG of the icon in `package`, plugin `id`'s release `counted` came out with: the one kept when it is of that
/// release, else read from the package. None when it can't be: no package, one this server can't read, or no SVG
/// small enough.
async fn icon(st: &AppState, id: &PluginId, counted: &Counted, package: Option<String>) -> Option<String> {
    if let Some(Kept { counted: Some(c), icon: Some(icon), .. }) = st.counts.kept().get(id)
        && c.released == counted.released
    {
        return Some(icon.clone());
    }
    let (github, url) = (st.github.clone(), package?);
    let read = crate::spawn_blocking(move || {
        let zip = github.download(&url).map_err(|e| e.describe())?.ok_or_else(|| "no package".to_owned())?;
        let u = nexttodo_plugin_check::unpack(&zip).map_err(|r| match r {
            Refused::Newer => "for a newer NextTodo".to_owned(),
            Refused::Invalid(why) => why,
        })?;
        let icon = u.files.get(&u.manifest.icon).filter(|b| b.len() <= ICON_SIZE && nexttodo_plugin_check::is_svg(b));
        Ok::<_, String>(icon.and_then(|b| String::from_utf8(b.clone()).ok()))
    })
    .await
    .expect("reading a plugin's icon panicked");
    match read {
        Ok(svg) => svg,
        Err(why) => {
            tracing::warn!(plugin = id.as_str(), error = %why, "plugin icon not read");
            None
        }
    }
}

/// Which of `listed` to count next by what is `kept`, `now`: one never counted, else the one counted longest ago, not
/// within a day; none when all were.
fn next(listed: &[PluginId], kept: &BTreeMap<PluginId, Kept>, now: i64) -> Option<PluginId> {
    let at = |id: &PluginId| kept.get(id).map(|k| k.at);
    listed.iter().filter(|id| at(id).is_none_or(|at| now - at >= A_DAY)).min_by_key(|id| at(id)).cloned()
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOW: i64 = 1_796_112_000_000;

    fn ids(ids: &[&str]) -> Vec<PluginId> {
        ids.iter().map(|id| PluginId::try_from((*id).to_owned()).unwrap()).collect()
    }

    fn kept(at: &[(&str, i64)]) -> BTreeMap<PluginId, Kept> {
        at.iter().map(|(id, at)| (ids(&[id])[0].clone(), Kept { at: *at, counted: None, icon: None, name: None })).collect()
    }

    #[test]
    fn one_never_counted_first_then_the_longest_ago_none_within_a_day() {
        let listed = ids(&["a/old", "b/new", "c/older", "d/fresh"]);
        let mut kept = kept(&[("a/old", NOW - 2 * A_DAY), ("c/older", NOW - 3 * A_DAY), ("d/fresh", NOW - A_DAY + 1)]);
        assert_eq!(next(&listed, &kept, NOW), Some(ids(&["b/new"])[0].clone()));
        kept.insert(ids(&["b/new"])[0].clone(), Kept { at: NOW, counted: None, icon: None, name: None });
        assert_eq!(next(&listed, &kept, NOW), Some(ids(&["c/older"])[0].clone()));
        for id in ["a/old", "c/older"] {
            kept.insert(ids(&[id])[0].clone(), Kept { at: NOW, counted: None, icon: None, name: None });
        }
        assert_eq!(next(&listed, &kept, NOW), None);
    }
}
