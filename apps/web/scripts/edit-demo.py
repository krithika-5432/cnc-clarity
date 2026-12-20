"""Cut the raw demo footage from record-demo.mjs into the published 60-second clip.

Long waits for the local LLM (logged as "cuts" in marks.json) are shortened to a brief loading moment, then
the remaining footage is evenly sped up to exactly the target length. Output: H.264 MP4 plus a poster frame.

Usage: python scripts/edit-demo.py <raw-dir> <ffmpeg-exe> [target-seconds]
"""

import json
import subprocess
import sys
from pathlib import Path

KEEP_OF_WAIT = 1.5  # seconds of each long wait left in, so the loading state is visible
MIN_CUT = 3.0  # waits shorter than this are left untouched

raw_dir, ffmpeg = Path(sys.argv[1]), sys.argv[2]
target = float(sys.argv[3]) if len(sys.argv) > 3 else 60.0
marks = json.loads((raw_dir / "marks.json").read_text())
total = marks["total"]

segments, cursor = [], 0.0
for c in marks["cuts"]:
    if c["end"] - c["start"] < MIN_CUT:
        continue
    segments.append((cursor, c["start"] + KEEP_OF_WAIT))
    cursor = c["end"]
segments.append((cursor, total))
kept = sum(b - a for a, b in segments)
speed = kept / target

parts = [f"[0:v]trim=start={a:.3f}:end={b:.3f},setpts=PTS-STARTPTS[s{i}]" for i, (a, b) in enumerate(segments)]
joined = "".join(f"[s{i}]" for i in range(len(segments)))
graph = ";".join(parts) + f";{joined}concat=n={len(segments)}:v=1:a=0[c];[c]setpts=PTS/{speed:.5f},fps=30[v]"

out = Path(__file__).resolve().parents[1] / "public" / "videos"
out.mkdir(parents=True, exist_ok=True)
mp4 = out / "cnc-clarity-demo.mp4"
subprocess.run(
    [ffmpeg, "-loglevel", "error", "-y", "-i", marks["video"], "-filter_complex", graph, "-map", "[v]",
     "-t", f"{target:.3f}", "-c:v", "libx264", "-preset", "slow", "-crf", "26", "-pix_fmt", "yuv420p",
     "-movflags", "+faststart", "-an", str(mp4)],
    check=True,
)
subprocess.run(
    [ffmpeg, "-loglevel", "error", "-y", "-ss", "1.0", "-i", str(mp4), "-frames:v", "1", "-q:v", "4",
     str(out / "cnc-clarity-demo-poster.jpg")],
    check=True,
)
print(f"kept {kept:.1f}s of {total:.1f}s, speed x{speed:.2f}, wrote {mp4} ({mp4.stat().st_size / 1e6:.1f} MB)")
