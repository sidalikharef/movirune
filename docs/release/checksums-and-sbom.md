# Release checksums and SBOM

## SHA-256 checksums

Generate checksums for release artifacts:

```bash
./scripts/release-checksums.sh dist/release/*
```

This creates `SHA256SUMS` in the artifact directory.

## GPG signature (owner-controlled)

After owner approval and key setup:

```bash
gpg --armor --detach-sign --output SHA256SUMS.asc SHA256SUMS
gpg --verify SHA256SUMS.asc SHA256SUMS
```

Never commit private keys. Publish the public key fingerprint in release notes.

## SBOM

Preferred:

```bash
./scripts/sbom.sh dist/release
```

The script writes `sbom.spdx.json` when `syft` is available, otherwise records the fallback/manual steps.

## GitHub attestations

Release workflows should use GitHub artifact attestations for build provenance:

- workflow permission: `attestations: write`, `id-token: write`, `contents: read`
- action: `actions/attest-build-provenance`

Attestations require GitHub-hosted CI execution and are not a replacement for code signing.
