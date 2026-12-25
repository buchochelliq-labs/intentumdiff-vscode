"""The per-platform VSIX gate, on small made-up engines."""
import io
import json
from pathlib import Path
import struct
import tarfile
import tempfile
import unittest
import zipfile

import package_native_vsix as p
from verify_candidate_native import digest


def executable(target):
    kind, cpu = p.TARGETS[target]
    if kind == "elf":
        return b"\x7fELF\x02" + bytes(13) + struct.pack("<H", cpu) + bytes(20)
    if kind == "macho":
        return b"\xcf\xfa\xed\xfe" + struct.pack("<I", cpu) + bytes(20)
    return b"MZ" + bytes(58) + struct.pack("<I", 64) + b"PE\0\0" + struct.pack("<H", cpu)


def engine_files(target, cpu_target=None):
    parsers = {"python_parser.wasm": b"\0asm-python", "powershell_parser.wasm": b"\0asm-powershell"}
    record = {name: {"sha256": digest(data), "size_bytes": len(data)} for name, data in parsers.items()}
    manifest = {
        "parsers": {name.removesuffix("_parser.wasm"): {"wasm": name} for name in parsers},
        "extension_index": {".py": "python", ".ps1": "powershell"},
    }
    return {
        p.executable_name(target): executable(cpu_target or target),
        "provenance.json": json.dumps({"platform": target}).encode(),
        "wasm/parser_manifest.json": json.dumps(manifest).encode(),
        "wasm/wasm_provenance.json": json.dumps({"artifact_count": 2, "artifacts": record}).encode(),
        **{"wasm/" + name: data for name, data in parsers.items()},
    }


def engine_directory(root, target, files, stale=None):
    """What live-server CI uploads for one platform."""
    files = dict(files)
    files["SHA256SUMS"] = "".join(f"{digest(d)}  {n}\n" for n, d in files.items()).encode()
    if stale:
        files[stale] += b"!"
    windows = target.startswith("win32")
    name = f"{p.ROOT}-{target}" + (".zip" if windows else ".tar.gz")
    if windows:
        with zipfile.ZipFile(root / name, "w") as archive:
            for path, data in files.items():
                archive.writestr(f"{p.ROOT}/{path}", data)
    else:
        with tarfile.open(root / name, "w:gz") as archive:
            for path, data in files.items():
                info = tarfile.TarInfo(f"{p.ROOT}/{path}")
                info.size = len(data)
                archive.addfile(info, io.BytesIO(data))
    (root / "SHA256SUMS").write_text(f"{digest((root / name).read_bytes())}  {name}\n")
    return root


def vsix(root, target, files, marked=None, mode=0o755):
    path = root / "test.vsix"
    platform = f' TargetPlatform="{marked or target}"' if marked or target else ""
    with zipfile.ZipFile(path, "w") as archive:
        archive.writestr("extension.vsixmanifest", f"<Identity{platform}/>")
        for name, data in files.items():
            info = zipfile.ZipInfo("extension/native/" + name)
            info.external_attr = mode << 16
            archive.writestr(info, data)
    return path


class PackageNativeVsix(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)

    def test_every_target_is_read_and_accepted(self):
        for target in p.TARGETS:
            with self.subTest(target):
                folder = self.root / target
                folder.mkdir()
                files = p.read_engine(engine_directory(folder, target, engine_files(target)), target)
                files = p.without_excluded(files, target)
                p.check_engine(files, target)
                p.check_vsix(vsix(folder, target, files), target)

    def test_a_changed_file_is_refused(self):
        engine_directory(self.root, "linux-x64", engine_files("linux-x64"), stale="wasm/python_parser.wasm")
        with self.assertRaisesRegex(ValueError, "checksum mismatch"):
            p.read_engine(self.root, "linux-x64")

    def test_powershell_never_ships_for_windows_arm64(self):
        target = "win32-arm64"
        with self.assertRaisesRegex(ValueError, "must not ship"):
            p.check_vsix(vsix(self.root, target, engine_files(target)), target)
        files = p.without_excluded(engine_files(target), target)
        self.assertNotIn("wasm/powershell_parser.wasm", files)
        manifest = json.loads(files["wasm/parser_manifest.json"])
        self.assertEqual(manifest["extension_index"], {".py": "python"})
        self.assertEqual(list(manifest["parsers"]), ["python"])
        self.assertIn("wasm/powershell_parser.wasm", p.without_excluded(engine_files("darwin-arm64"), "darwin-arm64"))

    def test_the_wrong_cpu_or_platform_is_refused(self):
        with self.assertRaisesRegex(ValueError, "not a linux-x64 executable"):
            p.check_engine(engine_files("linux-x64", cpu_target="linux-arm64"), "linux-x64")
        with self.assertRaisesRegex(ValueError, "not marked for"):
            p.check_vsix(vsix(self.root, "linux-x64", engine_files("linux-x64"), marked="linux-arm64"), "linux-x64")

    def test_an_engine_that_cannot_run_is_refused(self):
        with self.assertRaisesRegex(ValueError, "not executable"):
            p.check_vsix(vsix(self.root, "linux-x64", engine_files("linux-x64"), mode=0o644), "linux-x64")

    def test_a_packed_download_is_refused(self):
        path = vsix(self.root, "linux-x64", engine_files("linux-x64"))
        with zipfile.ZipFile(path, "a") as archive:
            archive.writestr("extension/engine.zip", b"PK")
        with self.assertRaisesRegex(ValueError, "engine.zip"):
            p.check_vsix(path, "linux-x64")

    def test_a_missing_parser_is_refused(self):
        files = engine_files("linux-x64")
        del files["wasm/python_parser.wasm"]
        with self.assertRaisesRegex(ValueError, "record differ"):
            p.check_engine(files, "linux-x64")

    def test_the_universal_vsix_holds_no_engine(self):
        p.check_vsix(vsix(self.root, None, {}))
        with self.assertRaisesRegex(ValueError, "universal"):
            p.check_vsix(vsix(self.root, None, {"intentumdiff-live-server": b"x"}))


if __name__ == "__main__":
    unittest.main()
