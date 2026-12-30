# Movirune code signing policy

This policy covers release artifacts published by the Movirune project.

## Scope

- Windows installer/executable packages (`.exe`, `.msi`) published for stable releases.
- Linux release artifacts (`.rpm`, `.deb`, Arch packages, `.AppImage`) and checksum manifests.
- Release metadata (SHA-256 checksums, SBOMs, provenance attestations).

Alpha/development builds may be unsigned and must be labeled as unsigned validation artifacts.

## Certificate/key ownership

- Production signing credentials are owned/controlled only by project owner Sid-Ali Kharef.
- Private keys and certificate material are never committed to the repository, CI logs, issues, or chat.
- Production private keys are generated only on trusted owner-controlled systems after explicit owner approval.
- CI may use ephemeral signing only when keys/certificates are provisioned through approved secret stores.

## Windows signing

- Stable Windows artifacts are intended to be signed through SignPath Foundation (or an owner-approved equivalent) using Authenticode.
- SignPath signing is performed only from reviewed source in the official Movirune repository and approved CI workflows.
- Timestamping must be used for signed Windows releases so signatures remain verifiable after certificate expiry.
- Unsigned Windows builds must be marked "unsigned validation build" and must not be presented as a trusted stable release.

## Linux signing

- Stable Linux checksum manifests are signed with a project GPG key controlled by the owner.
- The public key fingerprint will be published in release notes and repository documentation before stable signed releases.
- Package repository metadata signing (RPM/DEB/Arch repo) is performed only by owner-controlled release infrastructure.

## Tauri updater signing

- If the Tauri updater is enabled, updater artifacts must be signed with a dedicated Tauri updater keypair.
- The updater public key may be committed; the private key must never be committed.
- Updater signing keys are separate from OS/package signing credentials.

## Provenance and integrity

- GitHub Actions release workflows should generate SHA-256 checksums and SBOMs.
- GitHub artifact attestations/provenance are generated for CI-built release candidates when workflow permissions allow.
- Release notes must include artifact names, versions, source commit/tag, checksums, and signing/attestation status.

## Verification

Users should verify:

1. Download source (official GitHub release/tag only).
2. SHA-256 checksum against the published checksum manifest.
3. GPG signature for the checksum manifest when provided.
4. Windows Authenticode/SignPath signature for Windows installers.
5. GitHub artifact attestation when provided.

## Revocation / incident response

- Suspected key compromise: stop signing, revoke/rotate credentials, notify users in release/security notes, and reissue artifacts.
- Malicious or tampered artifact: yank release assets, publish incident details, and provide clean replacement artifacts.

## Local release signing

The owner-only [signing runbook](owner-signing-setup.md) and `scripts/sign-release-local.py` prepare detached GPG and version-bound Tauri signatures from an exact verified release-candidate workflow without changing the installer bytes. They do not publish a release, activate the updater, provide Windows Authenticode, or embed native RPM signatures. The owner public verification keys are pinned under [release keys](keys/). Keep the owner-generated private keys off repository and ordinary CI.
