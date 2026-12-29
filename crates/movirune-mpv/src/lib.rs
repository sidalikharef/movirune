// SPDX-License-Identifier: GPL-3.0-or-later
//! Shared HTTPS capability transport. Android links no mpv or desktop process code.
#![cfg(any(target_os = "linux", target_os = "android", target_os = "ios"))]
mod adaptive;
#[cfg(any(target_os = "ios", target_os = "linux"))]
mod ios_mp4;
mod remote;
pub use remote::{Stream, provider_json, public};

#[cfg(target_os = "linux")]
include!("linux.rs");
