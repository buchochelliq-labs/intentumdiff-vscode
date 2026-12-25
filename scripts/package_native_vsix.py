"""Build and check one platform's self-contained VSIX (#21).

    python3 scripts/package_native_vsix.py build ENGINE_DIR --target linux-x64 --output DIR
    python3 scripts/package_native_vsix.py check FILE.vsix [--target linux-x64]
    python3 scripts/package_native_vsix.py smoke FILE.vsix --target linux-x64

``build`` takes the directory live-server CI produced for the same platform (archive,
SHA256SUMS, provenance.json), checks every byte against its checksums, stages the engine in
``native/`` and runs ``vsce package --target``. ``check`` opens a finished VSIX. With a target,
the engine inside must be built for it, executable, complete, and free of the parsers that
crash there. Without a target it must hold no engine at all (the universal VSIX). ``smoke`` runs the engine
from a VSIX on this machine, with no Python on its PATH, over one edit in every language: a
parser that cannot be compiled on this platform fails here instead of in someone's editor.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import struct
import subprocess
import tarfile
import tempfile
import zipfile

from verify_candidate_native import ROOT, checked, checksums, safe_path

REPO = Path(__file__).resolve().parent.parent
STAGE = REPO / "native"
BLOB = "https://github.com/buchochelliq-labs/intentumdiff-vscode"

# Target -> what the first bytes of its executable must say: format and CPU.
TARGETS = {
    "linux-x64": ("elf", 0x3E),
    "linux-arm64": ("elf", 0xB7),
    "darwin-x64": ("macho", 0x01000007),
    "darwin-arm64": ("macho", 0x0100000C),
    "win32-x64": ("pe", 0x8664),
    "win32-arm64": ("pe", 0xAA64),
}
# Parsers that must never ship for a target. Wasmtime aborts the whole process, uncatchably,
# when it compiles PowerShell on Windows/arm64 (intentumdiff-powershell-parser#4).
EXCLUDED = {"win32-arm64": {"powershell_parser.wasm"}}


def executable_name(target):
    return ROOT + (".exe" if target.startswith("win32") else "")


def executable_kind(data):
    """(format, CPU) of an executable, or None."""
    if data[:5] == b"\x7fELF\x02":
        return "elf", struct.unpack_from("<H", data, 18)[0]
    if data[:4] == b"\xcf\xfa\xed\xfe":
        return "macho", struct.unpack_from("<I", data, 4)[0]
    if data[:2] == b"MZ" and len(data) >= 64:
        offset = struct.unpack_from("<I", data, 60)[0]
        if data[offset:offset + 4] == b"PE\0\0":
            return "pe", struct.unpack_from("<H", data, offset + 4)[0]
    return None


def read_engine(directory, target):
    """Every file of the engine archive for ``target``, checked against its checksums."""
    windows = target.startswith("win32")
    name = f"{ROOT}-{target}" + (".zip" if windows else ".tar.gz")
    sums = checksums((directory / "SHA256SUMS").read_bytes())
    if set(sums) != {name}:
        raise ValueError(f"expected only {name}, found {sorted(sums)}")
    checked((directory / name).read_bytes(), sums[name], name)
    files = {}

    def add(path, data):
        parts = safe_path(path).parts
        relative = "/".join(parts[1:])
        if parts[0] != ROOT or not relative or relative in files:
            raise ValueError(f"unexpected engine file: {path}")
        files[relative] = data

    if windows:
        with zipfile.ZipFile(directory / name) as archive:
            for info in archive.infolist():
                if not info.is_dir():
                    add(info.filename, archive.read(info))
    else:
        with tarfile.open(directory / name, "r:gz") as archive:
            for entry in archive:
                if entry.isdir():
                    continue
                if not entry.isfile():
                    raise ValueError(f"not a regular file: {entry.name}")
                add(entry.name, archive.extractfile(entry).read())
    inner = checksums(files.pop("SHA256SUMS"))
    if set(inner) != set(files):
        raise ValueError("engine files and checksums differ")
    for path, expected in inner.items():
        checked(files[path], expected, path)
    if json.loads(files["provenance.json"])["platform"] != target:
        raise ValueError(f"engine was not built for {target}")
    return files


def without_excluded(files, target):
    """Drop the target's excluded parsers, and their languages, so those files read as text."""
    excluded = EXCLUDED.get(target, set())
    if not excluded:
        return files
    files = {path: data for path, data in files.items()
             if path.removeprefix("wasm/") not in excluded}
    manifest = json.loads(files["wasm/parser_manifest.json"])
    dropped = {name for name, entry in manifest["parsers"].items() if entry["wasm"] in excluded}
    manifest["parsers"] = {k: v for k, v in manifest["parsers"].items() if k not in dropped}
    manifest["extension_index"] = {
        k: v for k, v in manifest["extension_index"].items() if v not in dropped}
    files["wasm/parser_manifest.json"] = json.dumps(manifest, indent=2).encode() + b"\n"
    record = json.loads(files["wasm/wasm_provenance.json"])
    record["artifacts"] = {k: v for k, v in record["artifacts"].items() if k not in excluded}
    record["artifact_count"] = len(record["artifacts"])
    files["wasm/wasm_provenance.json"] = json.dumps(record, indent=2).encode() + b"\n"
    return files


def check_engine(files, target):
    """Raise unless ``files`` is a complete, safe engine for ``target``."""
    exe = executable_name(target)
    if exe not in files:
        raise ValueError(f"no {exe}")
    if executable_kind(files[exe]) != TARGETS[target]:
        raise ValueError(f"{exe} is not a {target} executable")
    parsers = {path.removeprefix("wasm/") for path in files if path.endswith(".wasm")}
    bad = parsers & EXCLUDED.get(target, set())
    if bad:
        raise ValueError(f"{sorted(bad)} must not ship for {target}")
    artifacts = json.loads(files["wasm/wasm_provenance.json"])["artifacts"]
    if not parsers or parsers != set(artifacts):
        raise ValueError("parser files and their record differ")
    for name, record in artifacts.items():
        checked(files["wasm/" + name], record["sha256"], name)
    manifest = json.loads(files["wasm/parser_manifest.json"])
    missing = {entry["wasm"] for entry in manifest["parsers"].values()} - parsers
    if missing or not set(manifest["extension_index"].values()) <= set(manifest["parsers"]):
        raise ValueError(f"parser manifest names parsers that are not here: {sorted(missing)}")
    if json.loads(files["provenance.json"])["platform"] != target:
        raise ValueError(f"engine was not built for {target}")


def check_vsix(path, target=None):
    with zipfile.ZipFile(path) as archive:
        infos = {info.filename: info for info in archive.infolist()}
        packed = sorted(n for n in infos if n.lower().endswith((".zip", ".gz", ".vsix", ".whl")))
        if packed:
            raise ValueError(f"build downloads were packed into the VSIX: {packed}")
        names = [name for name in infos if name.startswith("extension/native/")]
        manifest = archive.read("extension.vsixmanifest").decode("utf-8")
        if target is None:
            if names or "TargetPlatform=" in manifest:
                raise ValueError("the universal VSIX must not hold an engine or name a platform")
            return
        if f'TargetPlatform="{target}"' not in manifest:
            raise ValueError(f"VSIX is not marked for {target}")
        check_engine({name.removeprefix("extension/native/"): archive.read(name)
                      for name in names if not name.endswith("/")}, target)
        mode = infos["extension/native/" + executable_name(target)].external_attr >> 16
        if not target.startswith("win32") and not mode & 0o111:
            raise ValueError("the engine is not executable")


def smoke(vsix, target):
    """Return how many languages the packaged engine compared; raise on the first problem."""
    examples = json.loads(
        (REPO / "test/integration/languageExamples.json").read_text(encoding="utf-8"))
    git = shutil.which("git")
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as temp:
        with zipfile.ZipFile(vsix) as archive:
            archive.extractall(temp, [n for n in archive.namelist()
                                      if n.startswith("extension/native/")])
        engine = Path(temp, "extension", "native", executable_name(target))
        engine.chmod(0o755)
        repo = Path(temp, "repo")
        for number, example in enumerate(examples):
            folder = repo / str(number)
            folder.mkdir(parents=True)
            (folder / example["filename"]).write_text(example["old"], encoding="utf-8", newline="")
        for command in (["init", "-q"], ["config", "core.autocrlf", "false"], ["add", "-A"],
                        ["-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", "old"]):
            subprocess.run([git, *command], cwd=repo, check=True)
        requests = [{"op": "hello", "seq": 0, "protocol_version": 2}] + [
            {"op": "diff", "seq": number + 1, "path": f"{number}/{example['filename']}",
             "content": example["new"]} for number, example in enumerate(examples)]
        env = {k: v for k, v in os.environ.items() if not k.upper().startswith(("PYTHON", "INTENTUMDIFF"))
               and k.upper() != "PATH"}
        env["PATH"] = str(Path(git).parent) if os.name == "nt" else temp
        if os.name != "nt":
            Path(temp, "git").symlink_to(git)
        done = subprocess.run([str(engine), "live-server", str(repo), "--stdio"], env=env,
                              input="".join(json.dumps(r) + "\n" for r in requests),
                              capture_output=True, text=True, encoding="utf-8", timeout=600)
        answers = {a["seq"]: a for a in map(json.loads, done.stdout.splitlines()) if "seq" in a}
    if done.returncode or not answers.get(0, {}).get("ok"):
        raise ValueError(f"engine stopped with {done.returncode}: {done.stderr[-2000:]}")
    excluded = {p.removesuffix("_parser.wasm") for p in EXCLUDED.get(target, set())}
    problems = []
    for number, example in enumerate(examples):
        answer = answers.get(number + 1, {})
        diff = answer.get("diff") or {}
        if not answer.get("ok") or not diff.get("changes"):
            problems.append(f"{example['language']}: {answer.get('error') or 'no changes'}")
        elif example["language"] not in excluded and diff.get("is_fallback"):
            problems.append(f"{example['language']}: compared as plain text")
    if problems:
        raise ValueError("\n".join(problems))
    return len(examples)


def build(engine, target, output):
    files = without_excluded(read_engine(engine, target), target)
    check_engine(files, target)
    if STAGE.exists():
        raise ValueError(f"{STAGE} already exists; remove it first")
    version = json.loads((REPO / "package.json").read_text(encoding="utf-8"))["version"]
    output.mkdir(parents=True, exist_ok=True)
    vsix = output.resolve() / f"intentumdiff-{target}-{version}.vsix"
    try:
        for name, data in files.items():
            path = STAGE / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(data)
            path.chmod(0o755 if name == executable_name(target) else 0o644)
        subprocess.run(
            [shutil.which("npx") or "npx", "vsce", "package", "--pre-release", "--target", target,
             "--baseContentUrl", f"{BLOB}/blob/HEAD", "--baseImagesUrl", f"{BLOB}/raw/HEAD",
             "--out", str(vsix)],
            cwd=REPO, check=True)
    finally:
        shutil.rmtree(STAGE, ignore_errors=True)
    check_vsix(vsix, target)
    digest = hashlib.sha256(vsix.read_bytes()).hexdigest()
    vsix.with_name(vsix.name + ".sha256").write_text(f"{digest}  {vsix.name}\n")
    return vsix


def main():
    parser = argparse.ArgumentParser(description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest="command", required=True)
    make = commands.add_parser("build")
    make.add_argument("engine", type=Path)
    make.add_argument("--target", required=True, choices=sorted(TARGETS))
    make.add_argument("--output", type=Path, default=REPO / "artifacts")
    look = commands.add_parser("check")
    look.add_argument("vsix", type=Path)
    look.add_argument("--target", choices=sorted(TARGETS))
    run = commands.add_parser("smoke")
    run.add_argument("vsix", type=Path)
    run.add_argument("--target", required=True, choices=sorted(TARGETS))
    args = parser.parse_args()
    if args.command == "smoke":
        print(f"{args.vsix}: compared {smoke(args.vsix, args.target)} languages")
    elif args.command == "build":
        vsix = build(args.engine, args.target, args.output)
        print(f"{vsix} ({vsix.stat().st_size / 1e6:.1f} MB)")
    else:
        check_vsix(args.vsix, args.target)
        print(f"{args.vsix}: ok")


if __name__ == "__main__":
    main()
