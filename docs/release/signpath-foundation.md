# SignPath Foundation application preparation

This document collects the material needed for a SignPath Foundation application. It does not submit an application and does not create production keys.

## Project

- Name: Movirune
- Repository: https://github.com/sidalikharef/movirune
- License: GPL-3.0-or-later (see `LICENSE`)
- Maintainer/owner: Sid-Ali Kharef (`sidalikharef`)

## Prerequisites checklist

- [x] Public open-source repository.
- [x] OSI-compatible license (`GPL-3.0-or-later`).
- [x] Build instructions in README/docs.
- [x] Release/checksum process documented.
- [x] Privacy policy (`PRIVACY.md`).
- [x] Code signing policy (`docs/release/code-signing-policy.md`).
- [ ] Stable release workflow enabled for signed Windows artifacts.
- [ ] SignPath Foundation project/application approved by owner.
- [ ] GitHub App/org/repo permissions granted by owner.
- [ ] SignPath project slug, organization ID, and artifact configuration recorded in CI secrets/vars.

## Build provenance

- Source is built from reviewed GitHub commits/PRs.
- Windows release candidates are built by GitHub Actions workflow (`.github/workflows/windows-alpha.yml` for unsigned alpha validation; release workflow to be added/approved for stable signing).
- Artifact names include version/revision.
- SHA-256 checksums and SBOMs are generated for release candidates.

## Signing request flow (planned)

1. Owner approves release candidate.
2. CI builds unsigned Windows artifacts from a reviewed tag/commit.
3. CI generates checksums/SBOM/attestation.
4. Approved workflow submits artifact to SignPath for Authenticode signing.
5. Signed artifact + checksum manifest are published only after owner approval.

## Required secrets/variables (owner-provided, never committed)

- `SIGNPATH_ORGANIZATION_ID`
- `SIGNPATH_PROJECT_SLUG`
- `SIGNPATH_SIGNING_POLICY_SLUG`
- `SIGNPATH_API_TOKEN` (or GitHub App integration as required by SignPath)

## Evidence to attach

- Repository URL and license.
- Privacy policy and code-signing policy.
- CI workflow links.
- Example unsigned release candidate artifact and checksum manifest.
