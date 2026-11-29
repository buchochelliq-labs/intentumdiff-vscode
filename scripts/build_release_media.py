#!/usr/bin/env python3
"""Build a release's media from one acceptance run's installed-VSIX captures (#103).

Every release gets the same surfaces (scripts/release_media_surfaces.json), made the same
way, from the screenshots the packaged-extension acceptance run took of the exact
candidate VSIX. Nothing is drawn or staged by hand: each image is a crop, scale or tile
of a capture whose SHA-256 the run's own capture-manifest.json recorded, and that manifest
must name the candidate's version, commit and VSIX SHA-256.

    build_release_media.py --capabilities DIR --languages DIR [DIR ...] --run-id ID --out DIR

The output directory holds intentumdiff-vscode-<surface>.png for every surface and a
manifest.json (schema 2) that validate_release_media_manifest.py checks. Its status is
``captured``: approval is a maintainer pinning the uploaded rc-release-media artifact by ID
and SHA-256 for the release, never a value this program writes. Needs ffmpeg.
"""
from __future__ import annotations

import argparse
import fnmatch
import hashlib
import json
from pathlib import Path
import shutil
import struct
import subprocess
import sys

SPEC = Path(__file__).with_name("release_media_surfaces.json")
PREFIX = "intentumdiff-vscode-"
CANDIDATE_FIELDS = ("extension_version", "extension_commit", "vsix_sha256")


def digest(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def png_size(path: Path) -> tuple[int, int]:
    data = path.read_bytes()[:24]
    if len(data) < 24 or data[:8] != b"\x89PNG\r\n\x1a\n" or data[12:16] != b"IHDR":
        raise ValueError(f"{path.name} is not a PNG")
    return struct.unpack(">II", data[16:24])


def load_spec(path: Path = SPEC) -> dict:
    spec = json.loads(path.read_text(encoding="utf-8"))
    names = [s["surface"] for s in spec["surfaces"]]
    if len(names) != len(set(names)):
        raise ValueError("release_media_surfaces.json names a surface twice")
    return spec


def verified_captures(evidence: Path) -> tuple[dict, dict[str, Path]]:
    """The run's identity and its captures, each checked against the run's own manifest."""
    manifest = json.loads((evidence / "capture-manifest.json").read_text(encoding="utf-8"))
    identity = manifest["identity"]
    captures: dict[str, Path] = {}
    for entry in manifest["captures"]:
        path = evidence / entry["file"]
        if Path(entry["file"]).name != entry["file"] or not path.is_file():
            raise ValueError(f"{evidence.name}: capture {entry['file']!r} is missing")
        if digest(path) != entry["sha256"]:
            raise ValueError(f"{evidence.name}: {entry['file']} differs from the run's recorded checksum")
        if entry.get("extension_version") != identity["extension_version"] or entry.get("commit") != identity["extension_commit"]:
            raise ValueError(f"{evidence.name}: {entry['file']} was not captured from this candidate")
        captures[entry["file"]] = path
    return identity, captures


def ffmpeg(*args: str) -> None:
    subprocess.run(["ffmpeg", "-v", "error", "-y", *args], check=True)


def build(capabilities: Path, languages: list[Path], run_id: int, out: Path, spec: dict | None = None) -> dict:
    spec = spec or load_spec()
    identity, captured = verified_captures(capabilities)
    shards = []
    for directory in languages:
        shard_identity, shard = verified_captures(directory)
        # Same candidate, not the same leg: each leg's provenance also names its own
        # capture_set, runtime and VS Code version, which legitimately differ.
        if any(shard_identity.get(field) != identity.get(field) for field in CANDIDATE_FIELDS):
            raise ValueError(f"{directory.name} was captured from a different candidate than {capabilities.name}")
        shards.append(shard)
    width, height = spec["capture_size"]
    out.mkdir(parents=True, exist_ok=True)
    entries = []
    for surface in spec["surfaces"]:
        name = surface["surface"]
        target = out / f"{PREFIX}{name}.png"
        w, h = surface["size"]
        if "capture" in surface:
            source = captured.get(surface["capture"])
            if source is None:
                raise ValueError(f"{name}: the run did not capture {surface['capture']}")
            if png_size(source) != (width, height):
                raise ValueError(f"{name}: {surface['capture']} is {png_size(source)}, not {width}x{height}")
            x, y, cw, ch = surface["crop"]
            ffmpeg("-i", str(source), "-vf", f"crop={cw}:{ch}:{x}:{y},scale={w}:{h}:flags=lanczos", str(target))
            sources = [{"capture": surface["capture"], "sha256": digest(source)}]
        else:
            picks = []
            for shard in shards:
                matches = sorted(f for f in shard if fnmatch.fnmatch(f, surface["tile"]))
                if matches:
                    picks.append(shard[matches[0]])
            if len(picks) != 4:
                raise ValueError(f"{name}: needs one {surface['tile']} from each of 4 language shards, found {len(picks)}")
            cell = f"{w // 2}:{h // 2}"
            x, y, cw, ch = surface["crop"]
            for pick in picks:
                if png_size(pick) != (width, height):
                    raise ValueError(f"{name}: {pick.name} is {png_size(pick)}, not {width}x{height}")
            graph = ";".join(f"[{i}:v]crop={cw}:{ch}:{x}:{y},scale={cell}:flags=lanczos[v{i}]" for i in range(4))
            graph += ";[v0][v1][v2][v3]xstack=inputs=4:layout=0_0|w0_0|0_h0|w0_h0[out]"
            args = [a for p in picks for a in ("-i", str(p))]
            ffmpeg(*args, "-filter_complex", graph, "-map", "[out]", str(target))
            sources = [{"capture": p.name, "sha256": digest(p)} for p in picks]
        if png_size(target) != (w, h):
            raise ValueError(f"{name}: built {png_size(target)}, expected {w}x{h}")
        entries.append({"surface": name, "screenshot_path": target.name, "sha256": digest(target),
                        "width": w, "height": h, "sources": sources})
    manifest = {
        "schema_version": 2,
        "generated_by": "scripts/build_release_media.py",
        "status": "captured",
        "extension_version": identity["extension_version"],
        "commit": identity["extension_commit"],
        "vsix_sha256": identity["vsix_sha256"],
        "workflow_run": run_id,
        "screenshots": entries,
    }
    (out / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    return manifest


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--capabilities", type=Path, required=True)
    parser.add_argument("--languages", type=Path, nargs="+", required=True)
    parser.add_argument("--run-id", type=int, required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args(argv)
    if shutil.which("ffmpeg") is None:
        print("ffmpeg is required", file=sys.stderr)
        return 1
    manifest = build(args.capabilities, args.languages, args.run_id, args.out)
    print(f"built {len(manifest['screenshots'])} surfaces for {manifest['extension_version']} at {manifest['commit'][:12]}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
