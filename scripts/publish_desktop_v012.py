#!/usr/bin/env python3
"""One-shot unsigned desktop validation release for v0.1.2-rc.1."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import time
import tomllib

REPOSITORY = "sidalikharef/movirune"
VERSION = "0.1.2"
TAG = "v0.1.2-rc.1"
TITLE = "release(desktop): v0.1.2"
RELEASE_TITLE = "Movirune v0.1.2-rc.1 (desktop validation prerelease)"
CHECKSUMS = "SHA256SUMS"
ASSETS = {
    "windows": (
        "Movirune_0.1.2_x64-setup.exe",
        "Movirune_0.1.2_x64_en-US.msi",
    ),
    "deb": ("Movirune_0.1.2_amd64.deb",),
    "rpm": ("Movirune-0.1.2-1.x86_64.rpm",),
    "appimage": ("Movirune_0.1.2_amd64.AppImage",),
    "arch": ("movirune-0.1.2-1-x86_64.pkg.tar.zst",),
}
LINUX_SIDECARS = {"SBOM.README.txt", "sbom.spdx.json"}
HASH_LINE = re.compile(r"([0-9a-f]{64}) [ *]([A-Za-z0-9_.-]+)")
COMMIT = re.compile(r"[0-9a-f]{40}")


def verify_gate(event, env, version):
    """Fail closed before any release API operation."""
    commit = event.get("head_commit") or {}
    first_line = (commit.get("message") or "").splitlines()[:1]
    sha = env.get("GITHUB_SHA", "")
    if (
        env.get("GITHUB_EVENT_NAME") != "push"
        or env.get("GITHUB_REF") != "refs/heads/main"
        or event.get("ref") != "refs/heads/main"
        or env.get("GITHUB_REPOSITORY") != REPOSITORY
        or (event.get("repository") or {}).get("full_name") != REPOSITORY
        or version != VERSION
        or not COMMIT.fullmatch(sha)
        or commit.get("id") != sha
        or event.get("after") != sha
        or first_line != [TITLE]
    ):
        raise ValueError("One-shot desktop release gate did not match")


def verify_environment():
    event = json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_text(encoding="utf-8"))
    version = tomllib.loads(Path("Cargo.toml").read_text(encoding="utf-8"))["workspace"]["package"]["version"]
    verify_gate(event, os.environ, version)
    sha = os.environ["GITHUB_SHA"]
    checkout = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
    if checkout != sha:
        raise ValueError("Checked-out release source differs from the built commit")
    return sha


def digest(path):
    with path.open("rb") as handle:
        return hashlib.file_digest(handle, "sha256").hexdigest()


def verify_directory(directory, expected, sidecars):
    if directory.is_symlink() or not directory.is_dir():
        raise ValueError(f"Missing artifact directory: {directory}")
    entries = list(directory.iterdir())
    if any(x.is_symlink() or not x.is_file() for x in entries):
        raise ValueError(f"Unexpected non-regular artifact in {directory}")
    actual = {x.name for x in entries}
    required = set(expected) | {CHECKSUMS}
    if required - actual or actual - required - sidecars:
        raise ValueError(f"Unexpected artifact set in {directory}: {sorted(actual)}")
    manifest = directory / CHECKSUMS
    if manifest.stat().st_size > 64 * 1024:
        raise ValueError("Oversized artifact checksum manifest")
    checksums = {}
    for line in manifest.read_text(encoding="ascii").splitlines():
        match = HASH_LINE.fullmatch(line)
        if not match or match[2] in checksums:
            raise ValueError(f"Malformed or duplicate checksum in {directory}")
        checksums[match[2]] = match[1]
    if set(checksums) != set(expected):
        raise ValueError(f"Checksum manifest does not match expected installers in {directory}")
    for name in expected:
        file = directory / name
        if not file.stat().st_size or digest(file) != checksums[name]:
            raise ValueError(f"Artifact checksum mismatch: {name}")
    return checksums


def prepare_assets(input_root, output_root):
    if input_root.is_symlink() or not input_root.is_dir():
        raise ValueError("Missing artifact input root")
    if {entry.name for entry in input_root.iterdir()} != set(ASSETS):
        raise ValueError("Unexpected or missing input artifact groups")
    verified = {}
    for kind, expected in ASSETS.items():
        sidecars = LINUX_SIDECARS if kind in {"deb", "rpm", "appimage"} else set()
        group = verify_directory(input_root / kind, expected, sidecars)
        for name, value in group.items():
            if name in verified:
                raise ValueError(f"Duplicate installer filename: {name}")
            verified[name] = (input_root / kind / name, value)
    output_root.mkdir(parents=True, exist_ok=False)
    for name, (source, checksum) in verified.items():
        output = output_root / name
        shutil.copyfile(source, output)
        if digest(output) != checksum:
            raise ValueError(f"Copy integrity check failed: {name}")
    manifest = output_root / CHECKSUMS
    manifest.write_text(
        "".join(f"{verified[name][1]}  {name}\n" for name in sorted(verified)),
        encoding="ascii",
    )
    return {
        path.name: (path.stat().st_size, digest(path))
        for path in sorted(output_root.iterdir())
    }


def gh_json(endpoint, *options):
    output = subprocess.check_output(
        ["gh", "api", "--method", "GET", endpoint, *options], text=True
    )
    return json.loads(output)


def matching_releases():
    # gh api --paginate emits one JSON array per page on older as well as
    # newer CLI versions. Decode the complete stream without dropping pages.
    raw = subprocess.check_output(
        ["gh", "api", "--method", "GET",
         f"repos/{REPOSITORY}/releases?per_page=100", "--paginate"],
        text=True,
    )
    decoder = json.JSONDecoder()
    matches = []
    parsed = False
    while raw.strip():
        raw = raw.lstrip()
        page, end = decoder.raw_decode(raw)
        if not isinstance(page, list) or any(not isinstance(item, dict) for item in page):
            raise ValueError("Unexpected releases response")
        parsed = True
        matches.extend(item for item in page if item.get("tag_name") == TAG)
        raw = raw[end:]
    if not parsed:
        raise ValueError("Missing releases response")
    return matches


def tag_status():
    result = subprocess.run(
        ["gh", "api", "--include", "--method", "GET",
         f"repos/{REPOSITORY}/git/ref/tags/{TAG}"],
        capture_output=True, text=True, check=False,
    )
    match = re.search(r"^HTTP/[0-9.]+\s+(\d{3})", result.stdout, re.MULTILINE)
    if match and match[1] == "404" and result.returncode != 0:
        return None
    if match and match[1] == "200" and result.returncode == 0:
        # Obtain the tag object through a JSON-only API call.
        return gh_json(f"repos/{REPOSITORY}/git/ref/tags/{TAG}")["object"]
    raise ValueError("Could not verify release tag absence")


def verify_release(release, expected, sha, *, draft):
    if (
        release.get("tag_name") != TAG
        or release.get("target_commitish") != sha
        or release.get("draft") is not draft
        or release.get("prerelease") is not True
        or not isinstance(release.get("id"), int)
    ):
        raise ValueError("Release metadata did not match the requested exact target")
    entries = release.get("assets")
    if not isinstance(entries, list) or len(entries) != len(expected):
        raise ValueError("GitHub release asset count did not match")
    names = set()
    for entry in entries:
        name = entry.get("name")
        if name not in expected or name in names:
            raise ValueError("Unexpected or duplicate GitHub asset")
        names.add(name)
        size, checksum = expected[name]
        if (
            entry.get("state") != "uploaded"
            or entry.get("size") != size
            or entry.get("digest") != f"sha256:{checksum}"
        ):
            raise ValueError(f"GitHub asset integrity verification failed: {name}")


def verify_tag_commit(tag, sha):
    if tag is None:
        raise ValueError("Published tag is missing")
    for _ in range(3):
        if tag.get("type") == "commit":
            if tag.get("sha") == sha:
                return
            break
        if tag.get("type") != "tag" or not COMMIT.fullmatch(tag.get("sha", "")):
            break
        tag = gh_json(f"repos/{REPOSITORY}/git/tags/{tag['sha']}")["object"]
    raise ValueError("Release tag does not reference the exact built commit")


def publish(input_root, output_root, notes):
    sha = verify_environment()
    expected = prepare_assets(input_root, output_root)
    if not notes.is_file():
        raise ValueError("Release notes are missing")
    # Check before writing. Never edit, delete or overwrite existing data.
    if tag_status() is not None or matching_releases():
        raise ValueError("Release/tag already exists: no overwrite allowed")
    subprocess.run(
        ["gh", "release", "create", TAG, "--repo", REPOSITORY,
         "--target", sha, "--draft", "--prerelease", "--title", RELEASE_TITLE,
         "--notes-file", str(notes),
         *(str(output_root / name) for name in expected)],
        check=True,
    )

    # Verify the draft with authenticated release metadata. In case of any
    # mismatch, raise without changing the draft or replacing its assets.
    drafts = matching_releases()
    if len(drafts) != 1:
        raise ValueError("New release draft could not be uniquely identified")
    release_id = drafts[0].get("id")
    if not isinstance(release_id, int):
        raise ValueError("Invalid new release draft ID")
    endpoint = f"repos/{REPOSITORY}/releases/{release_id}"
    # Asset digest computation can be briefly asynchronous; retry reads only.
    for attempt in range(10):
        draft = gh_json(endpoint)
        try:
            verify_release(draft, expected, sha, draft=True)
            break
        except ValueError:
            if attempt == 9:
                raise
            time.sleep(3)
    tag = tag_status()
    if tag is not None:
        verify_tag_commit(tag, sha)
    subprocess.run(
        ["gh", "release", "edit", TAG, "--repo", REPOSITORY,
         "--draft=false", "--prerelease", "--latest=false"],
        check=True,
    )
    published = gh_json(endpoint)
    verify_release(published, expected, sha, draft=False)
    verify_tag_commit(tag_status(), sha)
    print(f"Verified published unsigned validation prerelease: {published['html_url']}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check-gate", action="store_true")
    parser.add_argument("--input", type=Path, default=Path("release-input"))
    parser.add_argument("--output", type=Path, default=Path("release-publication"))
    parser.add_argument("--notes", type=Path, default=Path("docs/release/v0.1.2-rc.1.md"))
    args = parser.parse_args()
    try:
        if args.check_gate:
            verify_environment()
            print("Exact desktop validation release gate matched")
        else:
            publish(args.input, args.output, args.notes)
    except (KeyError, ValueError, OSError, subprocess.CalledProcessError) as error:
        print(f"Desktop validation release stopped: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
