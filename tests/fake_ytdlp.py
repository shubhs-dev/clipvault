"""A stand-in for yt-dlp that downloads at a speed, honouring the rate limit it's started with.

Run through the `rate_ytdlp` fixture (conftest.py), which puts it first on PATH as `yt-dlp`.
The URL sets the "file": `https://x/<slug>?size=BYTES&speed=BYTES_PER_SECOND` (defaults 2 MB
at 4 MB/s). It grows `<name>.mp4.part` in steps of 0.1 s at min(speed, limit), the limit read
from `--limit-rate` (or aria2c's `--max-download-limit=`), and prints an aria2c summary line
with the speed it's going at. A `.part` already there is resumed from its size, as yt-dlp
and aria2c do. Each start appends `{"url", "limit", "offset"}` as a JSON line to the file
named by FAKE_YTDLP_LOG, so a test can see what it was started with. `fail=N` makes the
first N starts of that URL (counted in the log) print an error and exit 1. `sub=1` also
leaves a `<name>.en.srt` beside the video.
"""

from __future__ import annotations

import json
import os
import pathlib
import sys
import time
from urllib.parse import parse_qs, urlsplit

STEP = 0.1


def limit_of(args: list[str]) -> int | None:
    limits: list[int] = []
    if "--limit-rate" in args:
        limits.append(int(args[args.index("--limit-rate") + 1]))
    for arg in args:
        for word in arg.split():
            if word.startswith("--max-download-limit="):
                limits.append(int(word.split("=", 1)[1]))
    return min(limits) if limits else None


def main() -> None:
    args = sys.argv[1:]
    url = args[-1]
    query = parse_qs(urlsplit(url).query)
    size = int(query.get("size", ["2000000"])[0])
    speed = int(query.get("speed", ["4000000"])[0])
    limit = limit_of(args)
    rate = min(speed, limit) if limit else speed
    template = args[args.index("-o") + 1]
    out = pathlib.Path(template.replace("%(title)s", "Video Title").replace("%(ext)s", "mp4")
                       .replace("%%", "%"))
    partial = out.with_name(out.name + ".part")
    done = partial.stat().st_size if partial.exists() else 0
    log = os.environ.get("FAKE_YTDLP_LOG")
    starts = 0
    if log:
        if os.path.exists(log):
            with open(log, encoding="utf-8") as fh:
                starts = sum(1 for line in fh if json.loads(line)["url"] == url)
        with open(log, "a", encoding="utf-8") as fh:
            fh.write(json.dumps({"url": url, "limit": limit, "offset": done}) + "\n")
    if starts < int(query.get("fail", ["0"])[0]):
        print("ERROR: simulated failure", flush=True)
        sys.exit(1)
    with open(partial, "ab") as fh:
        while done < size:
            time.sleep(STEP)
            done = min(size, done + int(rate * STEP))
            fh.truncate(done)
            fh.flush()
            pct = 100 * done // size
            print(f"[#fa4e {done}B/{size}B({pct}%) CN:1 DL:{rate}B ETA:1s]", flush=True)
    partial.rename(out)
    if query.get("sub"):
        out.with_suffix(".en.srt").write_text("1\n", encoding="utf-8")


if __name__ == "__main__":
    main()
