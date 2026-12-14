//! The user's devices: each app and browser they use, which plugins are turned on for
//! (docs/design/plugins.md#启用和设备), and of which the web and desktop apps are locked and unlocked
//! from the others (docs/design.md#远程锁定和解锁).

use super::{DeviceId, line};
use crate::tr;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// What a device that does not say had, as all on the list did before those without the lock were.
pub fn with_pin() -> bool {
    true
}

/// How long a device unlocks when asked: not at all once it comes online later, with no one by.
pub const UNLOCK_WITHIN_MS: i64 = 2 * 60_000;

text_type!(
    /// How a device shows up among the user's, such as `Chrome · macOS`.
    DeviceName,
    |s| line(s, || tr!("设备名称"), 100)
);

text_type!(
    /// What the user wrote of a device to tell it from the others, such as `办公室的电脑`.
    DeviceNote,
    |s| line(s, || tr!("备注"), 100)
);

text_enum!(
    /// What a device runs NextTodo in: a browser, the desktop app, or a phone's app.
    DeviceApp { Browser = "browser", Desktop = "desktop", Android = "android", Ios = "ios", Harmony = "harmony" }
);

impl DeviceApp {
    /// The app a device says it is, or one older, which says only whether it is the desktop app: the
    /// others were browsers.
    pub fn said(app: Option<Self>, desktop: bool) -> Self {
        app.unwrap_or(if desktop { Self::Desktop } else { Self::Browser })
    }

    /// Whether it has the privacy lock, to be locked and unlocked from the others: a phone has a lock
    /// screen of its own.
    pub fn locks(self) -> bool {
        matches!(self, Self::Browser | Self::Desktop)
    }

    pub fn name(self) -> String {
        match self {
            Self::Browser => tr!("浏览器"),
            Self::Desktop => tr!("桌面 App"),
            Self::Android => tr!("Android App"),
            Self::Ios => tr!("iOS App"),
            Self::Harmony => tr!("鸿蒙 App"),
        }
    }
}

text_enum!(
    /// What a device is to plugins, which say which they suit (docs/design/plugins.md#适配的设备): a phone
    /// or tablet, or a computer; a browser by the system it runs on.
    DeviceKind { Phone = "phone", Computer = "computer" }
);

impl DeviceKind {
    /// What a device says it is, or one older, which says nothing: a computer, as most web and desktop
    /// apps on the list were.
    pub fn said(kind: Option<Self>) -> Self {
        kind.unwrap_or(Self::Computer)
    }

    pub fn name(self) -> String {
        match self {
            Self::Phone => tr!("手机"),
            Self::Computer => tr!("电脑"),
        }
    }
}

/// A device of the user's, as their other devices see it: to turn plugins on for, and a web or desktop
/// app to lock and unlock, one without the privacy lock on unlocked with the account's password. Nothing
/// of it is in the history, nor undone.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(from = "Kept")]
#[ts(export)]
pub struct Device {
    pub id: DeviceId,
    pub name: DeviceName,
    pub app: DeviceApp,
    pub kind: DeviceKind,
    /// With the privacy lock on, a PIN of its own; as all were before others were on the list, and
    /// are on an older server, which leaves it out.
    #[serde(default = "with_pin")]
    #[ts(as = "Option<bool>", optional)]
    pub pin: bool,
    /// The name the user gave it among the devices signed in, shown in place of `name`, which is the
    /// device's own; apart, for a device that says its own again not to find itself renamed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub alias: Option<DeviceName>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub note: Option<DeviceNote>,
    pub locked: bool,
    /// Asked of it from another device, until it has done that or let it go.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub request: Option<LockRequest>,
}

/// A device as kept before devices said their app and kind: those on the list were web and desktop apps,
/// which said which they were.
#[derive(Deserialize)]
struct Kept {
    id: DeviceId,
    name: DeviceName,
    app: Option<DeviceApp>,
    kind: Option<DeviceKind>,
    #[serde(default)]
    desktop: bool,
    #[serde(default = "with_pin")]
    pin: bool,
    #[serde(default)]
    alias: Option<DeviceName>,
    #[serde(default)]
    note: Option<DeviceNote>,
    locked: bool,
    #[serde(default)]
    request: Option<LockRequest>,
}

impl From<Kept> for Device {
    fn from(k: Kept) -> Self {
        let (app, kind) = (DeviceApp::said(k.app, k.desktop), DeviceKind::said(k.kind));
        Self { id: k.id, name: k.name, app, kind, pin: k.pin, alias: k.alias, note: k.note, locked: k.locked, request: k.request }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct LockRequest {
    /// To lock it, or else to unlock it.
    pub lock: bool,
    /// The device it was asked from.
    pub by: DeviceName,
    /// When, in milliseconds: an unlock is only done within `UNLOCK_WITHIN_MS`.
    pub at: i64,
}
