//! The user's reminders and daily digests as the web app hands them to the device, for the Android app to
//! fetch before it shows one: what changed elsewhere meanwhile counts (docs/android/reminders.md#弹出前先取最新的).

use axum::Json;
use axum::extract::State;
use jiff::{Timestamp, civil, tz};
use nexttodo_core::board::{Board, Now};
use nexttodo_core::model::{BuiltIn, Date, Time};
use nexttodo_core::reminders::{self, DeviceDigests, DeviceReminder, Telling, Zone};
use nexttodo_core::tr;
use serde::{Deserialize, Serialize};

use crate::auth::Auth;
use crate::error::ApiError;
use crate::{AppState, store};

/// A time zone of the database here.
pub(crate) struct Local(tz::TimeZone);

impl Local {
    /// The zone of IANA name `name`; none for one not known here.
    pub(crate) fn named(name: &str) -> Option<Local> {
        #[cfg(target_os = "android")]
        return ANDROID_ZONES.as_ref()?.get(name).ok().map(Local);
        #[cfg(not(target_os = "android"))]
        tz::TimeZone::get(name).ok().map(Local)
    }

    /// The date and time it is at moment `ms`; none before the first date there is.
    pub(crate) fn clock(&self, ms: i64) -> Option<(Date, Time)> {
        let at = self.0.to_datetime(Timestamp::from_millisecond(ms).ok()?);
        let date = Date::try_from(format!("{:04}-{:02}-{:02}", at.year(), at.month(), at.day())).ok()?;
        Some((date, Time::try_from(format!("{:02}:{:02}", at.hour(), at.minute())).expect("HH:MM")))
    }
}

/// Android's time zones, where its C library looks for them, those updated first: jiff looks only where
/// systems before Android 10 keep them.
#[cfg(target_os = "android")]
static ANDROID_ZONES: std::sync::LazyLock<Option<tz::TimeZoneDatabase>> = std::sync::LazyLock::new(|| {
    ["/data/misc/zoneinfo/current/tzdata", "/apex/com.android.tzdata/etc/tz/tzdata", "/system/usr/share/zoneinfo/tzdata"]
        .into_iter()
        .find_map(|path| tz::TimeZoneDatabase::from_concatenated_path(path).ok())
});

impl Zone for Local {
    fn moment(&self, date: &Date, time: &Time) -> Option<i64> {
        let date: civil::Date = date.as_str().parse().expect("YYYY-MM-DD");
        let time: civil::Time = time.as_str().parse().expect("HH:MM");
        self.0.to_timestamp(date.to_datetime(time)).ok().map(Timestamp::as_millisecond)
    }

    fn now(&self, ms: i64) -> Option<Now> {
        self.clock(ms).map(|(today, time)| Now { today, time: Some(time) })
    }
}

/// Where the device is, the moment it is there, and how it says its reminders.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Asked {
    zone: String,
    /// Milliseconds since 1970-01-01.
    now: i64,
    telling: Telling,
    /// When the daily digest comes; none while it is off. As it was when the device asked for it to come,
    /// which the daily summary plugin may have turned off for it since.
    digest: Option<Time>,
}

/// What the device takes, with the last change it counts.
#[derive(Serialize)]
pub struct Fetched {
    reminders: Vec<DeviceReminder>,
    digest: DeviceDigests,
    seq: i64,
}

pub async fn device(State(st): State<AppState>, auth: Auth, Json(asked): Json<Asked>) -> Result<Json<Fetched>, ApiError> {
    let zone = Local::named(&asked.zone)
        .ok_or_else(|| ApiError::invalid(tr!("时区“{{s}}”不是 IANA 时区名", s = asked.zone), Some("zone".into())))?;
    let now = zone.now(asked.now).ok_or_else(|| ApiError::invalid(tr!("时间超出范围"), Some("now".into())))?;
    st.db
        .call(move |c| {
            // One read: the `delete-user` command may write between two (docs/design.md#账号).
            let c = c.transaction()?;
            let seq = store::latest_seq(&c, &auth.user_id)?;
            let snap = store::snapshot(&c, &auth.user_id)?;
            let board = Board::new(&snap, now, &auth.user_id);
            // Of a device on the list: the daily summary plugin on for it (docs/design/plugins.md#内置插件).
            let devices = store::session_devices(&c, &auth.token_id)?;
            let summary = BuiltIn::DailySummary.on(&snap.plugins);
            let digest = asked.digest.filter(|_| devices.is_empty() || devices.iter().any(|d| summary.covers(d.id, d.kind)));
            Ok(Fetched {
                reminders: reminders::device_reminders(&board, &zone, asked.telling, asked.now),
                digest: reminders::device_digests(&board, &zone, digest.as_ref(), asked.telling == Telling::Hidden),
                seq,
            })
        })
        .await
        .map(Json)
}
