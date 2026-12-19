//! Once a day: newer versions of the plugins installed from GitHub, and the blocklist for those installed
//! (docs/design/plugins/install.md).

use std::collections::BTreeMap;
use std::sync::Arc;

use nexttodo_core::model::{Enabled, MutationId, Package, Pending, Plugin, PluginId, PluginVersion};
use nexttodo_core::ops::Op;
use rusqlite::Connection;
use uuid::Uuid;

use super::{Blocklist, CheckedPackage, Repacked};
use crate::AppState;
use crate::drive::{Maker, Route, StepFn};
use crate::error::ApiError;
use crate::mutate::{self, Actor, Done};
use crate::store;

/// Puts the newer versions of users' plugins from GitHub in place, or offers those that may do more, or all where the
/// user turned automatic updates off; turns off
/// those whose versions the blocklist has, and back on for turning on those it no longer has. Without the
/// blocklist it does nothing; a plugin it cannot check is logged and checked again the next day.
pub async fn check(st: &AppState) -> Result<(), ApiError> {
    let installed = st.db.call(|c| Ok(store::github_plugins(c)?)).await?;
    if installed.is_empty() {
        return Ok(());
    }
    let blocklist = Arc::new(super::blocklist(st).await?);
    let mut by_plugin: BTreeMap<PluginId, Vec<(String, Package)>> = BTreeMap::new();
    for (user, p) in installed {
        by_plugin.entry(p.id).or_default().extend(p.package.map(|k| (user, k)));
    }
    for (id, users) in by_plugin {
        let newer = newer(st, &id, &users, &blocklist).await.unwrap_or_else(|e| {
            tracing::warn!(plugin = id.as_str(), error = %e.describe(), "checking a plugin for updates failed");
            None
        });
        for (user, k) in users {
            let kept = match &newer {
                Some(n) if wanted(&k, &n.manifest.version) => Some(super::keep(st, &user, n).await?),
                _ => None,
            };
            apply(st, &user, step(id.clone(), blocklist.clone(), kept)).await?;
        }
    }
    Ok(())
}

/// The package of plugin `id`'s latest release, checked, when one of `users` wants it and the blocklist has
/// not its version.
async fn newer(st: &AppState, id: &PluginId, users: &[(String, Package)], blocklist: &Blocklist) -> Result<Option<Repacked>, ApiError> {
    let github = st.github.clone();
    let release = crate::spawn_blocking({
        let id = id.clone();
        move || github.release(&id)
    })
    .await
    .expect("reading a release panicked")?;
    let version = super::version_of(&release.tag);
    let Ok(version) = PluginVersion::try_from(version.to_owned()) else { return Ok(None) };
    if !users.iter().any(|(_, k)| wanted(k, &version)) || blocklist.reason(id, version.as_str()).is_some() {
        return Ok(None);
    }
    let (zip, fetched, tag) = super::download(st, id.clone(), release).await?;
    Ok(Some(super::repacked(st, zip, Some((fetched, tag)), "repo").await?))
}

/// Whether `version` is one to put in place of `k`, or to offer: newer than the version installed and than
/// the one offered, if any, and not gone back from.
fn wanted(k: &Package, version: &PluginVersion) -> bool {
    version.newer_than(&k.manifest.version)
        && k.declined.as_ref() != Some(version)
        && k.pending.as_ref().is_none_or(|n| version.newer_than(&n.manifest.version))
}

/// What the check does to a user's plugin `id` as it is when the change is made: turned off as the blocklist
/// has its version, or let be turned on again, the versions the blocklist has not to be gone back or on to;
/// then `newer` in place of the version installed, or offered.
fn step(id: PluginId, blocklist: Arc<Blocklist>, newer: Option<CheckedPackage>) -> StepFn {
    Box::new(move |c, actor, now| changes(c, actor, &id, &blocklist, newer.as_ref(), now))
}

fn changes(
    c: &Connection,
    actor: &Actor,
    id: &PluginId,
    blocklist: &Blocklist,
    newer: Option<&CheckedPackage>,
    now: i64,
) -> Result<Option<(Vec<Op>, Done)>, ApiError> {
    let Some(before) = store::load_plugin(c, actor.user, id)? else { return Ok(None) };
    let Some(k) = &before.package else { return Ok(None) };
    let listed = |v: &PluginVersion| blocklist.reason(id, v.as_str()).is_some();
    let blocked = blocklist.reason(id, k.manifest.version.as_str()).cloned();
    let k = Package {
        previous: k.previous.clone().filter(|p| !listed(&p.manifest.version)),
        pending: k.pending.clone().filter(|n| !listed(&n.manifest.version)),
        ..k.clone()
    };
    let newer = newer.filter(|n| wanted(&k, &n.manifest.version));
    // With automatic updates turned off, each waits for the user.
    let install = newer.filter(|n| before.auto_update && !n.manifest.asks_more_than(&k.manifest));
    let pending = match newer {
        Some(n) if install.is_none() => Some(Box::new(Pending {
            manifest: n.manifest.clone(),
            file: n.file,
            size: n.size,
            release: n.release.clone().expect("downloaded from GitHub"),
        })),
        _ => k.pending.clone(),
    };
    let on = if blocked.is_some() { Enabled::OFF } else { before.on.clone() };
    let after = Plugin { on, package: Some(Package { pending, blocked, ..k }), ..before.clone() };
    let ops: Vec<Op> = install
        .map(|n| Op::PluginInstall { plugin: id.clone(), manifest: Box::new(n.manifest.clone()), file: n.file, size: n.size, on: None })
        .into_iter()
        .collect();
    if after == before && ops.is_empty() {
        return Ok(None);
    }
    let done = mutate::plugin_checked(c, actor, before, after, &ops, now)?;
    Ok(Some((ops, done)))
}

/// Makes the change `step` works out for `user`, through the drive when syncing through one.
async fn apply(st: &AppState, user: &str, step: StepFn) -> Result<(), ApiError> {
    let maker = Maker { user: user.to_owned(), token_id: String::new(), via: Some(super::UPDATE_ACTOR.to_owned()) };
    let id = MutationId(Uuid::now_v7());
    let _direct = match st.drive.route().await {
        Route::Drive(drive) => return drive.step(maker, id, step).await.map(drop),
        Route::Direct(held) => held,
    };
    let (now, hub) = (st.clock.now(), st.hub.clone());
    st.db
        .call(move |c| {
            let tx = c.transaction()?;
            let actor = maker.actor();
            let Some((ops, done)) = step(&tx, &actor, now)? else { return Ok(()) };
            let recorded = mutate::record(&tx, &actor, id, &ops, &done, now)?;
            tx.commit()?;
            hub.notify(&recorded.to);
            Ok(())
        })
        .await
}
