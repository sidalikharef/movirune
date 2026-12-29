// SPDX-License-Identifier: GPL-3.0-or-later
//! Single-owner local capability server for authorized playback and diagnostics.
#[cfg(target_os = "android")]
mod android;
#[cfg(any(target_os = "ios", all(test, target_os = "linux")))]
mod ios;
#[cfg(any(target_os = "android", all(test, target_os = "linux")))]
mod torrent;
#[cfg(not(target_os = "ios"))]
include!("peer_diagnostic.rs");
