"""Offline acceptance tests for the one-shot desktop release publisher."""
import hashlib
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import publish_desktop_v012 as release


class ReleaseGateTests(unittest.TestCase):
    def setUp(self):
        self.sha = "a" * 40
        self.env = {
            "GITHUB_EVENT_NAME": "push",
            "GITHUB_REF": "refs/heads/main",
            "GITHUB_REPOSITORY": release.REPOSITORY,
            "GITHUB_SHA": self.sha,
        }
        self.event = {
            "head_commit": {"id": self.sha, "message": release.TITLE + "\n\nReview passed."},
            "ref": "refs/heads/main",
            "after": self.sha,
            "repository": {"full_name": release.REPOSITORY},
        }

    def test_only_exact_main_push_version_and_title(self):
        release.verify_gate(self.event, self.env, release.VERSION)
        for name, value in (
            ("GITHUB_EVENT_NAME", "pull_request"),
            ("GITHUB_EVENT_NAME", "workflow_dispatch"),
            ("GITHUB_REF", "refs/heads/develop"),
            ("GITHUB_REF", "refs/tags/v0.1.2-rc.1"),
            ("GITHUB_REPOSITORY", "some-owner/movirune"),
            ("GITHUB_SHA", "b" * 40),
        ):
            with self.subTest(name=name, value=value), self.assertRaises(ValueError):
                release.verify_gate(self.event, {**self.env, name: value}, release.VERSION)
        for title in ("Merge pull request #1", release.TITLE + "0", release.TITLE + " extra"):
            event = {**self.event, "head_commit": {"id": self.sha, "message": title}}
            with self.subTest(title=title), self.assertRaises(ValueError):
                release.verify_gate(event, self.env, release.VERSION)
        with self.assertRaises(ValueError):
            release.verify_gate(self.event, self.env, "0.1.3")

    def test_workflow_publish_job_is_one_shot_and_needs_all_builds(self):
        workflow = (Path(__file__).resolve().parents[1] / ".github/workflows/release-candidates.yml").read_text()
        publisher = workflow.split("\n  publish-validation-v012:", 1)[1]
        self.assertIn("github.event_name == 'push'", publisher)
        self.assertIn("github.ref == 'refs/heads/main'", publisher)
        self.assertIn("startsWith(github.event.head_commit.message, 'release(desktop): v0.1.2')", publisher)
        self.assertIn("needs: [linux, windows, arch]", publisher)
        self.assertIn("permissions:\n      contents: write", publisher)
        self.assertNotIn("contents: write", workflow.split("\n  publish-validation-v012:", 1)[0])
        self.assertIn("--check-gate", publisher)
        self.assertEqual(publisher.count("actions/download-artifact@v4"), 5)


class ArtifactTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.inputs = self.root / "input"
        self.output = self.root / "output"
        self.inputs.mkdir()
        for kind, names in release.ASSETS.items():
            group = self.inputs / kind
            group.mkdir()
            checksum_lines = []
            for name in names:
                data = f"synthetic test bytes for {name}".encode()
                (group / name).write_bytes(data)
                checksum_lines.append(f"{hashlib.sha256(data).hexdigest()}  {name}\n")
            (group / release.CHECKSUMS).write_text("".join(checksum_lines), encoding="ascii")
        (self.inputs / "rpm" / "SBOM.README.txt").write_text("Synthetic sidecar")

    def test_all_six_installers_and_aggregate_manifest(self):
        expected = release.prepare_assets(self.inputs, self.output)
        self.assertEqual(len(expected), 7)
        self.assertEqual(set(expected), {name for names in release.ASSETS.values() for name in names} | {release.CHECKSUMS})
        manifest = (self.output / release.CHECKSUMS).read_text().splitlines()
        self.assertEqual(len(manifest), 6)
        for line in manifest:
            checksum, name = line.split("  ")
            self.assertEqual(checksum, release.digest(self.output / name))
        self.assertNotIn("SBOM.README.txt", expected)
        with self.assertRaises(FileExistsError):
            release.prepare_assets(self.inputs, self.output)

    def test_reject_wrong_digest_missing_and_extra_installers(self):
        path = self.inputs / "windows" / release.ASSETS["windows"][0]
        original = path.read_bytes()
        path.write_bytes(b"tampered")
        with self.assertRaises(ValueError):
            release.prepare_assets(self.inputs, self.output)
        path.write_bytes(original)
        extra = self.inputs / "arch" / "movirune-debug-0.1.2-1-x86_64.pkg.tar.zst"
        extra.write_bytes(b"unexpected")
        with self.assertRaises(ValueError):
            release.prepare_assets(self.inputs, self.output)
        extra.unlink()
        path.unlink()
        with self.assertRaises(ValueError):
            release.prepare_assets(self.inputs, self.output)
        self.assertFalse(self.output.exists())

    def test_reject_duplicate_checksum_and_path_traversal(self):
        manifest = self.inputs / "deb" / release.CHECKSUMS
        original = manifest.read_text()
        manifest.write_text(original + original)
        with self.assertRaises(ValueError):
            release.prepare_assets(self.inputs, self.output)
        manifest.write_text("0" * 64 + "  ../other/file\n")
        with self.assertRaises(ValueError):
            release.prepare_assets(self.inputs, self.output)

    def sample_release(self, expected, draft=True):
        return {
            "id": 1, "tag_name": release.TAG, "target_commitish": "a" * 40, "html_url": "https://github.com/sidalikharef/movirune/releases/tag/v0.1.2-rc.1",
            "draft": draft, "prerelease": True,
            "assets": [
                {"name": name, "state": "uploaded", "size": size, "digest": f"sha256:{digest}"}
                for name, (size, digest) in expected.items()
            ],
        }

    def test_api_verification_requires_exact_target_digest_and_count(self):
        expected = release.prepare_assets(self.inputs, self.output)
        candidate = self.sample_release(expected)
        release.verify_release(candidate, expected, "a" * 40, draft=True)
        for key, value in (
            ("target_commitish", "b" * 40),
            ("tag_name", "v0.1.1-rc.1"),
            ("prerelease", False),
            ("draft", False),
        ):
            with self.subTest(key=key), self.assertRaises(ValueError):
                release.verify_release({**candidate, key: value}, expected, "a" * 40, draft=True)
        corrupted = self.sample_release(expected)
        corrupted["assets"][0]["digest"] = None
        with self.assertRaises(ValueError):
            release.verify_release(corrupted, expected, "a" * 40, draft=True)
        with self.assertRaises(ValueError):
            release.verify_release({**candidate, "assets": candidate["assets"][:-1]}, expected, "a" * 40, draft=True)

    def test_paginated_existing_release_lookup_reads_every_page(self):
        raw = '[{"tag_name":"v0.1.1-rc.1"}]\n[{"tag_name":"' + release.TAG + '","id":2}]'
        with patch.object(release.subprocess, "check_output", return_value=raw):
            self.assertEqual(release.matching_releases(), [{"tag_name": release.TAG, "id": 2}])

    def test_no_overwriting_existing_tag_or_release(self):
        notes = self.root / "notes.md"
        notes.write_text("synthetic")
        with patch.object(release, "verify_environment", return_value="a" * 40), patch.object(
            release, "tag_status", return_value={"type": "commit", "sha": "a" * 40}
        ), patch.object(release.subprocess, "run") as runner:
            with self.assertRaises(ValueError):
                release.publish(self.inputs, self.output, notes)
            runner.assert_not_called()

    def test_failed_draft_integrity_never_publishes(self):
        notes = self.root / "notes.md"
        notes.write_text("synthetic")
        expected = release.prepare_assets(self.inputs, self.output)
        bad = self.sample_release(expected)
        bad["assets"][0]["digest"] = None
        with patch.object(release, "verify_environment", return_value="a" * 40), patch.object(
            release, "prepare_assets", return_value=expected
        ), patch.object(release, "tag_status", return_value=None), patch.object(
            release, "matching_releases", side_effect=[[], [{"id": 1}]]
        ), patch.object(release, "gh_json", return_value=bad), patch.object(
            release.time, "sleep"
        ), patch.object(release.subprocess, "run") as runner:
            with self.assertRaises(ValueError):
                release.publish(self.inputs, self.output, notes)
            self.assertEqual(runner.call_count, 1)
            self.assertEqual(runner.call_args.args[0][:3], ["gh", "release", "create"])

    def test_successful_exact_draft_is_promoted_only_after_verification(self):
        notes = self.root / "notes.md"
        notes.write_text("synthetic")
        expected = release.prepare_assets(self.inputs, self.output)
        draft, published = self.sample_release(expected), self.sample_release(expected, draft=False)
        sha = "a" * 40
        with patch.object(release, "verify_environment", return_value=sha), patch.object(
            release, "prepare_assets", return_value=expected
        ), patch.object(release, "tag_status", side_effect=[None, None, {"type": "commit", "sha": sha}]), patch.object(
            release, "matching_releases", side_effect=[[], [{"id": 1}]]
        ), patch.object(release, "gh_json", side_effect=[draft, published]), patch.object(
            release.subprocess, "run"
        ) as runner, patch("builtins.print"):
            release.publish(self.inputs, self.output, notes)
            self.assertEqual(runner.call_count, 2)
            create, edit = [call.args[0] for call in runner.call_args_list]
            self.assertEqual(create[:3], ["gh", "release", "create"])
            self.assertIn("--draft", create)
            self.assertIn("--prerelease", create)
            self.assertEqual(create[create.index("--target") + 1], sha)
            self.assertEqual(edit[:3], ["gh", "release", "edit"])
            self.assertIn("--draft=false", edit)
            self.assertNotIn("--clobber", create)
            self.assertNotIn("--clobber", edit)


if __name__ == "__main__":
    unittest.main()
