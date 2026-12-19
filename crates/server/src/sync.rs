//! Reading data and submitting mutations.

use crate::rt::Instant;
use axum::extract::rejection::QueryRejection;
use axum::extract::{Query, State};
use nexttodo_core::board::Snapshot;
use nexttodo_core::model::{Effect, MutationId, PluginId};
use nexttodo_core::ops::Mutation;
use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::AppState;
use crate::auth::Auth;
use crate::drive::{self, Maker, Route};
use crate::error::{ApiError, Json};
use crate::mutate::{self, Applied};
use crate::runs;
use crate::store;

#[derive(Serialize, TS)]
#[ts(export)]
pub struct SeqSnapshot {
    /// Whose data this is: a browser that switched accounts meanwhile must not take it for the
    /// previous account's.
    user: String,
    seq: i64,
    #[serde(flatten)]
    snapshot: Snapshot,
}

pub async fn snapshot(State(st): State<AppState>, auth: Auth) -> Result<Json<SeqSnapshot>, ApiError> {
    st.db
        .call(move |c| {
            // One read: the `delete-user` command may write between two (docs/design.md#账号).
            let c = c.transaction()?;
            Ok(SeqSnapshot {
                seq: store::latest_seq(&c, &auth.user_id)?,
                snapshot: store::snapshot(&c, &auth.user_id)?,
                user: auth.user_id,
            })
        })
        .await
        .map(Json)
}

#[derive(Deserialize)]
pub struct Since {
    since: i64,
}

/// One mutation in the log, as a user receives it: what they see of it.
#[derive(Serialize, TS)]
#[ts(export)]
pub struct LogEntry {
    seq: i64,
    id: MutationId,
    /// Who made it.
    user: String,
    /// The API token's name; `null` for a user's own devices.
    actor: Option<String>,
    /// The plugin that made it, through `nt.apply`.
    plugin: Option<PluginId>,
    effects: Vec<Effect>,
    /// Where in `effects` what went on in plugins' hidden folders is, which only the plugins are told of
    /// (docs/design/plugins/folders.md).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    #[ts(as = "Option<Vec<usize>>", optional)]
    hidden: Vec<usize>,
    created_at: i64,
}

#[derive(Serialize, TS)]
#[ts(export)]
pub struct Changes {
    pub seq: i64,
    pub changes: Vec<LogEntry>,
}

pub async fn changes(
    State(st): State<AppState>,
    auth: Auth,
    query: Result<Query<Since>, QueryRejection>,
) -> Result<Json<Changes>, ApiError> {
    let Query(Since { since }) = query.map_err(|e| ApiError::invalid(e.body_text(), Some("since".into())))?;
    st.db.call(move |c| changes_since(c, &auth.user_id, since)).await.map(Json)
}

/// The changes `user` is to see after `since`, or a `resync` error when they are no longer kept, or
/// the user has joined or left a shared folder since.
pub fn changes_since(c: &Connection, user: &str, since: i64) -> Result<Changes, ApiError> {
    // One read: the `delete-user` command may write between two, past the point it has copies download
    // everything again (docs/design.md#账号).
    let c = &c.unchecked_transaction()?;
    let pruned: i64 = c.query_row("SELECT pruned_seq FROM users WHERE id = ?1", [user], |r| r.get(0))?;
    if since < pruned {
        return Err(ApiError::resync());
    }
    let mut stmt = c.prepare_cached(
        "SELECT m.seq, m.id, m.owner_id, m.actor, m.plugin, coalesce(d.effects, m.effects), m.created_at,
           CASE WHEN m.hidden IS NOT NULL AND d.effects IS NOT NULL THEN m.effects END, m.hidden
         FROM deliveries d JOIN mutations m ON m.seq = d.seq WHERE d.user_id = ?1 AND d.seq > ?2 ORDER BY d.seq",
    )?;
    let rows = stmt.query_map(params![user, since], |r| {
        Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get::<_, String>(5)?, r.get(6)?, r.get(7)?, r.get(8)?))
    })?;
    let mut changes = Vec::new();
    for row in rows {
        let (seq, id, user, actor, plugin, effects, created_at, all, hidden) = row?;
        let effects: Vec<Effect> = serde_json::from_str(&effects)?;
        let hidden = mutate::hidden_seen(&effects, all, hidden)?;
        changes.push(LogEntry { seq, id, user, actor, plugin, effects, hidden, created_at });
    }
    Ok(Changes { seq: store::latest_seq(c, user)?, changes })
}

pub async fn mutate(State(st): State<AppState>, auth: Auth, Json(m): Json<Mutation>) -> Result<Json<Applied>, ApiError> {
    auth.require_write()?;
    Ok(Json(submit(&st, auth.into(), m).await?))
}

/// Makes change `m` as `maker`, through the drive the data syncs through, if it does.
pub(crate) async fn submit(st: &AppState, maker: Maker, m: Mutation) -> Result<Applied, ApiError> {
    let _direct = match st.drive.route().await {
        Route::Drive(d) => {
            let agent = runs::agent_for(st, &maker, &m).await?;
            return d.mutate(maker, m, agent, Some(Instant::now() + drive::WAIT)).await;
        }
        Route::Direct(held) => held,
    };
    let now = st.clock.now();
    let hub = st.hub.clone();
    st.db
        .call(move |c| {
            let (applied, to) = mutate::apply(c, &maker.actor(), &m, now)?;
            hub.notify(&to);
            Ok(applied)
        })
        .await
}
