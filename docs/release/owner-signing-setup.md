# Owner signing setup (no private keys in repo)

This is an operator runbook for the owner only. Do not commit keys, certificates, tokens, or exported secrets.

## 1. Linux GPG (checksum manifest signing)

Run on a trusted owner machine:

```bash
gpg --quick-generate-key "Movirune Release <sidalikharef@gmail.com>" ed25519 sign 2y
gpg --list-secret-keys --keyid-format LONG
gpg --armor --export <KEYID> > movirune-release-public.asc
gpg --fingerprint <KEYID>
```

Publish:
- public key file/fingerprint in release notes and docs.
- keep private key offline/encrypted backup.

Sign release checksums:

```bash
cd dist/release
sha256sum *.AppImage *.deb *.rpm *.exe *.msi *.pkg.tar.* > SHA256SUMS
gpg --armor --detach-sign --local-user <KEYID> --output SHA256SUMS.asc SHA256SUMS
gpg --verify SHA256SUMS.asc SHA256SUMS
```

CI option (owner-approved): store armored private key in `GPG_PRIVATE_KEY`, passphrase in `GPG_PASSPHRASE`, fingerprint in `GPG_KEY_FINGERPRINT` as GitHub Actions secrets; import only in protected release workflow.

## 2. Tauri updater signing (only if updater enabled)

Generate on trusted owner machine:

```bash
pnpm --filter @movirune/desktop exec tauri signer generate -w ~/.config/movirune/tauri-updater.key
```

- Commit only the public key value (when updater is configured).
- Store private key as secret (e.g. `TAURI_SIGNING_PRIVATE_KEY`) and password as `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.
- Never print key material in logs.

## 3. SignPath Foundation (Windows Authenticode)

Prerequisites:
- approved SignPath Foundation project.
- approved GitHub workflow identity.

Owner creates secrets/vars in GitHub:
- `SIGNPATH_API_TOKEN` (secret)
- `SIGNPATH_ORGANIZATION_ID` (variable/secret per SignPath setup)
- `SIGNPATH_PROJECT_SLUG`
- `SIGNPATH_SIGNING_POLICY_SLUG`

Planned flow:
1. Build unsigned Windows artifacts in GitHub Actions.
2. Attest + checksum.
3. Submit to SignPath for Authenticode signing/timestamping.
4. Publish signed artifacts only after verification.

## 4. Verification commands

```bash
sha256sum -c SHA256SUMS
gpg --verify SHA256SUMS.asc SHA256SUMS
# Windows (PowerShell): Get-AuthenticodeSignature .\Movirune*.exe
# GitHub attestation: gh attestation verify <artifact> --repo sidalikharef/movirune
```
