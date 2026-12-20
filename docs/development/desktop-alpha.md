# Desktop alpha acceptance

These are unsigned engineering builds. Test with a new OS account or disposable VM. Keep private media, account identifiers and provider URLs out of reports. The official website and account service are separate.

## Fedora 45 x86-64

Use the [development prerequisites](fedora.md) and install rpm-build, desktop-file-utils, mpv, ffmpeg-free, zenity and libsecret. Run from the repository root with Node 22.24 or newer.

```sh
pnpm install --frozen-lockfile
bash scripts/rpm-alpha.sh
```

To build an alpha package whose native account client defaults to the live alpha service without hardcoding it into ordinary stable builds:

```sh
MOVIRUNE_ALPHA_ACCOUNT_ORIGIN=https://movirune-server.sidalikharef.cc bash scripts/rpm-alpha.sh
```

`MOVIRUNE_ACCOUNT_ORIGIN` still overrides that default at runtime. Diagnostics display the active account environment and service, and the Profiles screen shows the environment next to the service. A build without either setting remains guest-only until launched with a valid runtime origin.

Use the exact file printed by the script. Inspect the digest, requirements and payload first. The following runs the unpacked executable without installing it or overriding system package policies.

```sh
rpmfile=$(ls -t target/alpha/movirune-*.rpm | head -1)
sha256sum "$rpmfile"
rpm -Kv "$rpmfile"
rpm -qpR "$rpmfile"
rpm -qpl "$rpmfile"
root=$(mktemp -d)
rpm2cpio "$rpmfile" | (cd "$root" && cpio -idm)
desktop-file-validate "$root/usr/share/applications/org.movirune.desktop.desktop"
GDK_BACKEND=x11 "$root/usr/bin/movirune-desktop"
```

Expect missing OpenPGP signatures on local builds. For installation testing on a clean disposable Fedora VM, run `sudo dnf install "$rpmfile"`, launch `movirune-desktop`, then `sudo dnf remove movirune`. Stop if local policy requires a trusted signature. Never overwrite another installation. Uninstallation should preserve personal data in the XDG application data directory under org.movirune.desktop.

The Linux integrated player uses bundled uosc 5.13.0 controls rendered by libmpv as OSD inside the existing GtkGLArea; the WebView remains opaque and hidden after the first frame. The embedded asset list is pinned in `crates/movirune-mpv/src/uosc.rs`, with license and font attribution in `crates/movirune-mpv/resources/uosc/`. `load-scripts=no`, `config=no` and `input-default-bindings=no` remain set: only the bundled entry script and reviewed input bindings load. Thumbfast and the uosc Ziggy helper binaries are not bundled, so timeline heatmaps and thumbnail requests stay disabled. The older custom GTK overlay is disabled by default and available only with `MOVIRUNE_LEGACY_CHROME=1` as a temporary comparison fallback.

The RPM ships the Tauri executable, icon, desktop entry and GPL license. Fedora supplies WebKitGTK, Zenity, Secret Service tools, timeout, mpv and ffprobe. No media codec pack or libmpv DLL is redistributed. Examine `rpm -qpR`, `rpm -q --qf '%{NAME} %{LICENSE}\\n' mpv ffmpeg-free webkit2gtk4.1 libsecret zenity`, Cargo.lock and frontend license inventory for each build before distribution. This is not a distribution clearance. AppImage needs separate dependency and desktop portal review.

## Windows

Follow [Windows setup](windows.md). In PowerShell from the root run

```powershell
pnpm install --frozen-lockfile
pnpm --filter @movirune/desktop tauri build --bundles nsis --config src-tauri/alpha.windows.json
Get-ChildItem target/release/bundle/nsis/*.exe
```

The Windows alpha workflow retains unsigned NSIS artifacts for seven days. Test installation and removal in a clean VM with WebView2. Check icon, launch, scale, keyboard navigation and offline guest browsing. The Linux mpv and Secret Service implementations are excluded. Windows native playback requires a separately reviewed rendering host and DLL supply chain. Credential Manager, installer signing and physical Windows validation remain open.

## Automated packaged add-on acceptance

`tests/packaged-addons.mjs` drives the release executable through WebKitWebDriver/tauri-driver (headless Weston or an isolated display) against a temporary public HTTPS reference-provider tunnel. It verifies review geometry, install, configuration, enablement, restart persistence, source states, native decoded playback and resume. Guest mode uses `MOVIRUNE_DISABLE_ACCOUNT=1`; account mode uses a fresh disposable PostgreSQL/API Compose project via runtime `MOVIRUNE_ACCOUNT_ORIGIN` and two profiles to verify account-wide persistence and independent enablement. Never point the reference provider at the production account server.

```sh
pnpm desktop:build:alpha
# Example: package binary plus temporary tunnel and isolated local API running
WEBDRIVER_URL=http://127.0.0.1:4455 PACKAGED_E2E_MODE=guest \
  PROVIDER_MANIFEST_URL=https://reference.example.test/manifest.json \
  MOVIRUNE_APP_BINARY="$PWD/target/release/movirune-desktop" \
  node tests/packaged-addons.mjs
WEBDRIVER_URL=http://127.0.0.1:4456 PACKAGED_E2E_MODE=account \
  MOVIRUNE_E2E_API_ORIGIN=http://127.0.0.1:18281 \
  PROVIDER_MANIFEST_URL=https://reference.example.test/manifest.json \
  MOVIRUNE_APP_BINARY="$PWD/target/release/movirune-desktop" \
  node tests/packaged-addons.mjs
```

Start `tauri-driver` with `--native-driver /usr/bin/WebKitWebDriver` and matching `XDG_DATA_HOME`; keep data directories fresh between deterministic runs. Clean any OS-keyring test secrets and tear down the disposable Compose project afterward.

## Manual checks

- With networking disabled, add a folder of authorized files. Verify duplicate, rename and missing-file behavior. Cancel a scan, reopen the app and confirm library state.
- Play a local file, switch audio and subtitle tracks, adjust delay, pause, seek, change volume, enter fullscreen, exit and stop. Reopen offline and verify resume and watched state. Check for stray mpv processes.
- Compare X11 embedding and the external window on Wayland. Record the active decoder from diagnostics during a known 1080p or 4K clip. Keep hardware support unverified when unavailable.
- For an isolated development [API](api.md), set MOVIRUNE_ACCOUNT_ORIGIN to its loopback HTTP origin before launching. Register, opt into remembering the session, restart and select Restore saved session. Verify PIN denial, switch profiles, import guest data only by confirmation, revoke a session, sign out and check shared-device cleanup.
- Resolve an authorized range-capable HTTPS file. Check resume, seek, pause and stop across restarts. Verify a rejected source leaves the app usable. Never report live sports from metadata alone.
- Attach redacted evidence with OS, display, GPU driver, WebKit, mpv, commit, package checksum and expected versus actual behavior. Use private vulnerability reporting for sensitive findings.

## Local live-alpha development environment

The desktop native account client reads runtime `MOVIRUNE_ACCOUNT_ORIGIN`; a Vite `.env` file alone does not configure it. Copy the non-secret template to the ignored local file and keep credentials out of it:

```sh
cp apps/desktop/.env.example apps/desktop/.env.local
# defaults to MOVIRUNE_ACCOUNT_ORIGIN=https://movirune-server.sidalikharef.cc
```

Convenience commands load `apps/desktop/.env.local`, explicitly export allow-listed desktop variables to the native process, and preserve the default Wayland session unless X11 is requested:

```sh
pnpm desktop:dev:alpha          # Tauri dev against live alpha backend
pnpm desktop:dev:alpha:x11      # Tauri dev with GDK_BACKEND=x11
pnpm desktop:run:alpha          # local release binary against live alpha backend
pnpm desktop:build:alpha        # builds fresh RPM and prints verified RPM=, SHA256= and INSTALL= with the real absolute path
pnpm desktop:dev:local          # isolated local API at http://127.0.0.1:18181
pnpm desktop:dev:guest          # guest-only mode (MOVIRUNE_DISABLE_ACCOUNT=1)
pnpm desktop:run:guest          # guest-only release executable
```

`MOVIRUNE_DESKTOP_ENV_FILE` can point to another trusted local file; only `MOVIRUNE_ACCOUNT_ORIGIN`, `MOVIRUNE_ALPHA_ACCOUNT_ORIGIN`, `VITE_MOVIRUNE_API` and `MOVIRUNE_DISABLE_ACCOUNT` are accepted. `--dry-run` prints the resolved command without launching. Runtime `MOVIRUNE_ACCOUNT_ORIGIN` overrides the alpha compile-time default. `MOVIRUNE_DISABLE_ACCOUNT=1` explicitly forces guest-only mode even in an alpha build. Credentials remain scoped by backend origin in Secret Service and local profile storage, so changing origins cannot send stored tokens to another service.

## NVIDIA Wayland graphics compatibility

On Linux when the session uses Wayland and an NVIDIA driver device is present, the desktop executable sets `WEBKIT_DISABLE_DMABUF_RENDERER=1` before Tauri/WebKitGTK initializes if the variable is unset. This avoids the known WebKitGTK GBM/DMA-BUF blank-window failure on NVIDIA Wayland without changing global desktop or driver configuration. An explicit `WEBKIT_DISABLE_DMABUF_RENDERER` value supplied by the user is preserved. Diagnostics reports the active `Graphics compatibility` value (`webkit-dmabuf-disabled`, `user-configured` or `default`). Use `GDK_BACKEND=x11` or `pnpm desktop:dev:alpha:x11` when XWayland embedding is desired.
