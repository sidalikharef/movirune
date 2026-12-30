#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""Owner-only, local signing of reviewed GitHub desktop release candidates.

No build, installer execution, tag, publication, secret upload or updater feed.
A failed verification leaves the source artifacts and existing output untouched.
"""
from __future__ import annotations

import argparse
import base64
import getpass
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import tomllib

REPO = "sidalikharef/movirune"
WORKFLOW = f"{REPO}/.github/workflows/release-candidates.yml"
ROOT = Path(__file__).resolve().parents[1]
OWNER_GPG_FINGERPRINT = "0F9EF6FD80DAF7CCF8ACBE3148002834C3A88E74"
OWNER_TAURI_KEY_ID = "4C0AC7282670AA08"
OWNER_GPG_PUBLIC_SHA256 = "c9366f9170a85c6817c25604a2ace23131a24e3d4d154db1eaab402f454431d1"
OWNER_TAURI_PUBLIC_SHA256 = "651a857ed2127da088a98da5205bb07ab29f1bd032b6ba18faf9e41d576c17ee"
PUBLIC_KEYS = ROOT / "docs" / "release" / "keys"
GPG_PUBLIC_FILE = PUBLIC_KEYS / "movirune-release-public.asc"
TAURI_PUBLIC_FILE = PUBLIC_KEYS / "movirune-updater-public.key"
SAFE_ENV = {
    name: value for name, value in os.environ.items()
    if not name.startswith(("TAURI_SIGNING_", "TAURI_PRIVATE_"))
}
TAURI = ["pnpm", "--filter", "@movirune/desktop", "exec", "tauri"]


def require(condition: bool, message: str) -> None:
    if not condition:
        raise SystemExit(message)


def run(args: list[str], *, capture: bool = False, env: dict | None = None) -> str:
    result = subprocess.run(
        args, cwd=ROOT, env=SAFE_ENV if env is None else env,
        check=True, text=True, stdout=subprocess.PIPE if capture else None,
    )
    return result.stdout or ""


def digest(path: Path) -> str:
    with path.open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


def regular(path: Path) -> bool:
    return path.is_file() and not path.is_symlink()


def check_manifest(directory: Path, allowed: set[str]) -> dict[str, str]:
    manifest = directory / "SHA256SUMS"
    require(regular(manifest), "Missing or unsafe artifact checksum manifest")
    items = {}
    for line in manifest.read_text(encoding="utf-8").splitlines():
        match = re.fullmatch(r"([0-9a-f]{64}) [ *]([A-Za-z0-9_.-]+)", line)
        require(match is not None, "Malformed checksum manifest")
        checksum, name = match.groups()
        require(name in allowed and name not in items, "Unexpected/duplicate artifact")
        path = directory / name
        require(regular(path), "Missing or unsafe artifact file")
        require(digest(path) == checksum, f"Checksum failed: {name}")
        items[name] = checksum
    require(set(items) == allowed, "Artifact manifest is incomplete")
    return items


def verify_gpg(home: Path, signature: Path, data: Path, fingerprint: str) -> None:
    status = run([
        "gpg", "--batch", "--no-tty", "--homedir", str(home),
        "--status-fd", "1", "--verify", str(signature), str(data),
    ], capture=True)
    valid = [line.split() for line in status.splitlines()
             if line.startswith("[GNUPG:] VALIDSIG ")]
    require(len(valid) == 1 and fingerprint in (valid[0][2], valid[0][-1]),
            "GPG signature does not match the selected owner fingerprint")


def sign_gpg(data: Path, signature: Path, fingerprint: str, home: Path) -> None:
    command = ["gpg", "--local-user", fingerprint, "--output", str(signature)]
    if signature.suffix == ".asc":
        command.append("--armor")
    run(command + ["--detach-sign", str(data)])
    verify_gpg(home, signature, data, fingerprint)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--run-id", required=True)
    parser.add_argument("--source-sha", required=True)
    parser.add_argument("--version", required=True)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--gpg-fingerprint", default=OWNER_GPG_FINGERPRINT,
                        help="Must equal the reviewed owner public fingerprint.")
    parser.add_argument("--tauri-key", required=True, type=Path)
    parser.add_argument("--tauri-public-key", default=TAURI_PUBLIC_FILE, type=Path,
                        help="Optional copy; must equal the checked-in public key.")
    parser.add_argument("--include-arch", action="store_true",
                        help="Include the verified run's Arch package (not attested).")
    args = parser.parse_args()
    sha, version = args.source_sha, args.version
    fingerprint = args.gpg_fingerprint.upper()
    require(re.fullmatch(r"[0-9]+", args.run_id) is not None, "Invalid run ID")
    require(re.fullmatch(r"[a-f0-9]{40}", sha) is not None, "Use the full commit SHA")
    require(re.fullmatch(r"(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)", version)
            is not None, "Use the numeric installer version, e.g. 0.1.2")
    require(fingerprint == OWNER_GPG_FINGERPRINT,
            "Fingerprint differs from the reviewed owner key; rotate it in a reviewed PR first")
    require(os.name == "posix", "Run locally on the trusted Fedora signing machine")
    key = args.tauri_key.expanduser().absolute()
    public_key = args.tauri_public_key.expanduser().absolute()
    require(regular(key) and key.stat().st_uid == os.getuid()
            and key.stat().st_mode & 0o077 == 0,
            "Updater private key must be an owner-only regular file (chmod 600)")
    key = key.resolve()
    require(not key.is_relative_to(ROOT), "Keep the private key outside the repository")
    require(regular(public_key) and public_key.resolve() != key,
            "Expected the distinct updater public key file")
    require(regular(TAURI_PUBLIC_FILE) and regular(GPG_PUBLIC_FILE),
            "Missing reviewed public verification keys")
    require(digest(GPG_PUBLIC_FILE) == OWNER_GPG_PUBLIC_SHA256
            and digest(TAURI_PUBLIC_FILE) == OWNER_TAURI_PUBLIC_SHA256,
            "Reviewed public key file hash mismatch; rotate keys through a reviewed PR")
    public_key_text = TAURI_PUBLIC_FILE.read_text(encoding="ascii").strip()
    require(public_key.read_text(encoding="ascii").strip() == public_key_text,
            "Updater public key differs from the reviewed owner key")
    decoded_key = base64.b64decode(public_key_text, validate=True)
    lines = decoded_key.splitlines()
    require(len(lines) == 2 and lines[0] ==
            f"untrusted comment: minisign public key: {OWNER_TAURI_KEY_ID}".encode("ascii"),
            "Invalid reviewed Tauri public key format")
    public_record = base64.b64decode(lines[1], validate=True)
    require(len(public_record) == 42 and public_record[:2] == b"Ed"
            and public_record[2:10][::-1].hex().upper() == OWNER_TAURI_KEY_ID,
            "Invalid reviewed minisign Ed25519 public key record")
    output = args.output.expanduser().absolute()
    require(not output.exists() and not output.is_symlink(),
            "Use a new output directory; never overwrite a published release")
    require(output.parent.is_dir(), "Create the output parent directory first")
    require(not output.resolve().is_relative_to(ROOT),
            "Store the signing output outside the repository")

    # No key material enters GitHub commands: verify the source and build first.
    metadata = json.loads(run([
        "gh", "run", "view", args.run_id, "--repo", REPO,
        "--json", "headSha,headBranch,event,conclusion,status,workflowName",
    ], capture=True))
    require(metadata == {
        "headSha": sha, "headBranch": "main", "event": "push",
        "conclusion": "success", "status": "completed", "workflowName": "Release candidates",
    }, "Not a successful exact-main Release candidates push run")
    cargo = json.loads(run([
        "gh", "api", f"repos/{REPO}/contents/Cargo.toml?ref={sha}",
    ], capture=True))
    manifest = tomllib.loads(base64.b64decode(cargo["content"]).decode())
    require(manifest["workspace"]["package"]["version"] == version,
            "Installer version does not match the reviewed source")
    names = {
        "windows": {f"Movirune_{version}_x64-setup.exe", f"Movirune_{version}_x64_en-US.msi"},
        "linux-rpm": {f"Movirune-{version}-1.x86_64.rpm"},
        "linux-deb": {f"Movirune_{version}_amd64.deb"},
        "linux-appimage": {f"Movirune_{version}_amd64.AppImage"},
        "arch": {f"movirune-{version}-1-x86_64.pkg.tar.zst",
                 f"movirune-debug-{version}-1-x86_64.pkg.tar.zst"},
    }
    with tempfile.TemporaryDirectory(prefix=".movirune-sign-", dir=output.parent) as work:
        stage = Path(work)
        raw, assets, verify_home = stage / "raw", stage / "assets", stage / "gpg"
        raw.mkdir(mode=0o700)
        assets.mkdir(mode=0o700)
        verify_home.mkdir(mode=0o700)
        run(["gh", "run", "download", args.run_id, "--repo", REPO,
             "--pattern", f"movirune-*-{sha}", "--dir", str(raw)])
        expected_dirs = {f"movirune-{kind}-{sha}" for kind in names}
        require({p.name for p in raw.iterdir()} == expected_dirs,
                "Missing or unexpected release artifact archives")
        selected = {}
        for kind, allowed in names.items():
            directory = raw / f"movirune-{kind}-{sha}"
            require(directory.is_dir() and not directory.is_symlink(), "Unsafe archive directory")
            entries = check_manifest(directory, allowed)
            for name, checksum in entries.items():
                if name.startswith("movirune-debug-") or (kind == "arch" and not args.include_arch):
                    continue
                artifact = directory / name
                if kind != "arch":
                    run(["gh", "attestation", "verify", str(artifact), "--repo", REPO,
                         "--signer-workflow", WORKFLOW, "--source-ref", "refs/heads/main",
                         "--source-digest", sha, "--deny-self-hosted-runners"])
                shutil.copyfile(artifact, assets / name)
                require(digest(assets / name) == checksum, "Copied artifact changed")
                selected[name] = {"sha256": checksum, "provenance": "attested" if kind != "arch"
                                  else "verified run + checksum; not attested"}

        # Only after every input is checked, unlock the locally held keys.
        require(run(TAURI + ["--version"], capture=True).strip() == "tauri-cli 2.13.1",
                "Use the reviewed locked Tauri CLI 2.13.1; no implicit tool upgrade")
        gpg_public = GPG_PUBLIC_FILE.read_text(encoding="ascii")
        require(gpg_public.startswith("-----BEGIN PGP PUBLIC KEY BLOCK-----"),
                "Reviewed owner GPG public key not found")
        # Verification trusts only the public key pinned in the repository,
        # not whatever key happens to be returned by the local signing keyring.
        (assets / "movirune-release-public.asc").write_text(gpg_public, encoding="ascii")
        run(["gpg", "--batch", "--homedir", str(verify_home),
             "--import", str(assets / "movirune-release-public.asc")])
        listing = run(["gpg", "--batch", "--homedir", str(verify_home),
                       "--with-colons", "--fingerprint", "--list-keys"], capture=True)
        records = [line.split(":") for line in listing.splitlines()]
        fingerprints = [row[9] for row in records if row[0] == "fpr"]
        require(sum(row[0] == "pub" for row in records) == 1 and fingerprints
                and fingerprints[0] == OWNER_GPG_FINGERPRINT,
                "Reviewed OpenPGP verification key fingerprint mismatch")
        (assets / "movirune-updater-public.key").write_text(public_key_text, encoding="ascii")
        minisign_public = stage / "minisign.pub"
        minisign_public.write_bytes(decoded_key)

        require(os.isatty(0), "Run interactively on the owner machine; do not pipe passphrases")
        password = getpass.getpass("Local Tauri updater key passphrase (hidden): ")
        require(bool(password), "An encrypted updater private key is required")
        signer_env = dict(SAFE_ENV, TAURI_SIGNING_PRIVATE_KEY_PASSWORD=password)
        del password
        try:
            for name, record in sorted(selected.items()):
                path = assets / name
                if path.suffix.lower() in (".exe", ".msi", ".appimage"):
                    run(TAURI + ["signer", "sign", "--private-key-path", str(key),
                                 "--app-version", version, str(path)],
                        env=signer_env, capture=True)
                    tauri_signature = path.with_name(path.name + ".sig")
                    require(regular(tauri_signature), "Missing Tauri signature")
                    decoded = base64.b64decode(
                        tauri_signature.read_text(encoding="ascii").strip(), validate=True)
                    signature = stage / "verification.minisig"
                    signature.write_bytes(decoded)
                    run(["minisign", "-Vm", str(path), "-p", str(minisign_public),
                         "-x", str(signature), "-q"])
                    trusted = decoded.decode("utf-8").splitlines()
                    require(len(trusted) == 4 and trusted[2].startswith("trusted comment: timestamp:")
                            and trusted[2].endswith(f"\tfile:{name}\tversion:{version}"),
                            "Tauri signature does not bind the expected filename and version")
                if name.endswith((".rpm", ".deb", ".AppImage", ".pkg.tar.zst")):
                    extension = ".sig" if name.endswith(".pkg.tar.zst") else ".asc"
                    sign_gpg(path, path.with_name(name + extension), fingerprint, verify_home)
                require(digest(path) == record["sha256"], "Installer bytes changed while signing")
        finally:
            signer_env.pop("TAURI_SIGNING_PRIVATE_KEY_PASSWORD", None)

        source = {
            "repository": REPO, "source_sha": sha, "workflow_run": args.run_id,
            "installer_version": version, "gpg_fingerprint": fingerprint,
            "tauri_key_id": OWNER_TAURI_KEY_ID,
            "packages": selected,
            "scope": "Detached signatures only. No Authenticode, embedded RPM signature, "
                     "repository metadata signature, updater feed, or publication.",
        }
        (assets / "SIGNING-SOURCE.json").write_text(json.dumps(source, indent=2) + "\n")
        files = sorted(assets.iterdir())
        checksums = assets / "SHA256SUMS"
        checksums.write_text("".join(f"{digest(path)}  {path.name}\n" for path in files))
        sign_gpg(checksums, assets / "SHA256SUMS.asc", fingerprint, verify_home)
        for checksum in checksums.read_text().splitlines():
            value, name = checksum.split("  ")
            require(digest(assets / name) == value, "Final manifest mismatch")

        # Reserve a new destination; never replace a prior staging/public release.
        output.mkdir(mode=0o700)
        assets.rename(output / "signed")
        print(f"Verified detached signatures prepared: {output / 'signed'}")
        print("No release or tag created. Owner reviews and publishes separately.")


if __name__ == "__main__":
    main()
