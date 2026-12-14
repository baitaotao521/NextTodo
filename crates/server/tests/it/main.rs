//! The server's integration tests, in one binary: linked once, the tests of every module run in
//! parallel.

mod common;

mod accounts;
mod ai;
mod api;
mod apply;
mod attachments;
#[cfg(feature = "mail")]
mod hooks;
mod ical;
mod language;
mod local;
#[cfg(feature = "mail")]
mod mail;
mod plugins;
#[cfg(feature = "mail")]
mod qq;
mod reminders;
mod share;
mod snapshot;
mod sync;
mod tools;
mod transfer;
mod upgrade;
mod web;
