"""Release media is rebuilt from one run's verified captures and fails closed on any mismatch (#103)."""
import hashlib
import importlib.util
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

HERE = Path(__file__).resolve().parent


def load(name):
    spec = importlib.util.spec_from_file_location(name, HERE / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


build = load("build_release_media")
media = load("validate_release_media_manifest")
IDENTITY = {"extension_version": "0.0.4", "extension_commit": "a" * 40, "vsix_sha256": "b" * 64}


def capture(path: Path, colour: str) -> None:
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", f"color=c={colour}:s=1440x1000",
                    "-frames:v", "1", str(path)], check=True)


def evidence(root: Path, files: list[str], identity=IDENTITY) -> Path:
    # Real provenance also names the leg (capture_set), which differs between legs.
    identity = {**identity, "capture_set": root.name, "runtime_kind": "python"}
    root.mkdir(parents=True)
    for index, name in enumerate(files):
        capture(root / name, ["red", "green", "blue", "white", "gray"][index % 5])
    captures = [{"file": f, "sha256": hashlib.sha256((root / f).read_bytes()).hexdigest(),
                 "extension_version": identity["extension_version"], "commit": identity["extension_commit"],
                 "captured_at": "2026-11-29T00:00:00Z"} for f in files]
    (root / "capture-manifest.json").write_text(json.dumps(
        {"schema_version": 1, "identity": identity, "status": "awaiting_independent_visual_review", "captures": captures}))
    return root


@unittest.skipIf(shutil.which("ffmpeg") is None, "ffmpeg is needed to build release media")
class BuildReleaseMedia(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        spec = build.load_spec()
        needed = sorted({s["capture"] for s in spec["surfaces"] if "capture" in s})
        self.capabilities = evidence(self.tmp / "capabilities", needed)
        self.languages = [evidence(self.tmp / f"languages-{i}", [f"language-l{i}-review.png", f"language-l{i}-native.png"])
                          for i in range(4)]
        self.out = self.tmp / "media"

    def tearDown(self):
        shutil.rmtree(self.tmp)

    def built(self):
        return build.build(self.capabilities, self.languages, 77, self.out)

    def test_every_surface_is_built_and_validates_for_this_candidate(self):
        manifest = self.built()
        names = [s["surface"] for s in build.load_spec()["surfaces"]]
        self.assertEqual([e["surface"] for e in manifest["screenshots"]], names)
        self.assertEqual(manifest["status"], "captured")
        self.assertEqual((manifest["commit"], manifest["vsix_sha256"], manifest["workflow_run"]), ("a" * 40, "b" * 64, 77))
        count = media.validate_manifest(self.out / "manifest.json", expected_version="0.0.4",
                                        expected_commit="a" * 40, expected_vsix_sha256="b" * 64)
        self.assertEqual(count, len(names))
        self.assertEqual(media.parse_png_dimensions(self.out / "intentumdiff-vscode-narrow.png"), (760, 720))
        sweep = next(e for e in manifest["screenshots"] if e["surface"] == "language-sweep")
        self.assertEqual(len(sweep["sources"]), 4)

    def test_refuses_a_capture_whose_bytes_the_run_did_not_record(self):
        capture(self.capabilities / "capability-intent.png", "black")
        with self.assertRaisesRegex(ValueError, "recorded checksum"):
            self.built()

    def test_refuses_shards_from_another_candidate(self):
        shutil.rmtree(self.languages[2])
        self.languages[2] = evidence(self.tmp / "languages-2", ["language-x-review.png"], {**IDENTITY, "extension_commit": "c" * 40})
        with self.assertRaisesRegex(ValueError, "different candidate"):
            self.built()

    def test_refuses_a_missing_surface_capture(self):
        manifest = json.loads((self.capabilities / "capture-manifest.json").read_text())
        manifest["captures"] = [c for c in manifest["captures"] if c["file"] != "capability-release-notes.png"]
        (self.capabilities / "capture-manifest.json").write_text(json.dumps(manifest))
        with self.assertRaisesRegex(ValueError, "release-notes"):
            self.built()

    def test_validation_fails_closed_on_stale_identity_or_changed_bytes(self):
        self.built()
        path = self.out / "manifest.json"
        with self.assertRaisesRegex(AssertionError, "commit is stale"):
            media.validate_manifest(path, expected_version="0.0.4", expected_commit="c" * 40)
        with self.assertRaisesRegex(AssertionError, "extension_version"):
            media.validate_manifest(path, expected_version="0.0.5", expected_commit="a" * 40)
        with self.assertRaisesRegex(AssertionError, "different VSIX"):
            media.validate_manifest(path, expected_version="0.0.4", expected_commit="a" * 40, expected_vsix_sha256="d" * 64)
        capture(self.out / "intentumdiff-vscode-dashboard.png", "black")
        with self.assertRaisesRegex(AssertionError, "bytes differ"):
            media.validate_manifest(path, expected_version="0.0.4", expected_commit="a" * 40)

    def test_validation_refuses_a_manifest_that_approves_itself(self):
        self.built()
        path = self.out / "manifest.json"
        data = json.loads(path.read_text())
        data["status"] = "approved"
        path.write_text(json.dumps(data))
        with self.assertRaisesRegex(AssertionError, "build_release_media"):
            media.validate_manifest(path, expected_version="0.0.4", expected_commit="a" * 40)


if __name__ == "__main__":
    unittest.main()
