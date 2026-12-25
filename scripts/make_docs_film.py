"""Turn the raw recording made by `npm run docs:media` into the captioned film the docs use.

Usage: python3 scripts/make_docs_film.py MEDIA_DIRECTORY   (needs FFmpeg and the DejaVu fonts)
Writes tour.mp4, tour.gif and tour.jpg (the first frame) next to tour.raw.mp4.
"""
import json
import pathlib
import subprocess
import sys

out = pathlib.Path(sys.argv[1]).resolve()
tour = json.loads((out / "tour.json").read_text())
scenes = tour["scenes"]
ends = [scene["at"] for scene in scenes[1:]] + [tour["length"]]
filters = ["crop=2560:1536:0:60", "scale=1600:-2:flags=lanczos", "pad=iw:ih+64:0:0:color=0x0b3a53"]
for number, (scene, end) in enumerate(zip(scenes, ends)):
    # Captions go through files, so no character in them needs escaping.
    (out / f"caption-{number}.txt").write_text(scene["caption"])
    filters.append(f"drawtext=font='DejaVu Sans':textfile=caption-{number}.txt:fontsize=30:fontcolor=white"
                   f":x=(w-tw)/2:y=h-32-th/2:enable='between(t,{scene['at']:.2f},{end:.2f})'")


def ffmpeg(*args):
    subprocess.run(["ffmpeg", "-v", "error", "-y", *args], cwd=out, check=True)


# The camera ran for a second before the first scene.
ffmpeg("-ss", "1", "-i", "tour.raw.mp4", "-t", f"{tour['length']:.2f}", "-vf", ",".join(filters), "-c:v", "libx264",
       "-crf", "24", "-preset", "slow", "-pix_fmt", "yuv420p", "-movflags", "+faststart", "tour.mp4")
ffmpeg("-i", "tour.mp4", "-filter_complex", "fps=4,scale=1000:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128"
       "[p];[b][p]paletteuse=dither=none:diff_mode=rectangle", "tour.gif")
ffmpeg("-ss", "2", "-i", "tour.mp4", "-frames:v", "1", "-q:v", "3", "tour.jpg")
for number in range(len(scenes)):
    (out / f"caption-{number}.txt").unlink()
