# Owner signing setup (local-first, free)

Only Sid-Ali may generate keys, choose release candidates, authorize signing and
publish a release. Never share private keys, recovery certificates, passwords,
tokens or secret values in chat, commits, issue bodies, CI logs or release
assets. The previously published unsigned 0.1.1 remains unchanged.

## Owner public verification keys

Sid generated and supplied these **public-only** keys from his Fedora machine.
Their reviewed identifiers are pinned in the local signing verifier:

- [Movirune OpenPGP public key](keys/movirune-release-public.asc): RSA4096,
  UID `Movirune Release <sidalikharef@gmail.com>`, full fingerprint
  `0F9E F6FD 80DA F7CC F8AC BE31 4800 2834 C3A8 8E74`.
  File SHA-256: `c9366f9170a85c6817c25604a2ace23131a24e3d4d154db1eaab402f454431d1`.
- [Movirune Tauri updater public key](keys/movirune-updater-public.key):
  minisign Ed25519 public-key ID `4C0AC7282670AA08`.
  File SHA-256: `651a857ed2127da088a98da5205bb07ab29f1bd032b6ba18faf9e41d576c17ee`.

The OpenPGP fingerprint and UID were inspected using an isolated temporary
GnuPG home; the file contains only public-key, UID and signature packets.
The Tauri public record was decoded and its Ed25519 key ID checked. Neither
private key nor passphrase was accessed. These keys establish verification
configuration, not a signed or published installer. Keep the separately held
private keys secure. Authenticity ultimately depends on independently
confirming the owner fingerprints, not trusting a downloaded key by itself.
Any future key rotation must be reviewed before modifying these pins.

## What is and is not signed

| Mechanism | What it proves | Limits |
| --- | --- | --- |
| GPG-signed SHA256SUMS | Integrity and identity of all staged artifacts, signatures and source record | Users must obtain and verify the known owner fingerprint independently |
| Detached Linux GPG signature | Same bytes signed by the owner; `.pkg.tar.zst.sig` is an Arch package signature | RPM/DEB/AppImage detached signatures are not embedded OS/package-manager trust |
| Tauri updater signature (`.sig`) | Version-bound signature of the exact Windows EXE/MSI or Linux AppImage | Not Windows Authenticode or Linux RPM/DEB signing; no updater is enabled yet |
| GitHub provenance | Attested build origin of the unchanged candidate | Not operating-system signing or a substitute for owner verification |
| SignPath Foundation | Trusted Windows Authenticode, once the real project is approved | Not provisioned here; do not use a self-signed cert to claim Windows trust |

This procedure creates a signing staging directory, **not** a release, updater
feed, tag, or installer action. Never replace the existing public assets.

## 1. Owner Fedora keys (already generated)

The current keys already exist. Do **not** generate or overwrite them again.
Confirm the owner fingerprint and private key permissions locally and retain
an encrypted offline backup. The following generation commands are retained
only as a future recovery/rotation runbook; key rotation requires separate
review first. Run interactively on the trusted Fedora machine with strong
passwords, never as arguments or through shared terminal logs.

```sh
# Tools only, not an application build. Use the official Fedora repos.
sudo dnf install gnupg2 minisign
umask 077
install -d -m 700 "$HOME/.config/movirune/signing"

# Broadly compatible OpenPGP signing key. GnuPG will prompt for the passphrase.
gpg --quick-generate-key "Movirune Release <sidalikharef@gmail.com>" rsa4096 sign 2y
gpg --list-secret-keys --with-subkey-fingerprint --keyid-format long
# Copy the full PUBLIC primary fingerprint from that output (not a secret).
read -r -p "Full Movirune GPG fingerprint: " FPR
gpg --fingerprint "$FPR"
gpg --armor --export "$FPR" > "$HOME/.config/movirune/signing/movirune-release-public.asc"

# From the reviewed Movirune checkout, use the locked Tauri CLI already installed.
# The pinned CLI refuses to overwrite existing keys; never use --force.
pnpm --filter @movirune/desktop exec tauri --version
env -u CI pnpm --filter @movirune/desktop exec tauri signer generate \
  --write-keys "$HOME/.config/movirune/signing/tauri-updater.key"
chmod 600 "$HOME/.config/movirune/signing/tauri-updater.key"
```

The owner can share the full public GPG fingerprint, the GPG **public** .asc
and Tauri **public** `tauri-updater.key.pub` file for a reviewed public-key
configuration change. Retain private files exclusively on the owner machine;
make encrypted offline backups of both private keys and the GPG revocation
certificate. Before sharing a file, confirm its actual contents are public.
The GnuPG owner identity and public key may be published; no secret key is
required for a consumer to verify a release.

## 2. Stage signatures for a future reviewed desktop release

The new `scripts/sign-release-local.py` signs only the exact version from a
successful `Release candidates` push workflow on `main`. It checks the full
commit and Cargo workspace version, verifies the expected artifact archive
layout and SHA256SUMS, and requires GitHub attestation for Windows, RPM, DEB
and AppImage, bound to the reviewed commit, repository, workflow and main ref.
The existing Arch job does not attest, so that runtime package requires an
explicit `--include-arch` choice and its distinct trust status is recorded.
The debug-symbol package is verified but not signed for normal downloads.
It uses the locked Tauri CLI 2.13.1 (no implicit installations or upgrades) and
checks each version-bound sidecar cryptographically with the pinned owner public
key. The optional fingerprint and Tauri public-file arguments must exactly match
the committed owner keys, or it fails before signing. GPG verification imports
only the reviewed public key into the isolated verification keyring.

After the owner personally chooses a new exact-main candidate, from a clean
reviewed checkout with the locked dependencies already installed:

```sh
# Use the *new* reviewed release candidate, not an already published release.
read -r -p "Successful Release candidates run ID: " RUN_ID
read -r -p "Reviewed full main commit SHA: " RELEASE_SHA
read -r -p "Numeric installer version: " VERSION
FPR=0F9EF6FD80DAF7CCF8ACBE3148002834C3A88E74
python3 scripts/sign-release-local.py \
  --run-id "$RUN_ID" --source-sha "$RELEASE_SHA" --version "$VERSION" \
  --output "$HOME/Downloads/movirune-signing-$VERSION" \
  --gpg-fingerprint "$FPR" \
  --tauri-key "$HOME/.config/movirune/signing/tauri-updater.key" \
  --tauri-public-key docs/release/keys/movirune-updater-public.key \
  --include-arch
```

The owner is prompted for the encrypted Tauri key password privately; GnuPG
uses its normal local pinentry. The script checks the Tauri signatures against
the provided public key and the GPG signatures using an isolated verification
keyring. It makes no installer execution, no source or dependency modification,
no secret upload and no release/tag. It fails rather than sign missing,
mismatched, unsigned-provenance or unexpected artifacts. The resulting
`signed/` folder contains only unchanged reviewed installer bytes, their
detached signatures, public keys, source record and a signed aggregate checksum
manifest. Review every file and verify the fingerprint before independently
deciding whether to publish. Never upload the private signing directory.

Signed source provenance: Windows/RPM/DEB/AppImage retain their original
GitHub attestations because the installer bytes are not rewritten.
`SIGNING-SOURCE.json` identifies the original hashes, exact workflow run and
whether each package has a GitHub attestation. The script never claims an
Authenticode certificate, embedded RPM signature or public OS trust.

### Linux installation and package-manager trust

The detached signatures cover Linux packages and checksums with no cost.
Verify in a temporary GPG home using the public key obtained from the official
repository or website, after independently checking its known fingerprint:

```sh
VERIFY_HOME="$(mktemp -d)"
chmod 700 "$VERIFY_HOME"
gpg --homedir "$VERIFY_HOME" --import movirune-release-public.asc
gpg --homedir "$VERIFY_HOME" --fingerprint
gpg --homedir "$VERIFY_HOME" --verify SHA256SUMS.asc SHA256SUMS
sha256sum --strict -c SHA256SUMS
# Optionally verify one downloaded Linux package's detached signature:
gpg --homedir "$VERIFY_HOME" --verify Movirune-0.1.2-1.x86_64.rpm.asc Movirune-0.1.2-1.x86_64.rpm
```

Use the actual published filenames. Only the checksum manifest and detached
signatures are authenticated by the GPG owner key; these commands do not add
that key to the system package-manager trust store.

- **Fedora RPM:** the default script provides an external `.rpm.asc`.
  True embedded RPM signing is a separate owner operation on a fresh,
  unpublished copy with `rpmsign --addsign` and the owner signing key configured.
  On Fedora, install `rpm-sign` from the official repository if needed, use
  `rpmsign --define "_gpg_name $FPR" --addsign candidate.rpm`, then verify with
  `rpmkeys --checksig --verbose` using a deliberately configured owner trust key.
  Embedded signing changes the RPM bytes: preserve original CI hash/provenance,
  record the signing transformation and regenerate new checksums/signatures
  after it. Do not run this on the previous publication or mix that changed
  package into the unchanged-artifact helper above.
- **DEB:** a detached OpenPGP signature + signed checksums verify a standalone
  download. For a repository, apt authenticates signed `InRelease` /
  `Release.gpg` metadata with a scoped keyring; no apt repository is set up here.
- **Arch:** the binary `.pkg.tar.zst.sig` is a native detached package signature.
  Pacman must separately trust the owner's independently verified key. This
  script never imports a key into the system trust database.
- **AppImage:** verify the GPG `.AppImage.asc` for manual download and the
  separate version-bound Tauri `.AppImage.sig` for a future updater. Neither
  is a guarantee that all desktop environments will accept an OS signature.

## 3. Tauri public key and future updater policy

Tauri's private key is distinct from the GPG key and SignPath. Only the
`.pub` value is suitable for the future reviewed configuration:

```json
{
  "plugins": {
    "updater": {
      "pubkey": "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDRDMEFDNzI4MjY3MEFBMDgKUldRSXFuQW1LTWNLVEdwcURkd1lBZ2Q5Qll5aG1yU04xUmZzMjBXYXNOWlBSMG4xZlJLT2lFQVoK",
      "requireSignedVersion": true
    }
  }
}
```

This is an illustrative configuration snippet, **not active configuration**.
The value above is the reviewed real public key, but it is deliberately not
inserted into active application configuration. No updater plugin,
endpoint, `latest.json`, autoinstall permission or download/install control
is enabled by this PR. Owner must separately approve the real public key,
review HTTPS-only release metadata, signed version and monotonic upgrades,
package type and platform matching, and verify real-device install behavior.
RPM/DEB/Arch must stay under package-manager/manual owner control; they are
not Tauri v2 updater package types. The closed experimental updater PR #128
remains separate, unmerged, and must not be enabled without verification.

When separately approved later, Tauri v2 bundling can create signatures with
`bundle.createUpdaterArtifacts: true` and the actual reviewed public key.
Use the same version-bound detached signature verification first. Existing
release downloads remain unchanged until the owner deliberately publishes a
new verified release.

### Optional future GitHub Actions secret setup

The local-first method intentionally needs no signing secrets in GitHub.
Do **not** create repository-wide signing secrets for the ordinary PR,
push, or candidate workflows. Only after the owner reviews a separate
manual, protected release-signing workflow and creates a dedicated
`release-signing` environment restricted to the reviewed main branch,
the owner may transfer encrypted signing keys from Fedora directly through
`gh secret set --env release-signing` on stdin. Never paste or echo a secret.

```sh
# Optional, only after the dedicated signing workflow/environment is approved.
set +x
gh secret set TAURI_SIGNING_PRIVATE_KEY --repo sidalikharef/movirune \
  --env release-signing < "$HOME/.config/movirune/signing/tauri-updater.key"
read -rs -p 'Tauri key password: ' TAURI_PASSWORD; printf '\n'
printf '%s' "$TAURI_PASSWORD" | gh secret set TAURI_SIGNING_PRIVATE_KEY_PASSWORD \
  --repo sidalikharef/movirune --env release-signing
unset TAURI_PASSWORD
```

For GPG, prefer keeping the key offline. If a future reviewed cloud workflow
is really needed, provision an encrypted dedicated release signing subkey
rather than the primary key, scoped to the dedicated environment, plus a
separate passphrase secret; import it into an ephemeral GnuPG homedir and
delete that homedir after signing. Keep the primary offline. The public
fingerprint is not a secret. The present PR defines no secret-reading CI
job and does not instruct owner to upload a private key today.

If that future manual workflow is approved, provision only the dedicated encrypted
subkey, never an export of the whole primary private key:

```sh
# Future owner-only setup, not needed for the current local tool.
set +x
set -o pipefail
gpg --quick-add-key "$FPR" rsa4096 sign 1y
gpg --list-secret-keys --with-subkey-fingerprint "$FPR"
read -r -p 'Dedicated signing SUBKEY full public fingerprint: ' SUB_FPR
gpg --armor --export-secret-subkeys "$SUB_FPR!" | gh secret set GPG_PRIVATE_KEY \
  --repo sidalikharef/movirune --env release-signing
read -rs -p 'Encrypted signing subkey password: ' GPG_PASSWORD; printf '\n'
printf '%s' "$GPG_PASSWORD" | gh secret set GPG_PASSPHRASE \
  --repo sidalikharef/movirune --env release-signing
unset GPG_PASSWORD
```

Confirm the selected exported key is the dedicated subkey before upload. This
must never become a secret accessible to an ordinary PR or candidate job.

## 4. Windows Authenticode through SignPath Foundation

The free open-source project program requires actual SignPath acceptance and
workflow/artifact configuration. Do not create placeholder values, self-signed
certificate, paid certificate, or fake signing success. Once SignPath confirms
the real project and owner approves its GitHub integration, record the actual
organization/project/policy/artifact configuration and use approved secret or
GitHub App integration in a separately reviewed manual workflow. Verify the
signed output and timestamp through PowerShell `Get-AuthenticodeSignature`
on a disposable Windows runner. Authenticode changes bytes; preserve unsigned
input provenance and sign/checksum the final transformed installer, not the
original bytes. Our local helper only signs unchanged attested CI outputs, so
a future Authenticode transformation must have its own reviewed handoff.

Tauri signatures and GPG signatures are **not** Authenticode: Windows
SmartScreen warnings may remain until SignPath and reputation are established.
No Windows OS signature is claimed here.

## Official references

- [Tauri updater and signing](https://v2.tauri.app/plugin/updater/)
- [Tauri CLI signer](https://v2.tauri.app/reference/cli/#signer-sign)
- [GitHub attestation verification](https://cli.github.com/manual/gh_attestation_verify)
- [GitHub environment secret CLI](https://cli.github.com/manual/gh_secret_set)
- [SignPath Foundation](https://signpath.org/)
