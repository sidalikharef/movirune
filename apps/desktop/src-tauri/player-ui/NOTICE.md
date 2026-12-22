# Nuvio player UI import

Source: https://github.com/NuvioMedia/NuvioDesktop
Revision: 1e3982b6aa5bca5b198fbd56c2077d58a1dcedae (branch Dev)
License: GNU General Public License v3.0 (see upstream LICENSE)

Imported files (vendored for Movirune experimental desktop player overlay):
- `controls.html` (upstream: `composeApp/src/desktopMain/resources/player-ui/controls.html`)
- `controls.css` (upstream: `composeApp/src/desktopMain/resources/player-ui/controls.css`)
- `controls.js` (upstream: `composeApp/src/desktopMain/resources/player-ui/controls.js`)
- `loading-indicator.js` (upstream: `composeApp/src/desktopMain/resources/player-ui/loading-indicator.js`)
- `party.js` (upstream: `composeApp/src/desktopMain/resources/player-ui/party.js`, required by controls page)
- `party.css` (upstream: `composeApp/src/desktopMain/resources/player-ui/party.css`, required by controls page)

Not imported:
- `composeApp/src/desktopMain/native/linux/engine/libnuvio_engine.so` (precompiled binary, unverifiable; not used by Movirune)

Movirune modifications:
- Added provenance headers and this notice.
- Rethemed default accent/surface colors to Movirune purple branding.
- Integrated as an X11/XWayland WebKitGTK snapshot overlay composited into Movirune's existing in-process libmpv player (Rust/Tauri port of the bridge concept from `player_bridge.cpp`); no Kotlin app migration, no Nuvio engine binary.
- WebKit security settings are kept conservative (no permissive Nuvio bridge defaults copied blindly).
- uosc is disabled in this experimental player path to avoid overlay conflicts.

Copyright and license remain with upstream authors; this derivative remains GPL-3.0-compatible with Movirune (GPL-3.0-or-later).
