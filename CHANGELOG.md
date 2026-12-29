# Changelog

## Unreleased

- Prepare desktop version 0.1.1 for owner-reviewed Windows validation (candidate only; no new public download yet).
- Windows native account transport now uses the same validated API client as Linux and per-user Credential Manager storage for remembered sessions. The NSIS and MSI build checks probe the installed/extracted application with its compiled account origin and verify intentional guest override.
- Signed automatic update installation remains deferred. Owner sign-in, installation/upgrade, and playback testing remain required; unsigned builds are not a signed stable release.

## v0.1.0-rc.1 — 2026-12-28

- First public unsigned desktop preview ([release](https://github.com/sidalikharef/movirune/releases/tag/v0.1.0-rc.1)): Windows EXE/MSI, Fedora RPM, Debian/Ubuntu DEB.
- Faster desktop startup, progressive artwork and discovery, visible Search motion, scroll restoration, and improved Continue Watching.
- Window close now quits Movirune permanently rather than hiding to the system tray.
- Main-branch CI and all five packaging targets passed. AppImage/Arch artifacts remain in CI pending public upload; physical device acceptance and signing remain pending.

- Linux desktop accounts with optional Secret Service restoration and profile sync.
- Restricted progressive HTTPS playback through native mpv controls on Linux.
- Local Fedora RPM tooling and a Windows NSIS validation workflow.

- Initial project governance and contribution documentation.
