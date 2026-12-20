# Bundled uosc

- Project: uosc (https://github.com/tomasklaen/uosc)
- Pinned upstream release: `5.13.0`
- Pinned upstream revision: `d124c2c930d69446448022851373e00ae592390d`
- License: GNU Lesser General Public License v2.1 (`LICENSE.LGPL`); the upstream
  project allows conversion to GPLv2-or-later, compatible with Movirune's
  GPL-3.0-or-later distribution.
- The release's prebuilt `ziggy-*` helper binaries are intentionally **not**
  bundled. Movirune integrates local/remote subtitle and player actions through
  its own audited bridge (`scripts/uosc/movirune.lua`).
- `fonts/uosc_icons.otf` is derived from Google Material Icons Round
  (Apache-2.0, https://github.com/google/material-design-icons); its upstream
  license text is in `LICENSE-MaterialIcons.txt`.
- `fonts/uosc_textures.ttf` is distributed by uosc as part of its release.
- Movirune-specific changes: added `movirune-entry.lua`, `movirune.lua` and
  bundled `runtime/input.conf`; upstream `main.lua` is patched only to remove
  the embedded OpenSubtitles credential, disable the Ziggy downloader/update
  path, and ignore `MPV_UOSC_ZIGGY` so no external helper binary is launched.
  All other upstream Lua files are unmodified.
