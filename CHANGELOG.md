# Changelog

## v0.1.2-rc.1 — desktop validation candidate

- Fixed Windows native add-on manifest review and source metadata lookup, preserving HTTPS, public DNS, response-size and redirect restrictions.
- Windows add-on secrets use Credential Manager; normalized manifest URLs are passed correctly to native IPC.
- Patched the zbus 5.19.2, zvariant 5.15.2 and minimatch 11.0.25 security advisories.
- Windows native media playback, P2P and Live TV transport remain unsupported; unsigned desktop validation packages only. No Android, TV, API, signing or updater release in this candidate.

## v0.1.1-rc.1 — 2026-12-29

- Published unsigned Windows/Linux desktop validation prerelease ([release](https://github.com/sidalikharef/movirune/releases/tag/v0.1.1-rc.1)).
- Windows native account transport uses the same validated API client as Linux and per-user Credential Manager storage for remembered sessions. The NSIS and MSI build checks probe the installed/extracted application with its compiled account origin and verify intentional guest override.
- Signed automatic update installation remains deferred.

## v0.1.0-rc.1 — 2026-12-28

- First public unsigned desktop preview ([release](https://github.com/sidalikharef/movirune/releases/tag/v0.1.0-rc.1)): Windows EXE/MSI, Fedora RPM, Debian/Ubuntu DEB.
- Faster desktop startup, progressive artwork and discovery, visible Search motion, scroll restoration, and improved Continue Watching.
- Window close now quits Movirune permanently rather than hiding to the system tray.
- Main-branch CI and all five packaging targets passed. AppImage/Arch artifacts remain in CI pending public upload; physical device acceptance and signing remain pending.

- Linux desktop accounts with optional Secret Service restoration and profile sync.
- Restricted progressive HTTPS playback through native mpv controls on Linux.
- Local Fedora RPM tooling and a Windows NSIS validation workflow.

- Initial project governance and contribution documentation.
