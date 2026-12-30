# Windows development

Install the MSVC Rust toolchain with rustfmt and Clippy, Visual Studio C++ Build Tools with Windows SDK, WebView2 Runtime, Git, Node 22.24+ and pnpm 10.33.0.
In PowerShell run `pnpm install --frozen-lockfile`, `pnpm build`, then `cargo run -p movirune-desktop --features custom-protocol`.
Check Home, tab order and diagnostic OS/architecture against the machine.
See [unsigned NSIS validation](desktop-alpha.md#windows). Signing, installation, interactive verification and native playback remain pending.

## Add-on manifest and source discovery

Windows and Linux use the same native public-HTTPS add-on manifest/resource command. The transport retains DNS pinning, public IPv4-only enforcement, certificate validation, no redirects or proxies, bounded requests and JSON response limits. Source discovery is not a claim that every source is playable: the current Windows build does not provide the Linux native playback/P2P player or Live TV transport.

The Windows add-on secret store uses per-user, non-roaming Credential Manager entries in a separate scoped namespace. Ordinary non-secret configuration remains in the app-local configuration file; Windows Credential Manager limits secret blobs to 2,560 UTF-8 bytes. Unsupported or unavailable credential storage never falls back to plaintext. The real native command regression is exercised by the Windows CI job:

```powershell
cargo test --locked -p movirune-desktop native_addon_entry_tests::registered_addon_entry_has_real_https_boundary -- --exact
cargo test --locked -p movirune-desktop addons::config_tests::native_config_replaces_existing_file_without_leaking_secret -- --exact
```

On an interactive Windows test account, test a temporary synthetic credential round trip (the test removes its own credential):

```powershell
cargo test --locked -p movirune-desktop windows_addon_credential_roundtrip -- --ignored
```

For manual acceptance, launch the newly built desktop application, review an authorized public HTTPS test manifest and verify its declared source metadata resolves. Do not use copyrighted media or an untrusted provider as the regression fixture. This verifies discovery and credential/config storage separately from decoding or playback.
