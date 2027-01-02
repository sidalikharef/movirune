// SPDX-License-Identifier: GPL-3.0-or-later
//! Shared HTTPS capability transport. Android links no mpv or desktop process code.
#![cfg(any(target_os = "linux", target_os = "android", windows))]
mod adaptive;
mod remote;
pub use remote::{Stream, provider_json, public};

#[cfg(target_os = "linux")]
include!("linux.rs");

#[cfg(windows)]
pub fn fetch_subtitle(url: &str) -> std::io::Result<String> {
    remote::subtitle(url)
}
