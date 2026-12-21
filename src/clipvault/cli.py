"""
clipvault — A video library: download new videos, optimise them to 1080p, tag and sort them.

Runs continuously next to the library. While it runs, a web page at http://localhost:8642/
(opened in your browser on start) downloads videos into the library: paste a URL and the
page's title, mark which parts of the title are the people, the title and the collection,
and the download is named "People - Title - Collection" and dropped into the root, where the
pipeline below picks it up.

For every video that appears directly in the library root it will:

  1. Transcode it with HandBrake — the 720p preset for <=720p sources, the 1080p preset
     otherwise. Neither preset upscales. Every audio track is kept, encoded to stereo AAC
     at 160k. The result is kept only when it is smaller than the original; the original
     goes to the Recycle Bin, never deleted outright.
  2. Rewrite the filename to carry a resolution tag, so 720p files you may want to upscale
     later with a better tool are visible at a glance:
         People - Title - Trip  ->  People - Title - Trip [1080p].mp4
     Tags you added yourself are preserved: [Restored 720p] -> [Restored 1080p].
  3. Compare it against any copy already in the library — the same people, title and
     collection, in any order or case and whatever its tags, in any folder. A
     higher-resolution or more complete version replaces the old one (which goes to the
     Recycle Bin); anything ambiguous is parked in _review/ for you to decide. So is a file
     whose picture differs from the same-named copy's (see FINGERPRINTS), and a file whose
     picture matches a video under another name is reported.
  4. Move it into the folder named by its Trip field — the last " - " separated part of
     the name.

Only files sitting directly in the root are touched. Subfolders — including the trip
folders and any folder you use to stage files by hand — are left completely alone.
_incoming/ is skipped entirely: it holds downloads that are still being written. So is any
folder holding an empty file named .clipvault-ignore: what's in it isn't part of the library —
never recorded, shown, compared as a duplicate or filed into. Rows already recorded there
(or for files you move into one) are forgotten. The old name, .vidlib-ignore, works too.

While a batch runs, an overall progress bar is pinned beneath the current file's: files
done and left, a tally of outcomes (done / review / skipped / failed), elapsed time and ETA.

On every poll it also looks for subtitle files sitting in the root. A subtitle is matched to
a video by the first rule that finds one, ignoring language/flag suffixes (".en", ".forced")
and the video's [tags]: the same name (same people, title and collection, in any order); the
same base name; the video's title appearing in the subtitle's name, ignoring case and
punctuation; or, last, the video's first " - " field appearing in the subtitle's name (clip
codes like "A001C003"). Only an unambiguous 1:1 match is merged; anything ambiguous is left
alone and retried next poll. A match is merged in with `addsub` and the file is tagged [... Sub] instead of getting
an addsub-style " - Sub" filename suffix. This works both for a subtitle already sitting next
to a brand-new video, and for one dropped in later for a video that's already been optimised
and filed into a trip folder.

Everything clipvault knows lives in .clipvault.db, an SQLite file in the library root
(no server), beside its lock (.clipvault.lock) and image cache (.clipvault-cache/). A library
can keep those three on this Mac instead (the config folder's config.json says which), in a
folder of its own under CLIPVAULT_DATA_DIR (default: libraries/ in the config folder); its
disk then holds a .clipvault-id naming it, and a disk at that path without the same ID is
left alone, as if unplugged. While its disk is connected, clipvault keeps a full backup on
it: the database as .clipvault.db (so any Mac can open the library from the disk alone) and
a copy of the image cache in .clipvault-cache/, written when the disk turns up, every 5
minutes between encodes and on a clean exit. If the disk's database was changed since (the disk was used on
another Mac), nothing runs until you pick on the page which copy to keep; the other goes to
the Trash. If this Mac's copy is missing (a reformatted Mac), clipvault restores it from the
disk when it starts. Before each poll it syncs that with the disk: a file you
renamed or moved by hand keeps its history (so it's never re-encoded), files you add to
folders yourself are recorded as they are, and files that have gone are marked missing. A library last used as
a dry run works on an in-memory copy of it.

DOWNLOADS

A pasted title is split into segments on " - " and "|"; each gets a role, guessed from the
people and collections the library already has (also matching loosely, so "Doug-Doug"
suggests your "DougDoug"), then fixed by clicking. Any number of segments can be people or
title; one is the collection; a part after the last "|" (the site's name) is skipped.
Downloads run in _incoming/ and move into the root when they finish. They're recorded in
the library database, so the queue survives a restart.

How many run at once adapts to their total speed: it starts at 2, and while downloads wait
it tries one more, keeping it only if the total speed (averaged over 30 seconds) rises by at
least 15%; after a try that doesn't pay, it waits 5 minutes before the next. -j (default 4)
is the most it goes to; -j 1 runs one at a time. A cap on the total speed, in MB/s, set on
the Downloads page or with -m (kept in the config folder's config.json; -m 0 runs without
one), fixes the count instead, at one download per 2 MB/s of the cap (at least 1, at most
-j), each with an equal share. Changing the cap restarts the running downloads; they resume
where they were, and any beyond the new count wait in the queue until a slot frees.

The page's Library tab browses what the database knows — search, people, collection and
resolution filters, the duplicates, badly named files and the review queue — with a
thumbnail for each video (a few frames from across it on hover), made ahead in the background
(see FINGERPRINTS), and lets you play it, show it in Finder, rename it (moving it into
its new collection's folder; its history follows) or move it to the Trash. The Review tab
shows each file parked in _review/ next to the library copy it was compared with: keep the
new one (the library's goes to the Trash), keep the library's, or rename the new one to keep
both. A kept file goes back to the root, and the pipeline files it.

The page also shows the pipeline: the file being encoded (preset, encoder, progress, time
left), what's next, and what happened to recent files. Pause stops after the current file;
Stop now also stops its encode, leaving the file in the root as it was. While anything
downloads or encodes, the Mac is kept from idle-sleeping (caffeinate); Settings
can keep its screen on too while anything downloads. If the library's disk
is unplugged, clipvault waits — nothing is synced, so nothing is marked missing — until it's back.
With the database on the Mac it also starts without the disk: the page, -l (and its filters),
-D and -r answer from the database, and the pipeline waits; -n, -O, -A, -s and -I need the disk.

One clipvault runs per library (it takes the library's lock). A second one started on the same library (other than -n, -r,
-l or -D, which only read) stops and says where the first one's page is. clipvaults on
different libraries run side by side — when the port is taken, the page moves to the next
free one, with a warning.

With the database on the Mac, a library can also have a download folder on the Mac (Settings →
Storage on the page): while its disk is away, downloads go there instead, and are encoded
there one at a time (under the same pause, -H and -L; a likely downgrade is left as it is).
They wait recorded in the database until "Move into library" on the page moves them into
ROOT, to be sorted (and encoded, if they weren't). Without such a folder, downloads wait for
the disk. While the disk is there, downloads go straight into ROOT.

LOGIN AND OTHER DEVICES

The web page asks for a password, on the Mac too. Set it with -k (asked twice, stored as a
scrypt hash in the config folder: ~/Library/Application Support/clipvault, or
CLIPVAULT_CONFIG_DIR); until there is one, the page won't start. A login lasts 30 days from
its last use, and setting a new password logs every device out. After five wrong passwords,
each further one makes the next attempt wait longer, up to five minutes.

The page listens on 127.0.0.1 only. Other devices reach it through Tailscale:
`tailscale serve --bg 8642` publishes it at https://<mac>.<tailnet>.ts.net, and -E (or
CLIPVAULT_HOSTS, or "hosts" in the config folder's config.json) tells clipvault to answer to
that name. Requests from other websites are refused either way. Off the Mac, the Library's
Play becomes Download (the file streams to that device) and Show in Finder is hidden.

FINGERPRINTS

Every video also gets a content fingerprint: twelve frames from across it, each shrunk to a
tiny greyscale picture, which stays the same through re-encoding, resizing and renaming. One
ffmpeg pass per video makes it together with the thumbnail and the hover preview. While the
page is open this happens in the background, at low priority, for every video still missing
one (the Library tab shows how far it's got); -I does the whole library in one go and exits.
The images are cached with the database (.clipvault-cache/, or cache/ in the library's folder on
the Mac; roughly 0.1–0.3 MB a video) under the file's size
and modified time, so renaming or filing a video keeps them; images of videos that have gone
are deleted.

Fingerprints only compare videos of nearly the same length (within 2 seconds or 2%), and are
used two ways. A file with the same name as a library video but a different picture is never
swapped in for it: it's parked in _review/. And videos with the same picture but different
names are listed under Duplicates on the page and by -D — reported only, never moved; on the
page, "Keep both" hides a wrong match.

With -A FILE... (adopt), videos you already have in good shape join the library without
being encoded: each is moved into the root (from anywhere — another disk, a library folder)
and recorded as already compressed, then tagged, compared against the library's copies and
filed like any other arrival. If clipvault is running on the library, that happens on its next
poll; if not, right away. A name the root already has is refused, never overwritten.

Requires:
    HandBrakeCLI, ffprobe
    yt-dlp, aria2c (for downloads)
    addsub (optional — enables automatic subtitle merging when present)

Usage:
    clipvault /Volumes/Media/Library         # watch, poll every 30s, serve the web page
    clipvault -W                             # just the pipeline, no web page
    clipvault /Volumes/Media/Library -A ~/Desktop/clip.mp4   # add as is: tag and file, no encode
    clipvault -P 9000 -b                     # web page on port 9000, don't open a browser
    clipvault -m 5 -j 3                      # downloads: at most 5 MB/s in all, 3 at once
    clipvault -E mac.tailnet.ts.net          # also answer to the Mac's Tailscale name
    clipvault -k                             # set the web page's password
    clipvault -u                             # install the latest release (-u 0.1.0: that one)
    clipvault -V                             # show the installed version
    clipvault -O                             # process what's there, then exit
    clipvault -n                             # dry run: show what would happen
    clipvault -r                             # report sub-1080p files and the review queue
    clipvault -l                             # list every video in the library, alphabetically
    clipvault -l library.txt                 # write that list to library.txt instead
    clipvault -a alice                       # everything with Alice in it
    clipvault -R 720p -c Lakes               # filters combine: 720p videos in Lakes
    clipvault -T Restored                    # by [tag]
    clipvault -U                             # files not named People - Title - Collection
    clipvault -D                             # videos the library holds more than once
    clipvault -I                             # make every preview and fingerprint now
    clipvault -H 01:00-07:00 -L 4            # only encode off-hours, and back off under load
    clipvault -S                             # don't scan for or merge subtitle files
    clipvault -s                             # merge waiting subtitles only, then exit
"""

from __future__ import annotations

import argparse
import math
import os
import shutil
import sqlite3
import subprocess
import sys
import threading
import time
import webbrowser
from collections.abc import Callable, Iterator
from contextlib import contextmanager, nullcontext
from dataclasses import dataclass, replace
from pathlib import Path, PurePosixPath

from rich import box
from rich.console import Group
from rich.live import Live
from rich.markup import escape
from rich.panel import Panel
from rich.progress import (
    BarColumn,
    Progress,
    TaskID,
    TaskProgressColumn,
    TextColumn,
    TimeElapsedColumn,
    TimeRemainingColumn,
)
from rich.table import Table
from toolboxcli._common import ffprobe as ffprobe_common
from toolboxcli._common.confirm import confirm
from toolboxcli._common.console import console, die, info, ok, warn
from toolboxcli._common.handbrake import (
    available_encoders,
    load_preset,
    read_preset_settings,
    transcode,
    wait_stable,
)
from toolboxcli._common.humanize import human_size as fmt_size
from toolboxcli._common.progress import bar as progress_bar
from toolboxcli._common.tooling import detached_kwargs, require_tool
from toolboxcli._common.trash import move_to_trash

from clipvault import away, backup, config, core, index, update
from clipvault.auth import Auth
from clipvault.db import (
    DUPLICATE_WHY,
    IGNORE_FILE,
    INCOMING_DIR,
    REVIEW_DIR,
    Download,
    LibraryDB,
    Video,
    is_ignored,
)
from clipvault.downloads import DownloadManager, move_file
from clipvault.instance import LibraryBusy, LibraryLock
from clipvault.library import Library
from clipvault.server import (
    DEFAULT_PORT,
    PORT_TRIES,
    ClipvaultServer,
    app_dir,
    bind_server,
    port_busy,
)
from clipvault.status import KeepAwake, MergeJob, PipelineStatus
from clipvault.store import DiskState, LibraryStore, StoreError

VIDEO_EXTS = core.VIDEO_EXTS


def env_setting(name: str) -> str | None:
    """CLIPVAULT_<name> from the environment; empty counts as unset."""
    return os.environ.get(f"CLIPVAULT_{name}") or None

# Statuses meaning "this file is already compressed": clipvault wrote it, or recorded it
# as compressed (a sync of the library's folders).
DONE_STATUSES = {"sorted", "compressed", "awaiting_trip", "skipped", "review"}


# ── Library database ──────────────────────────────────────────────────

def rel_path(root: Path, path: Path) -> str:
    """The database's key for a file: root-relative and '/'-separated on every platform."""
    return path.relative_to(root).as_posix()


def record(db: LibraryDB, root: Path, path: Path, status: str, **fields: object) -> None:
    """Write the row for the file now at *path*, reading its size and mtime from disk — the
    pair a later hand rename is recognised by."""
    try:
        st = path.stat()
        size, mtime = st.st_size, st.st_mtime
    except OSError:
        size, mtime = 0, 0.0
    db.upsert(Video(path=rel_path(root, path), status=status, size=size, mtime=mtime,
                    **fields))  # pyright: ignore[reportArgumentType]


def forget(db: LibraryDB, root: Path, *paths: Path) -> None:
    """Drop the rows of files that no longer exist under these names (renamed by the
    pipeline, or replaced by an encode with a different extension)."""
    for path in paths:
        if not path.exists():
            db.remove(rel_path(root, path))


def _skip_incoming(root: Path, dirpath: str, dirnames: list[str],
                   ignored: list[Path] | None = None) -> None:
    """Prune what isn't part of the library from an os.walk of the root: _incoming/
    (downloads still being written) and any folder holding a .clipvault-ignore file. Pruned
    ignored folders are appended to *ignored*, when given."""
    if INCOMING_DIR in dirnames and Path(dirpath) == root:
        dirnames.remove(INCOMING_DIR)
    for d in list(dirnames):
        if is_ignored(Path(dirpath) / d):
            dirnames.remove(d)
            if ignored is not None:
                ignored.append(Path(dirpath) / d)


def library_files(root: Path, ignored: list[Path] | None = None) -> dict[str, os.stat_result]:
    """Every video under *root*, _review/ included and _incoming/ and ignored folders not,
    keyed by rel_path. The ignored folders found are appended to *ignored*, when given."""
    found: dict[str, os.stat_result] = {}
    for dirpath, dirnames, filenames in os.walk(root):
        _skip_incoming(root, dirpath, dirnames, ignored)
        for name in filenames:
            path = Path(dirpath) / name
            if _is_video(path):
                found[rel_path(root, path)] = path.stat()
    return found


def ignored_videos(folders: list[Path]) -> list[os.stat_result]:
    """Size and mtime of every video in the ignored folders — only to recognise a recorded
    file that was moved into one, whose row is then dropped rather than marked missing."""
    stats: list[os.stat_result] = []
    for folder in folders:
        for dirpath, _dirnames, filenames in os.walk(folder):
            for name in filenames:
                path = Path(dirpath) / name
                if _is_video(path):
                    stats.append(path.stat())
    return stats


def sync_library(root: Path, db: LibraryDB) -> None:
    """Bring the database in line with what's on disk, before each poll.

    - A file at a new path with the exact size and mtime of a row whose file is gone was
      renamed or moved by hand: its row (and so its history) follows it, so it's never
      mistaken for a new video and re-encoded.
    - A file in a folder (or _review/) that the database doesn't know is recorded as it is:
      clipvault never touches subfolders, so whatever is there is already compressed.
    - A file in the root it doesn't know is left alone: that's new input for the pipeline.
    - A row whose file has gone, and wasn't found elsewhere, is marked missing.
    - A known file whose size or mtime changed (e.g. the library was copied to a disk with
      coarser timestamps) has them refreshed, so the rename match above keeps working.
    - A row in a folder marked with .clipvault-ignore, or whose file was moved into one, is
      dropped: that folder isn't part of the library.
    """
    ignored: list[Path] = []
    on_disk = library_files(root, ignored)
    known = {v.path: v for v in db.all(include_missing=True)}
    gone = [v for path, v in known.items() if path not in on_disk]

    if ignored:
        prefixes = tuple(f"{rel_path(root, f)}/" for f in ignored)
        hidden = [(s.st_size, s.st_mtime) for s in ignored_videos(ignored)]
        for row in list(gone):
            moved_in = any(row.size == size and abs(row.mtime - mtime) < 0.001
                           for size, mtime in hidden)
            if row.path.startswith(prefixes) or moved_in:
                gone.remove(row)
                db.remove(row.path)
                db.log_event(row.path, "ignored", "in a folder marked .clipvault-ignore")

    unknown_in_folders: list[str] = []
    for path in sorted(p for p in on_disk if p not in known):
        st = on_disk[path]
        match = next((v for v in gone if v.size == st.st_size
                      and abs(v.mtime - st.st_mtime) < 0.001), None)
        if match is not None:
            gone.remove(match)
            db.move(match.path, path)
            db.log_event(path, "renamed", f"from {match.path}")
        elif "/" in path:
            unknown_in_folders.append(path)

    for path, st in on_disk.items():
        row = known.get(path)
        if row is None:
            continue
        # Keep the stored size + mtime true to the disk, or the next hand rename can't be
        # matched: copying a library to another filesystem changes mtimes (HFS+ keeps whole
        # seconds, exFAT 10 ms), and nothing else re-reads a file clipvault doesn't touch.
        changed = row.size != st.st_size or abs(row.mtime - st.st_mtime) >= 0.001
        if changed:
            if row.size != st.st_size:
                row.fingerprint = ""     # a different file now; a copy only moves the mtime
            row.size, row.mtime = st.st_size, st.st_mtime
        if row.status == "missing":
            row.status = "sorted" if "/" in path else "compressed"
            db.log_event(path, "reappeared")
        elif not changed:
            continue
        db.upsert(row)

    for row in gone:
        if row.status != "missing":
            row.status = "missing"
            db.upsert(row)
            db.log_event(row.path, "missing")

    db.prune_people()   # people only a renamed-away name had mentioned

    if not unknown_in_folders:
        return
    with progress_bar() as progress:
        task = progress.add_task("Recording library files", total=len(unknown_in_folders))
        for path in unknown_in_folders:
            probed = probe(root / path)
            height, duration, depth, has_sub = probed or (0, 0.0, 8, False)
            status = "review" if path.startswith(f"{REVIEW_DIR}/") else "sorted"
            record(db, root, root / path, status, height=height, duration=duration,
                   bit_depth=depth, has_sub=has_sub, source_height=height)
            db.log_event(path, "found")
            progress.advance(task)
    info(f"Recorded {len(unknown_in_folders)} file(s) already in the library's folders")


# ── Batch progress display ────────────────────────────────────────────

# How each result status reads in the overall tally, in display order. dry-run is left out:
# every row of a dry run has it, so counting it says nothing.
_TALLY = (
    ("sorted", "[green]✓ {n} done[/]"),
    ("review", "[yellow]{n} to review[/]"),
    ("skipped", "[dim]{n} skipped[/]"),
    ("failed", "[red]✗ {n} failed[/]"),
)


class BatchDisplay:
    """The live display for one poll's batch: the current file's encode bar on top and an
    overall bar pinned beneath it — files done, files left, a tally of outcomes, elapsed
    time and an ETA. Messages printed while it's up scroll above both bars.

    Two Progress instances share one Live rather than living in one Progress, because a
    Progress lists tasks in creation order: per-file tasks come and go, so in a single
    Progress the overall bar could only ever sit at the top.
    """

    def __init__(self, total: int, status: PipelineStatus | None = None) -> None:
        self.total = total
        self.status = status or PipelineStatus()
        self.done = 0
        self.counts: dict[str, int] = {}
        self.files = progress_bar()
        self.overall = Progress(
            TextColumn("{task.description}"),
            BarColumn(),
            TaskProgressColumn(),
            TextColumn("•"),
            TimeElapsedColumn(),
            TextColumn("• ETA"),
            TimeRemainingColumn(),
            console=console,
        )
        self.overall_task = self.overall.add_task(self._describe(), total=total)
        self.live = Live(Group(self.files, self.overall), console=console, refresh_per_second=4)

    def __enter__(self) -> BatchDisplay:
        self.live.__enter__()
        return self

    def __exit__(self, *exc) -> None:
        self.live.__exit__(*exc)

    def _describe(self) -> str:
        left = self.total - self.done
        text = f"[bold]Overall[/] {self.done}/{self.total} · {left} left"
        tally = [label.format(n=self.counts[status])
                 for status, label in _TALLY if self.counts.get(status)]
        return text + (f"  {'  '.join(tally)}" if tally else "")

    def encode_task(self, description: str) -> tuple[_EncodeProgress, TaskID]:
        """A (progress, task_id) pair to hand to transcode(). Its percentage updates the
        file's own bar and move the overall bar along with it, so the ETA reflects work
        inside a long encode rather than only jumping once per finished file."""
        task_id = self.files.add_task(description, total=100)
        return _EncodeProgress(self, task_id), task_id

    def end_encode(self, task_id: TaskID) -> None:
        self.files.remove_task(task_id)

    def file_fraction(self, fraction: float) -> None:
        self.overall.update(self.overall_task, completed=self.done + min(max(fraction, 0.0), 1.0))

    def finish(self, result: dict) -> None:
        self.done += 1
        status = result.get("status", "")
        self.counts[status] = self.counts.get(status, 0) + 1
        self.overall.update(self.overall_task, completed=self.done, description=self._describe())


class _EncodeProgress:
    """Stands in for the Progress that transcode() reports to — it only ever calls
    `update(task_id, completed=pct)` — and forwards each percentage to the batch too."""

    def __init__(self, display: BatchDisplay, task_id: TaskID) -> None:
        self.display = display
        self.task_id = task_id

    def update(self, task_id: TaskID, completed: float) -> None:
        self.display.files.update(task_id, completed=completed)
        self.display.file_fraction(completed / 100)
        self.display.status.progress(completed)


# ── Probing ───────────────────────────────────────────────────────────

def probe(path: Path) -> tuple[int, float, int, bool] | None:
    """Return (height, duration_seconds, bit_depth, has_subtitle), or None if ffprobe can't
    read it. Subtitle presence is measured from the real streams rather than trusted from the
    filename, the same way resolution and bit depth are."""
    payload = ffprobe_common.probe(path)
    if payload is None:
        return None

    streams = payload.get("streams", [])
    video = next((s for s in streams if s.get("codec_type") == "video"), None)
    if video is None or "height" not in video:
        return None

    try:
        duration = float(payload.get("format", {}).get("duration", 0) or 0)
    except (TypeError, ValueError):
        duration = 0.0

    depth = ffprobe_common.bit_depth(video.get("pix_fmt", ""), video.get("bits_per_raw_sample"))
    has_sub = any(s.get("codec_type") == "subtitle" for s in streams)
    return int(video["height"]), duration, depth, has_sub


# ── Filesystem helpers ────────────────────────────────────────────────

def _is_video(f: Path) -> bool:
    if f.name.startswith(".") or not f.is_file():
        return False
    if f.suffix.lower() in (".tmp", ".processing"):
        return False
    return f.suffix.lower() in VIDEO_EXTS


def scan(root: Path):
    """Video files directly in *root* — never subfolders, so trip folders and any
    staging folder you keep by hand are left alone."""
    return (f for f in sorted(root.iterdir()) if _is_video(f))


SUB_EXTS = {".srt", ".ass", ".ssa", ".vtt", ".sub"}


def scan_subs(root: Path):
    """Subtitle files directly in *root* — same root-only, dotfile-skipping convention as
    scan(), so a subtitle only needs to be dropped where videos already are."""
    for f in sorted(root.iterdir()):
        if f.name.startswith(".") or not f.is_file():
            continue
        if f.suffix.lower() in SUB_EXTS:
            yield f


def all_videos(root: Path) -> list[Path]:
    """Every video file anywhere under *root* — root itself plus every trip folder, _review/
    and _incoming/ excluded — so a subtitle dropped in after its video has already been sorted
    can still find it, wherever it currently lives."""
    found = []
    for dirpath, dirnames, filenames in os.walk(root):
        _skip_incoming(root, dirpath, dirnames)
        if REVIEW_DIR in dirnames:
            dirnames.remove(REVIEW_DIR)
        for name in filenames:
            p = Path(dirpath) / name
            if _is_video(p):
                found.append(p)
    return found


IGNORED_DESTINATION = "collection folder ignored"


def find_folder(base: Path, name: str) -> Path | None:
    """Case-insensitive recursive search for a folder called *name*."""
    name_lower = name.lower()
    for dirpath, dirnames, _files in os.walk(base):
        _skip_incoming(base, dirpath, dirnames)   # never file into an ignored folder
        if REVIEW_DIR in dirnames:
            dirnames.remove(REVIEW_DIR)
        for d in dirnames:
            if d.lower() == name_lower:
                return Path(dirpath) / d
    return None


def recover_interrupted(root: Path) -> list[str]:
    """Undo a half-finished run: restore *.processing sources, drop *.tmp outputs.

    A daemon that gets killed mid-encode must come back without losing a source file.
    """
    recovered = []
    for f in sorted(root.iterdir()):
        if f.suffix.lower() == ".processing" and f.is_file():
            original = f.parent / f.stem
            try:
                f.rename(original)
                recovered.append(original.name)
            except OSError as exc:
                warn(f"Could not restore {f.name}: {exc}")
    for tmp in sorted(root.glob("*.tmp")):
        try:
            tmp.unlink()
        except OSError:
            pass
    if recovered:
        warn(f"Recovered {len(recovered)} interrupted file(s): {', '.join(recovered)}")
    return recovered


def _restore(src_processing: Path, video: Path, tmp: Path) -> None:
    """Undo an encode that won't finish: drop its partial output, give the source its name
    back. Best effort — recover_interrupted() does the same on the next start."""
    try:
        if tmp.exists():
            tmp.unlink()
        src_processing.rename(video)
    except OSError:
        pass


def unique_path(path: Path) -> Path:
    """A non-colliding variant of *path*, so parking a file never overwrites one."""
    if not path.exists():
        return path
    for n in range(2, 1000):
        candidate = path.with_name(f"{path.stem} ({n}){path.suffix}")
        if not candidate.exists():
            return candidate
    return path.with_name(f"{path.stem} ({int(time.time())}){path.suffix}")


# ── Throttles ─────────────────────────────────────────────────────────

def load_ok(max_load: float | None) -> bool:
    """False when the machine is too busy to start another encode.

    This is the throttle that actually protects a live Jellyfin stream, because it reacts
    to real contention rather than guessing at a quiet hour.
    """
    if max_load is None:
        return True
    try:
        return os.getloadavg()[0] <= max_load
    except OSError:
        return True


# ── Encoder setup ─────────────────────────────────────────────────────

class EncoderPlan:
    """Which backend to use, and the HandBrake args that select it per preset."""

    def __init__(self, backend, auto_selected: bool, quality_override, presets: dict,
                 available: set, bit_depth_pref: str):
        self.backend = backend
        self.auto_selected = auto_selected
        self.quality_override = quality_override
        self._presets = presets   # preset stem -> (encoder, quality)
        self.available = available
        self.bit_depth_pref = bit_depth_pref

    def wants_10bit(self, source_depth: int) -> bool:
        return core.want_10bit(self.bit_depth_pref, source_depth)

    def has_10bit(self, backend=None) -> bool:
        backend = backend or self.backend
        return bool(backend.encoder_10bit) and backend.encoder_10bit in self.available

    def args_for(self, preset_stem: str, force_cpu: bool = False,
                 ten_bit: bool = False) -> list[str]:
        encoder, cq = self._presets[preset_stem]
        backend = core.BACKENDS["cpu"] if force_cpu else self.backend
        return core.encoder_args(
            backend, encoder, cq, self.quality_override,
            ten_bit=ten_bit, available=self.available,
        )


def build_encoder_plan(args, preset_stems: list[str]) -> EncoderPlan:
    presets = {}
    for stem in preset_stems:
        settings = read_preset_settings(stem)
        presets[stem] = (
            settings.get("VideoEncoder", ""),
            float(settings.get("VideoQualitySlider", 22)),
        )

    # Every preset is authored against the same encoder; the first is representative.
    preset_encoder = presets[preset_stems[0]][0]

    preference = args.gpu or env_setting("GPU") or "auto"
    if preference not in core.GPU_CHOICES:
        die(f"Unknown --gpu value: {preference} (choose from {', '.join(core.GPU_CHOICES)})")

    available = available_encoders()
    if not available:
        warn("Could not read HandBrake's encoder list — assuming the preset's own encoder works")
        available = {preset_encoder}

    backend, auto_selected = core.select_backend(
        preference, available, preset_encoder,
    )
    if backend is None:
        die(
            f"No usable encoder: '{preference}' is not available in this HandBrake build. "
            f"Available: {', '.join(sorted(available)) or 'none'}"
        )

    return EncoderPlan(backend, auto_selected, args.quality, presets,
                       available, args.bit_depth)


# ── Per-file pipeline ─────────────────────────────────────────────────

MAX_FAILURES = 3


def should_process(video: Path, root: Path, db: LibraryDB) -> bool:
    """Whether a file in the root is worth another pass.

    Everything in the root is a candidate — a known file that is still here means you moved
    it back to be re-filed. Only three things are skipped, all to stop a long-running watcher
    spinning on the same file every interval.
    """
    row = db.get(rel_path(root, video))
    if row is None:
        return True
    if row.status == "awaiting_trip" and not core.parse_stem(video.stem).trip:
        return False   # nothing changed since we last warned about it
    if row.status == "failed" and row.failures >= MAX_FAILURES:
        return False   # give up rather than retry a broken file forever
    if row.status == "skipped" and row.reason in ("destination exists", IGNORED_DESTINATION):
        # Stays in the root until you move or rename something, and re-encoding it on
        # every poll in the meantime would burn the GPU indefinitely. -F retries it.
        return False
    return True


def already_done(row: Video | None, src_depth: int, bit_depth_pref: str) -> bool:
    """True when this exact file is already compressed and only needs sorting.

    "This exact file" is what the database knows by path — kept true across hand renames and
    moves by sync_library() — so a file you staged in a folder and moved back to the root is
    never re-encoded, whatever its name says. The one exception is a forced -B whose depth
    the file doesn't have: asking for 8-bit re-encodes a 10-bit file, and vice versa.
    """
    if row is None or row.status not in DONE_STATUSES:
        return False
    if bit_depth_pref == "8":
        return src_depth <= 8
    if bit_depth_pref == "10":
        return src_depth > 8
    return True


def plan_destination(root: Path, stem: str) -> tuple[str, Path | None]:
    """Return (trip, existing_folder_or_None) for a tagged stem."""
    trip = core.parse_stem(stem).trip
    if not trip:
        return "", None
    return trip, find_folder(root, trip)


def resolve_duplicate(root: Path, db: LibraryDB, video: Path, height: int, duration: float,
                      policy: str, fingerprint: str = "") -> tuple[str | None, Video | None]:
    """Compare *video* with the library's copy of the same video, wherever it's filed.

    "The same video" is the same set of people, title and collection, whatever their order,
    case or tags (core.parse_name). Copies parked in _review/ are a decision still waiting on
    you, so they're never compared against. Returns (verdict, existing) — both None when
    there's no copy.

    When both files have a content fingerprint and it says the pictures differ, the verdict
    is core.DIFFERENT whatever the resolution and length say: two videos that only share a
    name are never left to replace each other.
    """
    copies = [
        c for c in db.same_video(video.stem, exclude_path=rel_path(root, video))
        if c.status != "review" and (root / c.path).is_file()
    ]
    if not copies:
        return None, None
    existing = min(copies, key=lambda c: (c.status != "sorted", c.path))

    # A 1440p and a 1080p source both come out of hw-1080 at 1080p, so where the database
    # remembers what the existing file started as, that beats its current height.
    old_height = existing.source_height or existing.height
    old_duration = existing.duration
    if not old_height or not old_duration:
        probed = probe(root / existing.path)
        if probed is None:
            return core.AMBIGUOUS, existing
        old_height = old_height or probed[0]
        old_duration = old_duration or probed[1]

    if core.same_content(fingerprint, duration, existing.fingerprint, old_duration) is False:
        return core.DIFFERENT, existing
    verdict = core.duplicate_verdict(height, duration, old_height, old_duration)
    if policy == "review" and verdict != core.DOWNGRADE:
        return core.AMBIGUOUS, existing
    return verdict, existing


def lookalikes(db: LibraryDB, fingerprint: str, duration: float,
               exclude: str) -> list[Video]:
    """Library videos whose fingerprints say they're the same as this one — whatever
    they're called. Reported, never acted on: a name says who and what a video is, and a
    picture match can't, so these are left for you to settle in the Duplicates view."""
    if not fingerprint:
        return []
    return [v for v in db.all() if v.path != exclude and v.fingerprint
            and v.status not in ("failed", "missing")
            and core.same_content(fingerprint, duration, v.fingerprint, v.duration)]


def park_for_review(root: Path, video: Path, reason: str) -> Path:
    review = root / REVIEW_DIR
    review.mkdir(exist_ok=True)
    dest = unique_path(review / video.name)
    shutil.move(str(video), str(dest))
    warn(f"{video.name} → {REVIEW_DIR}/ ({reason})")
    return dest


def process(video: Path, root: Path, db: LibraryDB, plan: EncoderPlan | None, args,
            display: BatchDisplay) -> dict:
    """Optimise, tag and sort one file. Returns a result row for the summary table."""
    name = video.name

    probed = probe(video)
    if probed is None:
        warn(f"Skipping (ffprobe could not read it): {name}")
        return {"file": name, "status": "skipped", "reason": "unreadable"}
    src_height, src_duration, src_depth, src_has_sub = probed

    row = db.get(rel_path(root, video))
    # What the picture looks like, for telling same-named videos apart and spotting the same
    # video under another name. One ffmpeg pass; the encode doesn't change it.
    fingerprint = (row.fingerprint if row is not None and row.fingerprint
                   else index.render(video, src_duration))
    # A file the database knows as compressed is only tagged, deduplicated and sorted. -F
    # forces an encode anyway.
    skip_encode = not args.force and already_done(row, src_depth, args.bit_depth)

    # 10-bit tracks the source by default, so HDR and 10-bit grades aren't flattened to
    # 8-bit — but a backend without a 10-bit encoder quietly stays 8-bit rather than
    # jumping to different hardware, so say when that happens.
    if plan is None:
        ten_bit = src_depth > 8          # no encoder to consult; display only
    else:
        ten_bit = plan.wants_10bit(src_depth)
        if ten_bit and not plan.has_10bit():
            if not skip_encode:   # nothing will be encoded, so nothing to warn about
                warn(
                    f"{name}: {src_depth}-bit source but {plan.backend.name} has no 10-bit "
                    f"encoder here — encoding 8-bit"
                )
            ten_bit = False
    target_depth = 10 if ten_bit else 8

    # A file that isn't encoded keeps its own depth, so its tag must describe that — the
    # same depth _finish() retags it with.
    tagged_stem = core.apply_tags(
        video.stem, src_height, src_depth if skip_encode else target_depth, src_has_sub,
    )
    trip, dest_folder = plan_destination(root, tagged_stem)

    # Pre-flight: reject a clear downgrade before spending an hour encoding it.
    verdict, existing = resolve_duplicate(
        root, db, video, src_height, src_duration, args.on_duplicate, fingerprint,
    )
    if verdict == core.DOWNGRADE and existing is not None and args.on_duplicate != "ignore":
        if args.dry_run:
            info(f"{name}: downgrade of {existing.path} — would park in {REVIEW_DIR}/")
        else:
            parked = park_for_review(root, video, f"downgrade of {existing.path}")
            # The parked file keeps a "done" status if it was already compressed, so moving
            # it back out of _review/ later doesn't re-encode it.
            record(db, root, parked, "review", reason="downgrade",
                   compared_with=existing.path, height=src_height, bit_depth=src_depth,
                   has_sub=src_has_sub, duration=src_duration, source_height=src_height,
                   fingerprint=fingerprint)
            forget(db, root, video)
            db.log_event(rel_path(root, parked), "parked", f"downgrade of {existing.path}")
            return {"file": name, "status": "review", "reason": "downgrade",
                    "path": rel_path(root, parked)}
        return {"file": name, "status": "review", "reason": "downgrade"}

    preset_stem = core.select_preset(src_height, args.preset_1080, args.preset_720)

    if args.dry_run:
        if not trip:
            dest_desc = "(stays in root — no trip field)"
        elif dest_folder is not None:
            # Show the folder that was actually matched, so a case-insensitive hit on an
            # existing folder is distinguishable from creating a near-duplicate of it.
            dest_desc = f"{dest_folder.relative_to(root)}/  [dim](existing)[/]"
        else:
            dest_desc = f"{trip}/  [yellow](would be created)[/]"
        extra = f"  [{verdict} vs {existing.path}]" if verdict and existing else ""
        depth_note = (
            f", {src_depth}-bit source, encoder not checked"
            if plan is None
            else f", {src_depth}-bit → {'10' if ten_bit else '8'}-bit"
        )
        action = (
            "already optimised — sort only"
            if skip_encode
            else f"{preset_stem}  ({core.resolution_label(src_height)} source{depth_note})"
        )
        info(
            f"{name}\n"
            f"    encode   {action}\n"
            f"    rename   {tagged_stem}{'.mp4' if not skip_encode else video.suffix}\n"
            f"    move to  {dest_desc}{extra}"
        )
        return {"file": name, "status": "dry-run"}

    if skip_encode:
        info(f"{name}  [dim]already optimised — sorting only[/]")
        size = video.stat().st_size
        return _finish(video, video, root, db, plan, args, row,
                       size, size, src_height, src_height, src_duration,
                       src_depth, src_has_sub, encoded=False, fingerprint=fingerprint)

    # Past here the run encodes, and that requires HandBrake — plan is only unset for a dry
    # run on a machine without it, or for adopted files (-A), which are never encoded.
    assert plan is not None

    # ── Encode ────────────────────────────────────────────────────
    if not wait_stable(video):
        info(f"Skipping (still being written): {name}")
        return {"file": name, "status": "skipped", "reason": "still changing"}

    orig_size = video.stat().st_size
    src_processing = video.parent / f"{name}.processing"
    tmp = root / f"{tagged_stem}.mp4.tmp"

    try:
        video.rename(src_processing)
    except OSError:
        warn(f"Could not lock for processing: {name}")
        return {"file": name, "status": "failed", "original_size": orig_size}

    try:
        succeeded = encode(src_processing, tmp, name, orig_size, preset_stem, plan, ten_bit,
                           args, display)
    except KeyboardInterrupt:
        # Ctrl+C: transcode() has stopped HandBrake. Put the source back under its own
        # name now rather than leave it as .processing until the next start.
        _restore(src_processing, video, tmp)
        raise
    cancel = display.status.cancel

    if cancel.is_set():
        # Stopped from the web page: put the file back as it was, and don't count it as a
        # failure — it's encoded again once the pipeline is resumed.
        if tmp.exists():
            tmp.unlink()
        src_processing.rename(video)
        info(f"Stopped: {name}")
        return {"file": name, "status": "stopped"}

    if not succeeded or not tmp.exists():
        if tmp.exists():
            tmp.unlink()
        src_processing.rename(video)
        failures = (row.failures if row else 0) + 1
        warn(
            f"Transcode failed: {name}"
            + (f" — giving up after {failures} attempts" if failures >= MAX_FAILURES else "")
        )
        record(db, root, video, "failed", failures=failures, height=src_height,
               duration=src_duration, bit_depth=src_depth, has_sub=src_has_sub)
        db.log_event(rel_path(root, video), "failed", f"attempt {failures}")
        return {"file": name, "status": "failed", "original_size": orig_size}

    comp_size = tmp.stat().st_size
    pct = (1 - comp_size / orig_size) * 100 if orig_size else 0

    if comp_size < orig_size:
        final = unique_path(root / f"{tagged_stem}.mp4")
        tmp.rename(final)
        move_to_trash(str(src_processing))
        console.print(
            f"  [green]✓[/] {name}  "
            f"[dim]{fmt_size(orig_size)} → {fmt_size(comp_size)} ({pct:+.1f}%)[/]"
        )
    else:
        # The original was already better than we can do — keep it, just retag it.
        tmp.unlink()
        src_processing.rename(video)
        final = video
        wanted = video.with_name(f"{tagged_stem}{video.suffix}")
        if wanted != video:
            final = unique_path(wanted)
            video.rename(final)
        comp_size = orig_size
        console.print(f"  [yellow]≈[/] {name}  [dim]original kept ({pct:+.1f}%)[/]")

    # ── Re-probe, since the encode decides the real resolution ────
    reprobed = probe(final)
    out_height, out_duration = reprobed[:2] if reprobed else (src_height, src_duration)
    out_depth = reprobed[2] if reprobed else src_depth
    out_has_sub = reprobed[3] if reprobed else src_has_sub

    return _finish(video, final, root, db, plan, args, row,
                   orig_size, comp_size, src_height, out_height, out_duration,
                   out_depth, out_has_sub, encoded=True, fingerprint=fingerprint)


def encode(src: Path, out: Path, name: str, size: int, preset_stem: str, plan: EncoderPlan,
           ten_bit: bool, args, display: BatchDisplay) -> bool:
    """HandBrake *src* into *out* with *preset_stem* on the plan's backend: whether *out* holds a
    finished encode. Stop now (display.status.cancel, set) also answers False; Ctrl+C is
    raised once HandBrake has stopped, for the caller to put its files back. *name* and *size*
    are for the progress line. Shared by the root's files (process) and downloads encoded in
    the Mac download folder while the disk is away (encode_away)."""
    preset_file, preset_label = load_preset(preset_stem)
    progress, task = display.encode_task(
        f"[cyan]{name}[/]  [dim]{fmt_size(size)} · {preset_stem}[/]"
    )
    cancel = display.status.cancel
    display.status.encoding(preset_stem, plan.backend.name)
    try:
        succeeded = transcode(
            src, out, preset_file, preset_label, progress, task,
            extra_args=plan.args_for(preset_stem, ten_bit=ten_bit),
            low_priority=not args.no_nice, cancel=cancel,
        )
        # An auto-selected backend that fails gets one CPU retry; an explicitly requested
        # one does not — the same rule _common/encoders.py follows.
        if (not succeeded and not cancel.is_set() and plan.auto_selected
                and plan.backend.name != "cpu"):
            warn(f"{plan.backend.name} encode failed for {name} — retrying on CPU")
            if out.exists():
                out.unlink()
            progress.update(task, completed=0)
            display.status.encoding(preset_stem, "cpu")
            succeeded = transcode(
                src, out, preset_file, preset_label, progress, task,
                extra_args=plan.args_for(preset_stem, force_cpu=True, ten_bit=ten_bit),
                low_priority=not args.no_nice, cancel=cancel,
            )
    finally:
        display.end_encode(task)
    return succeeded and not cancel.is_set()


def encode_download(dl: Download, downloads: DownloadManager, db: LibraryDB, plan: EncoderPlan,
                    args, display: BatchDisplay) -> dict:
    """Encode one download waiting in the Mac download folder, the library's disk away
    (away.py). A likely downgrade (by the database alone) is skipped; an encode that fails is
    left as it came. Either way the pipeline judges it once it's moved into the library.
    Returns a result row for the summary table."""
    assert dl.id is not None
    src = Path(dl.file)
    name = src.name
    probed = probe(src)
    if probed is None:
        downloads.set_encode(dl.id, "failed", "ffprobe couldn't read it")
        warn(f"Not encoded (ffprobe could not read it): {name}")
        return {"file": name, "status": "failed", "reason": "unreadable"}
    height, duration, depth, _ = probed
    fingerprint = index.render(src, duration)
    older = away.likely_downgrade(db, src.stem, height, duration, fingerprint, args.on_duplicate)
    if older is not None:
        downloads.set_encode(dl.id, "skipped", f"likely a downgrade of {older.path}",
                             source_height=height, fingerprint=fingerprint)
        info(f"{name}: likely a downgrade of {older.path} — not encoded; judged once it's moved in")
        return {"file": name, "status": "skipped", "reason": "likely downgrade"}
    if not wait_stable(src):
        info(f"Skipping (still being written): {name}")
        return {"file": name, "status": "skipped", "reason": "still changing"}

    ten_bit = plan.wants_10bit(depth) and plan.has_10bit()
    preset_stem = core.select_preset(height, args.preset_1080, args.preset_720)
    orig_size = src.stat().st_size
    out = away.partial_path(src)
    downloads.set_encode(dl.id, "encoding")
    try:
        succeeded = encode(src, out, name, orig_size, preset_stem, plan, ten_bit, args, display)
    except KeyboardInterrupt:
        out.unlink(missing_ok=True)
        downloads.set_encode(dl.id, "")
        raise
    if display.status.cancel.is_set():
        out.unlink(missing_ok=True)
        downloads.set_encode(dl.id, "")   # encoded again once the pipeline is resumed
        info(f"Stopped: {name}")
        return {"file": name, "status": "stopped"}
    if not succeeded or not out.exists():
        out.unlink(missing_ok=True)
        downloads.set_encode(dl.id, "failed", "HandBrake failed: it's encoded once it's moved in")
        warn(f"Encode failed: {name} — it's encoded once it's moved into the library")
        return {"file": name, "status": "failed", "original_size": orig_size}

    comp_size = out.stat().st_size
    final, encoded = away.keep_smaller(src, out)
    pct = (1 - comp_size / orig_size) * 100 if orig_size else 0
    if encoded:
        note = f"{fmt_size(orig_size)} → {fmt_size(comp_size)}"
        console.print(f"  [green]✓[/] {name}  [dim]{note} ({pct:+.1f}%), on this Mac[/]")
    else:
        comp_size = orig_size
        note = "original kept: the encode wasn't smaller"
        console.print(f"  [yellow]≈[/] {name}  [dim]original kept ({pct:+.1f}%)[/]")
    downloads.set_encode(dl.id, "encoded", note, file=final, source_height=height,
                         original_size=orig_size, backend=plan.backend.name,
                         fingerprint=fingerprint)
    return {"file": name, "status": "encoded", "original_size": orig_size,
            "compressed_size": comp_size}


def encode_away(downloads: DownloadManager, db: LibraryDB, plan: EncoderPlan, args,
                status: PipelineStatus, store: LibraryStore) -> list[dict]:
    """One batch of the downloads waiting in the Mac download folder, the library's disk
    away: encoded in the queue's order (which the page can change as it goes), until done,
    paused, or the disk is back (the encode under way finishes first). Returns the results."""
    todo = {Path(d.file).name: d for d in downloads.to_encode()}
    if not todo:
        return []
    if downloads.folder is not None:
        away.drop_partials(downloads.folder)
    console.print(f"[bold]Encoding {len(todo)} download(s) on this Mac while the disk is away[/]\n")
    results: list[dict] = []
    status.begin_batch(list(todo), detail="away")
    try:
        with BatchDisplay(len(todo), status) as display:
            while not status.paused and (name := status.next_file()) is not None:
                if store.disk_state() == "present":
                    break   # the disk is back: its own work comes first
                status.begin_file(name)
                result = encode_download(todo[name], downloads, db, plan, args, display)
                display.finish(result)
                status.end_file(result)
                results.append(result)
    finally:
        status.end_batch()
    show_summary(results)
    return results


def _finish(video: Path, final: Path, root: Path, db: LibraryDB, plan: EncoderPlan | None, args,
            row: Video | None, orig_size: int, comp_size: int, src_height: int,
            out_height: int, out_duration: float, out_depth: int = 8,
            has_sub: bool = False, encoded: bool = True, fingerprint: str = "") -> dict:
    """Retag to the measured resolution, resolve duplicates, sort, and record the result.

    Shared by the encode path and the already-done path so a file that comes back to the
    root reaches exactly the same destination as one that was just transcoded. A file that
    wasn't encoded here keeps what its row already knew about its origins (source height,
    original size, the backend that encoded it).
    """
    name = video.name

    retagged = core.apply_tags(final.stem, out_height, out_depth, has_sub)
    if retagged != final.stem:
        renamed = unique_path(final.with_name(f"{retagged}{final.suffix}"))
        final.rename(renamed)
        final = renamed

    fields: dict[str, object] = {
        "height": out_height,
        "bit_depth": out_depth,
        "has_sub": has_sub,
        "duration": out_duration,
        "source_height": src_height,
        "original_size": orig_size,
        "backend": plan.backend.name if encoded and plan is not None else "",
        # The source's: re-encoding doesn't change what the picture looks like.
        "fingerprint": fingerprint,
    }
    if not encoded and row is not None:
        fields.update(source_height=row.source_height or src_height,
                      original_size=row.original_size or orig_size, backend=row.backend)

    # ── Duplicate resolution, re-decided on the finished file ─────
    trip, dest_folder = plan_destination(root, final.stem)
    verdict, existing = resolve_duplicate(
        root, db, final, out_height, out_duration, args.on_duplicate, fingerprint,
    )
    if existing is None and args.on_duplicate != "ignore":
        # No copy by name; say so if one exists under another name.
        for other in lookalikes(db, fingerprint, out_duration, rel_path(root, video)):
            warn(f"{final.name} looks like the same video as {other.path} — "
                 "see Duplicates on the page, or -D")
            db.log_event(rel_path(root, final), "lookalike", other.path)

    if verdict and existing and not core.wins(verdict) and args.on_duplicate != "ignore":
        parked = park_for_review(root, final, f"{verdict} vs {existing.path}")
        record(db, root, parked, "review", reason=verdict, compared_with=existing.path,
               **fields)  # pyright: ignore[reportArgumentType]
        forget(db, root, video, final)
        db.log_event(rel_path(root, parked), "parked", f"{verdict} vs {existing.path}")
        return {"file": name, "status": "review", "reason": verdict,
                "path": rel_path(root, parked),
                "original_size": orig_size, "compressed_size": comp_size}

    # ── Sort ──────────────────────────────────────────────────────
    if not trip:
        if row is None or row.status != "awaiting_trip":
            warn(f"No trip field, leaving in root: {final.name}")
        record(db, root, final, "awaiting_trip", **fields)  # pyright: ignore[reportArgumentType]
        forget(db, root, video)
        return {"file": name, "status": "awaiting_trip", "path": rel_path(root, final),
                "original_size": orig_size, "compressed_size": comp_size}

    if dest_folder is None:
        if is_ignored(root / trip):
            # The collection's folder exists but is marked .clipvault-ignore (find_folder
            # skipped it): filing into it would put a library video among files that
            # aren't part of the library. It waits in the root instead.
            warn(f"{trip}/ is marked {IGNORE_FILE}, leaving in root: {final.name}")
            record(db, root, final, "skipped", reason=IGNORED_DESTINATION,
                   **fields)  # pyright: ignore[reportArgumentType]
            forget(db, root, video)
            return {"file": name, "status": "skipped", "reason": IGNORED_DESTINATION,
                    "path": rel_path(root, final),
                    "original_size": orig_size, "compressed_size": comp_size}
        dest_folder = root / trip
        dest_folder.mkdir(parents=True, exist_ok=True)

    replaced = ""
    if verdict and existing and core.wins(verdict):
        move_to_trash(str(root / existing.path))
        db.remove(existing.path)
        db.log_event(existing.path, "replaced", f"by {final.name} ({verdict})")
        ok(f"Replaced {existing.path} ({verdict})")
        replaced = existing.path

    dest = dest_folder / final.name
    if dest.exists():
        warn(f"Already exists, leaving in root: {dest}")
        record(db, root, final, "skipped", reason="destination exists", replaced=replaced,
               **fields)  # pyright: ignore[reportArgumentType]
        forget(db, root, video)
        return {"file": name, "status": "skipped", "reason": "destination exists",
                "path": rel_path(root, final),
                "original_size": orig_size, "compressed_size": comp_size}

    shutil.move(str(final), str(dest))
    ok(f"{final.name} → {trip}/")

    record(db, root, dest, "sorted", replaced=replaced,
           **fields)  # pyright: ignore[reportArgumentType]
    forget(db, root, video, final)
    db.log_event(rel_path(root, dest), "encoded" if encoded else "sorted",
                 f"from {name}" if name != dest.name else "")

    return {"file": name, "status": "sorted", "trip": trip, "path": rel_path(root, dest),
            "original_size": orig_size, "compressed_size": comp_size}


# ── Merging parts ────────────────────────────────────────────────────

def run_merge(root: Path, db: LibraryDB, job: MergeJob, status: PipelineStatus) -> None:
    """Join *job*'s parts with concatvid, which re-encodes only what doesn't match, checks
    the result's length against the parts and only then trashes them.

    The joined file is written to _incoming/merge-<id>/ (never scanned) and moved into the
    root only once its parts are gone — i.e. concatvid's check passed. There the pipeline
    files it: sorted only when the library has every part as done (DONE_STATUSES, as
    already_done() reads it; its row is recorded as compressed), encoded like any new
    arrival otherwise. A join that failed the check stays
    put, `unverified`, with the parts untouched, for the page to discard."""
    parts = [root / p for p in job.paths]
    if any(not p.is_file() for p in parts):
        status.update_merge(job, "failed", "a part was moved or removed while it waited")
        return
    rows = [db.get(p) for p in job.paths]
    # The same test the pipeline uses (already_done): a file the library has as done is
    # compressed, whether or not clipvault's own encoder made it — files found in folders
    # have no `backend`, and must not be encoded again.
    all_encoded = all(r is not None and r.status in DONE_STATUSES for r in rows)
    backend = next((r.backend for r in rows if r is not None and r.backend), "")

    staging = root / INCOMING_DIR / f"merge-{job.id}"
    staging.parent.mkdir(exist_ok=True)       # never parents=True: the root must exist
    staging.mkdir(exist_ok=True)
    out = staging / f"{job.stem}{job.ext}"
    status.update_merge(job, "running", f"joining {len(parts)} parts")
    info(f"Merging {len(parts)} parts → {out.name}")
    cmd = [sys.executable, "-m", "toolboxcli.concatvid.cli", *map(str, parts),
           "-o", str(out), "-y"]
    # UTF-8 output, read back as such, so the child's "→" survives the pipe.
    env = {**os.environ, "NO_COLOR": "1", "TERM": "dumb", "COLUMNS": "200",
           "PYTHONIOENCODING": "utf-8", "PYTHONUTF8": "1"}
    try:
        proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                text=True, encoding="utf-8", errors="replace", env=env,
                                **detached_kwargs())
    except OSError as exc:
        status.update_merge(job, "failed", f"couldn't run concatvid: {exc}")
        return

    def watch() -> None:                       # Stop now on the page ends the merge
        while proc.poll() is None:
            if status.cancel.wait(0.5) and proc.poll() is None:
                proc.terminate()
                return
    threading.Thread(target=watch, daemon=True).start()
    last = ""
    try:
        assert proc.stdout is not None
        for line in proc.stdout:
            text = line.strip()
            if text:
                last = text
                status.update_merge(job, detail=text[:200])
        proc.wait()
    except BaseException:
        proc.terminate()
        proc.wait()
        raise

    parts_gone = all(not p.exists() for p in parts)
    if out.is_file() and parts_gone:
        final = unique_path(root / out.name)
        out.rename(final)
        try:
            staging.rmdir()
        except OSError:
            pass
        for path in job.paths:
            db.remove(path)
            db.log_event(path, "merged", f"into {final.name}")
        if all_encoded:
            probed = probe(final)
            height, duration, depth, has_sub = probed or (0, 0.0, 8, False)
            record(db, root, final, "compressed", height=height, duration=duration,
                   bit_depth=depth, has_sub=has_sub, source_height=height, backend=backend)
        db.log_event(rel_path(root, final), "merged", f"from {len(parts)} parts")
        ok(f"Merged → {final.name}")
        status.update_merge(job, "done", f"→ {final.name}", rel_path(root, final))
        return
    if status.cancel.is_set():
        if out.is_file() and not parts_gone:
            out.unlink()
        try:
            staging.rmdir()
        except OSError:
            pass
        status.update_merge(job, "stopped", "stopped; the parts are untouched")
        return
    if out.is_file():
        warn(f"Merged {out.name}, but couldn't confirm it holds every part — parts kept")
        status.update_merge(job, "unverified",
                            "the joined file couldn't be confirmed to hold every part, so "
                            "the parts were kept", rel_path(root, out))
        return
    try:
        staging.rmdir()
    except OSError:
        pass
    warn(f"Merge failed: {last or f'concatvid exited {proc.returncode}'}")
    status.update_merge(job, "failed", last or f"concatvid exited {proc.returncode}")


# ── Indexing ─────────────────────────────────────────────────────────

def run_index(root: Path, db: LibraryDB, store: LibraryStore | None = None) -> None:
    """-I: make every video's thumbnail, filmstrip and fingerprint in one go — what the web
    page's background indexer does bit by bit — then drop the images of videos that are
    gone. Ctrl+C keeps what's done; the next run (or the page) carries on from there."""

    require_tool("ffmpeg")
    store = store or LibraryStore.for_root(root)
    library = Library(root, db, threading.RLock(), store=store)
    todo = [v for v in db.all() if index.needs(v, index.cached_names(store.cache_dir))]
    known = len(db.all())
    failed: list[str] = []
    runner = index.Runner()
    if not todo:
        ok(f"All {known} videos already have their previews and fingerprints")
    try:
        with progress_bar() if todo else nullcontext() as progress:
            task = progress.add_task("Preparing previews and fingerprints",
                                     total=len(todo)) if progress else None
            for video in todo:
                if not library.prepare(video, runner) and (root / video.path).is_file():
                    failed.append(video.path)
                if progress is not None and task is not None:
                    progress.advance(task)
    except KeyboardInterrupt:
        runner.stop()
        warn("Stopped — what's done is kept; run -I again (or open the page) to finish")
        return
    for path in failed:
        warn(f"ffmpeg couldn't read: {escape(path)}")
    removed, freed = index.prune_cache(store.cache_dir, db.all())
    if todo:
        ok(f"Prepared {len(todo) - len(failed)} of {len(todo)} videos")
    if removed:
        info(f"Removed {removed} cached image(s) of videos that are gone ({fmt_size(freed)})")
    info(f"Previews take {fmt_size(index.cache_size(store.cache_dir))} in {store.cache_dir} "
         f"for {known} videos")


# ── Adopting files by hand ───────────────────────────────────────────

def adopt(root: Path, db: LibraryDB, files: list[str], dry_run: bool = False) -> list[Path]:
    """Add videos to the library as they are: each is moved into the root, and its row says
    it's already compressed, so the pipeline tags, deduplicates and files it like any
    other arrival — but never encodes it (already_done()). Returns the root paths adopted.

    The row is written before the file moves: a clipvault already watching the library could
    otherwise poll in between and take the file for new input. If that poll does land in
    between, it marks the row missing, and the next one finds the file back, as compressed.
    A file clipvault already knows (in a folder, or in _review/) keeps its row and history.
    Nothing is overwritten: a name the root already has is refused.
    """
    adopted: list[Path] = []
    for arg in files:
        src = Path(arg).expanduser().resolve()
        if not src.is_file():
            warn(f"Not a file: {arg}")
            continue
        if src.suffix.lower() not in VIDEO_EXTS:
            warn(f"Not a video clipvault handles ({', '.join(sorted(VIDEO_EXTS))}): {arg}")
            continue
        dest = root / src.name
        in_root = src.parent == root
        if not in_root and dest.exists():
            warn(f"The library root already has a {src.name} — rename one of them first")
            continue
        if dry_run:
            info(f"Would add {src.name}" + ("" if in_root else f" (from {src.parent})")
                 + " — tagged and filed, not encoded")
            adopted.append(dest)
            continue

        st = src.stat()
        dest_rel = rel_path(root, dest)
        src_rel = rel_path(root, src) if src.is_relative_to(root) else None
        known = db.get(src_rel) if src_rel is not None else None
        before = None if known is None else replace(known)
        moved_row = known is not None and src_rel is not None and src_rel != dest_rel
        if moved_row:
            assert src_rel is not None
            db.move(src_rel, dest_rel)
        row = db.get(dest_rel) or Video(path=dest_rel)
        row.status, row.reason, row.failures, row.compared_with = "compressed", "", 0, ""
        row.size, row.mtime = st.st_size, st.st_mtime
        db.upsert(row)
        try:
            if not in_root:
                move_file(src, root)
        except OSError as exc:
            # Put the database back as it was.
            if before is not None:
                if moved_row:
                    db.move(dest_rel, before.path)
                db.upsert(before)
            else:
                db.remove(dest_rel)
            warn(f"Couldn't move {src.name} into the library: {exc}")
            continue
        # A move across disks may round the mtime; keep the pair a hand rename is matched by.
        st = dest.stat()
        if (row.size, row.mtime) != (st.st_size, st.st_mtime):
            row.size, row.mtime = st.st_size, st.st_mtime
            db.upsert(row)
        db.log_event(dest_rel, "adopted", "" if in_root else f"from {src}")
        ok(f"Added {src.name}" + ("" if in_root else f" (from {src.parent})"))
        adopted.append(dest)
    return adopted


def run_adopt(root: Path, args, store: LibraryStore | None = None) -> None:
    """-A: add the files, then file them now if no clipvault is running on the library, or
    leave them for the running one's next poll."""
    store = store or LibraryStore.for_root(root)
    try:
        db = LibraryDB.open(store, in_memory=args.dry_run)
    except (RuntimeError, OSError) as exc:
        die(f"Can't open the library database: {exc}")
    with db:
        adopted = adopt(root, db, args.adopt, args.dry_run)
        if not adopted:
            die("Nothing added")
        if args.dry_run:
            return
        try:
            lock = LibraryLock(store).acquire()
        except LibraryBusy:
            info("clipvault is running on this library — it tags and files "
                 f"{'it' if len(adopted) == 1 else 'them'} on its next poll")
            return
        except OSError as exc:
            warn(f"Can't lock the library ({exc}) — the next clipvault run files "
                 f"{'it' if len(adopted) == 1 else 'them'}")
            return
        try:
            require_tool("ffprobe", "part of ffmpeg")
            # Sorting only: never forced into an encode (there's no encoder plan here).
            sort_args = argparse.Namespace(**{**vars(args), "force": False,
                                              "bit_depth": "auto"})
            results = []
            with BatchDisplay(len(adopted)) as display:
                for video in adopted:
                    if not video.is_file():
                        continue
                    result = process(video, root, db, None, sort_args, display)
                    display.finish(result)
                    results.append(result)
            show_summary(results)
        finally:
            lock.release()


# ── Subtitle merging ─────────────────────────────────────────────────

def merge_subtitles(root: Path, db: LibraryDB, args) -> list[dict]:
    """Match waiting subtitle files to videos anywhere in the library and merge unambiguous
    1:1 pairs with addsub.

    Runs every poll after the encode/sort pass, so a subtitle dropped next to a brand-new
    video is picked up the moment that video is filed, and one dropped in for a video that's
    already sorted into a trip folder is picked up wherever it now lives.
    """
    subs = list(scan_subs(root))
    if not subs:
        return []

    videos = all_videos(root)
    matches, skipped = core.match_subtitles([v.stem for v in videos], [s.name for s in subs])

    for sub_name, reason in skipped.items():
        if reason == "no matching video":
            warn(f"{escape(sub_name)}: no matching video — leaving it alone")
        elif reason.startswith("matches"):
            names = [escape(n) for n in core.subtitle_candidates([v.stem for v in videos], sub_name)]
            shown = ", ".join(names[:3]) + (", …" if len(names) > 3 else "")
            warn(f"{escape(sub_name)}: ambiguous subtitle match ({reason}: {shown}) — leaving both alone")
        else:
            warn(f"{escape(sub_name)}: ambiguous subtitle match ({escape(reason)}) — leaving both alone")

    if not matches:
        return []

    video_by_stem = {v.stem: v for v in videos}
    sub_by_name = {s.name: s for s in subs}
    return [
        _merge_one(root, video_by_stem[video_stem], sub_by_name[sub_name], db, args)
        for sub_name, video_stem in matches.items()
    ]


def _merge_one(root: Path, video: Path, sub: Path, db: LibraryDB, args) -> dict:
    if args.dry_run:
        probed = probe(video)
        if probed is not None:
            height, _duration, depth, _has_sub = probed
            preview = core.apply_tags(video.stem, height, depth, True) + video.suffix
        else:
            preview = "(unreadable — merge would still be attempted)"
        info(f"{sub.name} → {video.name}\n    merge    would run addsub, then rename to {preview}")
        return {"file": sub.name, "status": "dry-run"}

    result = subprocess.run(["addsub", str(video), str(sub)])
    if result.returncode != 0:
        warn(f"addsub failed merging {sub.name} into {video.name}")
        return {"file": sub.name, "status": "failed"}

    probed = probe(video)
    if probed is None:
        warn(f"{video.name}: merged subtitle but ffprobe can't read the result")
        return {"file": sub.name, "status": "failed"}
    height, _duration, depth, has_sub = probed

    retagged = core.apply_tags(video.stem, height, depth, has_sub)
    final = video
    if retagged != video.stem:
        renamed = unique_path(video.with_name(f"{retagged}{video.suffix}"))
        video.rename(renamed)
        final = renamed

    # The merge rewrote the file, so its size and mtime changed too: update them along with
    # the path, or a later hand rename couldn't be matched back to this row. A video the
    # database has never seen (new input still in the root) gets no row invented for it.
    old_rel, new_rel = rel_path(root, video), rel_path(root, final)
    if db.get(old_rel) is not None:
        db.move(old_rel, new_rel)
        row = db.get(new_rel)
        assert row is not None
        st = final.stat()
        row.has_sub, row.size, row.mtime, row.updated_at = has_sub, st.st_size, st.st_mtime, ""
        db.upsert(row)
        db.log_event(new_rel, "subtitle merged", sub.name)

    ok(f"{sub.name} → merged into {final.name}")
    return {"file": final.name, "status": "sub-merged"}


def merge_only(root: Path, db: LibraryDB, args) -> None:
    """One subtitle-merging pass, then exit — the tail of a normal poll on its own.

    Needs only addsub and ffprobe, so it's dispatched ahead of the HandBrake check and the
    encoder probe: merging a subtitle into an already-sorted video shouldn't require a
    machine that can encode, nor wait on a probe it will never use.
    """
    require_tool("ffprobe", "part of ffmpeg")
    require_tool("addsub", "ships with this toolbox")

    if not list(scan_subs(root)):
        info(f"No subtitle files waiting in {root}")
        return

    results = merge_subtitles(root, db, args)
    if results:
        show_summary(results)


# ── Reporting ─────────────────────────────────────────────────────────

def _sync_if_there(root: Path, db: LibraryDB, store: LibraryStore) -> bool:
    """Sync the database with the disk when the disk is there (True); otherwise say the
    answer is what the database last knew (a database on the Mac, its disk away)."""
    problem = store.disk_problem()
    if problem:
        warn(f"{problem} Showing what the database knew when it last saw the disk.")
        return False
    sync_library(root, db)
    return True


def show_report(root: Path, db: LibraryDB, disk: bool = True) -> None:
    """Videos below 1080p, and the review queue: what's in _review/, or with the disk away,
    the rows the database has there."""
    below = [v for v in db.all() if 0 < v.height < 1080]
    if below:
        tbl = Table(
            title="Below 1080p — candidates for upscaling",
            box=box.ROUNDED, title_style="bold cyan",
        )
        tbl.add_column("File", style="cyan", no_wrap=True)
        tbl.add_column("Resolution", justify="center")
        tbl.add_column("Depth", justify="center")
        tbl.add_column("Location")
        for video in below:
            folder = str(PurePosixPath(video.path).parent)
            tbl.add_row(
                escape(video.filename), video.resolution, f"{video.bit_depth}-bit",
                "(root)" if folder == "." else escape(folder),
            )
        console.print(tbl)
    else:
        info("Nothing below 1080p on record.")

    unnamed = [v for v in db.search(unnamed=True) if v.status != "review"]
    if unnamed:
        warn(f"{len(unnamed)} file(s) aren't named People - Title - Collection, so they can't be "
             "matched as duplicates or searched by person/collection — `clipvault -U` lists them")

    if disk:
        review = root / REVIEW_DIR
        parked = sorted(review.iterdir()) if review.is_dir() else []
        parked = [p for p in parked if p.is_file() and p.suffix.lower() in VIDEO_EXTS]
    else:
        parked = sorted(root / v.path for v in db.all() if v.status == "review")
    if parked:
        tbl = Table(
            title=f"Waiting in {REVIEW_DIR}/", box=box.ROUNDED, title_style="bold yellow",
        )
        tbl.add_column("File", style="yellow", no_wrap=True)
        tbl.add_column("Reason")
        tbl.add_column("Compared with")
        for p in parked:
            row = db.get(rel_path(root, p))
            tbl.add_row(escape(p.name), (row.reason if row else "") or "—",
                        escape(row.compared_with if row else "") or "—")
        console.print()
        console.print(tbl)


def _filters_desc(args) -> str:
    parts = [f"{label} '{value}'" for label, value in (
        ("person", args.person), ("collection", args.collection),
        ("resolution", args.resolution), ("tag", args.tag),
    ) if value]
    if args.unnamed:
        parts.insert(0, "not named People - Title - Collection")
    return ", ".join(parts)


def _location(video: Video) -> str:
    folder = str(PurePosixPath(video.path).parent)
    return "(root)" if folder == "." else folder


def list_library(root: Path, db: LibraryDB, args) -> None:
    """Print the library's videos — all of them, or those matching -a/-c/-R/-T — as a table,
    or write their names to the -l FILE.

    The whole library, trip folders included; `_review/` (a decision still waiting on you)
    and files that have gone are left out. Filters combine, and are case-insensitive; text
    filters match part of a value, so `-a ali` finds Alice.
    """
    videos = [
        v for v in db.search(person=args.person, collection=args.collection,
                             resolution=args.resolution, tag=args.tag, unnamed=args.unnamed)
        if v.status != "review"
    ]
    videos.sort(key=lambda v: v.filename.lower())
    desc = _filters_desc(args)
    count = f"{len(videos)} file{'' if len(videos) == 1 else 's'}"

    if not args.list_files:
        if videos:
            tbl = Table(box=box.SIMPLE_HEAD, show_edge=False)
            tbl.add_column("File", style="cyan", overflow="fold")
            tbl.add_column("Resolution", justify="center")
            tbl.add_column("Depth", justify="center")
            tbl.add_column("Location", overflow="fold")
            for v in videos:
                tbl.add_row(escape(v.filename), v.resolution or "?", f"{v.bit_depth}-bit",
                            escape(_location(v)))
            console.print(tbl)
        info(f"{count} {'matching ' + desc if desc else 'in ' + str(root)}")
        return

    out = Path(args.list_files).expanduser()
    if out.exists() and confirm(f"{out} exists — overwrite?", default="n") != "y":
        info("Cancelled")
        return
    names = [v.filename for v in videos]
    try:
        out.write_text("\n".join(names) + ("\n" if names else ""), encoding="utf-8")
    except OSError as e:
        die(f"Couldn't write {out}: {e}")
    ok(f"{count} → {out}")


def show_duplicates(db: LibraryDB) -> None:
    """Every set of files the library holds more than once: the same people, title and
    collection (whatever the order, case or tags), or the same picture by their content
    fingerprints (made by -I or the page), whatever they're called. A report only."""
    sets = db.duplicate_sets()
    if not sets:
        ok("No duplicates in the library.")
        return
    for why, group in sets:
        name = group[0].name
        people = ", ".join(name.people) or "—"
        heading = (f"{people} · {name.title} · {name.collection or '(no collection)'}"
                   if name.complete else name.title)
        tbl = Table(
            title=escape(f"{heading}  ({DUPLICATE_WHY[why]})"),
            title_justify="left", title_style="bold yellow", box=box.SIMPLE_HEAD,
            show_edge=False,
        )
        tbl.add_column("File", style="cyan", overflow="fold")
        tbl.add_column("Resolution", justify="center")
        tbl.add_column("Duration", justify="right")
        tbl.add_column("Size", justify="right")
        tbl.add_column("Location", overflow="fold")
        for v in group:
            minutes, seconds = divmod(int(v.duration), 60)
            tbl.add_row(escape(v.filename), v.resolution or "?",
                        f"{minutes}:{seconds:02d}" if v.duration else "?",
                        fmt_size(v.size) if v.size else "?", escape(_location(v)))
        console.print(tbl)
        console.print()
    files = sum(len(g) for _why, g in sets)
    warn(f"{len(sets)} video(s) held more than once ({files} files) — nothing was changed")
    unprinted = sum(1 for v in db.all() if not v.fingerprint and v.duration > 0)
    if unprinted:
        info(f"{unprinted} video(s) have no fingerprint yet, so only their names were "
             "compared — run -I (or leave the page open) to fingerprint them")


def show_summary(results: list[dict]) -> None:
    if not results:
        return
    counts: dict[str, int] = {}
    total_orig = total_comp = 0
    for r in results:
        counts[r["status"]] = counts.get(r["status"], 0) + 1
        total_orig += r.get("original_size", 0)
        total_comp += r.get("compressed_size", 0)

    parts = [f"{n} {status}" for status, n in sorted(counts.items())]
    line = ", ".join(parts)
    if total_orig:
        net = (1 - total_comp / total_orig) * 100
        line += f"  ({fmt_size(total_orig)} → {fmt_size(total_comp)}, {net:+.1f}%)"
    console.print()
    info(line)


# ── Entry point ───────────────────────────────────────────────────────

def build_parser() -> argparse.ArgumentParser:
    ap = argparse.ArgumentParser(
        prog="clipvault",
        description=__doc__,
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    ap.add_argument("root", nargs="?", default=env_setting("LIBRARY") or ".",
                    help="Library root (default: env CLIPVAULT_LIBRARY, else .)")
    ap.add_argument("-t", "--interval", type=int, default=30,
                    help="Seconds between folder scans (default: 30)")
    ap.add_argument("-O", "--once", action="store_true",
                    help="Process existing files and exit (no continuous watch)")
    ap.add_argument("-n", "--dry-run", action="store_true",
                    help="Show the planned rename, destination and duplicate verdict; change nothing")
    ap.add_argument("-r", "--report", action="store_true",
                    help="List files below 1080p and the review queue, then exit")
    ap.add_argument("-l", "--list", nargs="?", const="", default=None, metavar="FILE",
                    dest="list_files",
                    help="List the library's videos and exit (narrowed by -a/-c/-R/-T); with "
                         "a FILE, write their names there instead of printing a table")
    ap.add_argument("-a", "--person", metavar="NAME",
                    help="With -l: only videos with this person (case-insensitive, partial)")
    ap.add_argument("-c", "--collection", metavar="NAME",
                    help="With -l: only videos in this collection (case-insensitive, partial)")
    ap.add_argument("-R", "--resolution", metavar="RES",
                    help="With -l: only videos at this resolution, e.g. 720p or 720")
    ap.add_argument("-T", "--tag", metavar="TAG",
                    help="With -l: only videos carrying this [tag] (case-insensitive, partial)")
    ap.add_argument("-U", "--unnamed", action="store_true",
                    help="With -l: only videos whose names don't follow "
                         "People - Title - Collection (so can't be matched as duplicates)")
    ap.add_argument("-D", "--duplicates", action="store_true",
                    help="List videos the library holds more than once — by name, or by "
                         "picture where fingerprinted — then exit (report only)")
    ap.add_argument("-A", "--adopt", nargs="+", metavar="FILE",
                    help="Add these videos to the library without encoding them: moved "
                         "into the root, then tagged, deduplicated and filed — now, or by "
                         "the clipvault already running on the library. Give ROOT first")
    ap.add_argument("-I", "--index", action="store_true",
                    help="Make every video's thumbnail, hover preview and duplicate "
                         "fingerprint now, then exit (the web page does it in the background)")
    ap.add_argument("-F", "--force", action="store_true",
                    help="Re-process files the library database already knows as done")
    ap.add_argument("-g", "--gpu", default=None, choices=core.GPU_CHOICES,
                    help="Encoder backend (default: auto; env CLIPVAULT_GPU)")
    ap.add_argument("-Q", "--quality", type=float, default=None,
                    help="Override the preset's quality value")
    ap.add_argument("-B", "--bit-depth", default="auto", choices=core.BIT_DEPTH_CHOICES,
                    help="auto matches the source (10-bit stays 10-bit, 8-bit is not "
                         "inflated); 8 or 10 forces it. Default: auto")
    ap.add_argument("-H", "--hours", default=None,
                    help="Only start encodes inside this window, e.g. 01:00-07:00")
    ap.add_argument("-L", "--max-load", type=float, default=None,
                    help="Skip a poll while the 1-minute load average exceeds this (POSIX)")
    ap.add_argument("-d", "--on-duplicate", default="auto",
                    choices=("auto", "review", "ignore"),
                    help="When the library already has this video: auto (replace on a clear win, park anything ambiguous in _review/), review (park every duplicate), ignore (file both copies). Default: auto")
    ap.add_argument("-N", "--no-nice", action="store_true",
                    help="Don't de-prioritise the encoder process")
    ap.add_argument("-p", "--preset-1080", default="hw-1080",
                    help="Preset for sources above 720p (default: hw-1080)")
    ap.add_argument("-q", "--preset-720", default="hw-720",
                    help="Preset for sources at 720p or below (default: hw-720)")
    ap.add_argument("-S", "--no-subs", action="store_true",
                    help="Don't scan for or merge matching subtitle files")
    ap.add_argument("-s", "--subs-only", action="store_true",
                    help="Merge waiting subtitle files and exit; encode and sort nothing")
    ap.add_argument("-W", "--no-web", action="store_true",
                    help="Run the pipeline without the web page (and so without downloads)")
    ap.add_argument("-P", "--port", type=int, default=DEFAULT_PORT,
                    help=f"Port for the web page on 127.0.0.1 (default: {DEFAULT_PORT}); "
                         "if it's taken, the next free one is used")
    ap.add_argument("-E", "--host", action="append", metavar="NAME", dest="hosts",
                    help="Another name the web page answers to besides localhost, e.g. the "
                         "Mac's Tailscale name (repeatable; default: env CLIPVAULT_HOSTS, "
                         "else \"hosts\" in the config folder's config.json)")
    ap.add_argument("-V", "--version", action="version",
                    version=f"clipvault {update.current_version()}")
    ap.add_argument("-u", "--update", nargs="?", const="latest", metavar="VERSION",
                    help="Install the latest release (or VERSION, e.g. 0.1.0) from GitHub "
                         "with uv, then exit; restart clipvault afterwards to use it")
    ap.add_argument("-k", "--set-password", action="store_true",
                    help="Set the web page's password (asked twice), log every device out, "
                         "and exit")
    ap.add_argument("-b", "--no-browser", action="store_true",
                    help="Don't open the web page in a browser on start")
    ap.add_argument("-j", "--jobs", type=int, default=4, metavar="N",
                    help="The most downloads to run at once; how many below that adapts "
                         "to their total speed (default: 4)")
    ap.add_argument("-m", "--limit", type=float, default=None, metavar="MBPS",
                    help="Cap the total download speed at this many MB/s for this run, "
                         "fixing how many run at once; 0 for none (default: what the "
                         "Downloads page last set, kept in the config folder's config.json)")
    return ap


def main() -> None:
    args = build_parser().parse_args()

    if args.update:
        update.update(args.update)
        return

    if args.set_password:
        set_password()
        return

    root = Path(args.root).expanduser().resolve()
    try:
        store = LibraryStore.for_root(root)
    except (config.ConfigError, StoreError) as exc:
        die(str(exc))
    # With its database on the Mac, a library can be watched, listed and served without its
    # disk; in disk mode everything clipvault knows is on the disk, so a missing root stops it.
    if store.mode == "disk" and not root.is_dir():
        die(f"Not a directory: {root}")

    # Any filter means "list": `clipvault -a alice` is `clipvault -l -a alice`.
    if args.list_files is None and (args.person or args.collection or args.resolution
                                    or args.tag or args.unnamed):
        args.list_files = ""

    if args.subs_only and args.no_subs:
        die("--subs-only and --no-subs contradict each other")
    if not 1 <= args.port <= 65535:
        die(f"Not a port: {args.port}")
    if wants_web(args) and not args.adopt:
        try:
            args.hosts = config.allowed_hosts(args.hosts)
            password = config.password_hash()
        except config.ConfigError as exc:
            die(str(exc))
        # No password, no page: the page can trash and rename files, and behind `tailscale
        # serve` "only on localhost" would mean the whole tailnet.
        if password is None:
            die("The web page needs a password first: run `clipvault -k` to set one "
                "(or start with -W to run without the web page)")

    # A library whose database is on the Mac but whose Mac copy is gone (a reformatted Mac,
    # a new one): its disk's backup is copied back before anything opens it.
    try:
        if backup.restore_if_missing(store):
            ok(f"Restored the database from {root} onto this Mac ({store.db_path})")
    except (OSError, RuntimeError, sqlite3.Error) as exc:
        die(f"Can't restore the database from {root}: {exc}")

    if args.adopt:
        if (args.force or args.list_files is not None
                or args.report or args.duplicates or args.subs_only):
            die("-A/--adopt only adds files (-n previews it); it can't be combined with "
                "-F, -l (or its filters), -r, -D or -s")
        _need_disk(store, "-A/--adopt moves files into it")
        # No lock: it only drops files into the root, as a finished download does, so it
        # works beside a running clipvault. run_adopt() takes the lock only to file them itself.
        run_adopt(root, args, store)
        return

    if args.dry_run or args.subs_only or args.index or args.once:
        flag = ("-n/--dry-run" if args.dry_run else "-s/--subs-only" if args.subs_only
                else "-I/--index" if args.index else "-O/--once")
        _need_disk(store, f"{flag} works on its files")

    # Anything that encodes, moves or downloads holds the library's lock, so a second clipvault
    # on the same library can't run its own pipeline over the same files. A dry run, reports
    # and queries only read, and may run alongside.
    lock = None
    if not read_only(args):
        try:
            lock = LibraryLock(store).acquire()
        except LibraryBusy as busy:
            die("clipvault is already running on this library"
                + (f" ({busy})" if str(busy) else "")
                + " — use that one, or stop it first")
        except OSError as exc:
            warn(f"Can't lock the library ({exc}) — nothing stops a second clipvault on it")
    try:
        _run_library(root, args, lock, store)
    finally:
        if lock is not None:
            lock.release()


def _need_disk(store: LibraryStore, why: str) -> None:
    """Stop unless the library's files are there (its disk connected, and its own)."""
    problem = store.disk_problem()
    if problem:
        die(f"{problem} ({why}, so it needs the library's disk)")


def set_password() -> None:
    """-k: ask for the web page's password twice and store its scrypt hash in the config
    folder. Every session ends, so each device logs in again."""
    import getpass

    try:
        first = getpass.getpass("New password for the web page: ")
        second = getpass.getpass("Again: ")
    except (EOFError, KeyboardInterrupt):
        print()
        die("No password set")
    if first != second:
        die("The two passwords differ — nothing changed")
    try:
        path = Auth().set_password(first)
    except config.ConfigError as exc:
        die(f"Password not set: {exc}")
    except OSError as exc:
        die(f"Can't write the config folder: {exc}")
    ok(f"Password set in {path} — every device logs in again")


def read_only(args) -> bool:
    """Runs that change nothing in the library: a dry run, reports and queries."""
    return bool(args.dry_run or args.report or args.duplicates or args.list_files is not None)


def _run_library(root: Path, args, lock: LibraryLock | None,
                 store: LibraryStore | None = None) -> None:
    store = store or LibraryStore.for_root(root)
    # A dry run works on an in-memory copy of the database, so syncing
    # the library changes nothing on disk.
    try:
        db = LibraryDB.open(store, in_memory=args.dry_run)
    except (RuntimeError, OSError) as exc:
        die(f"Can't open the library database: {exc}")
    # The pipeline's runs back a database kept on the Mac up to the disk, and move the
    # database between the disk and the Mac when the page asks (backup.py). Only a run that
    # holds the library's lock: the switch hands it over.
    keeper = (backup.Keeper(store, lock=lock) if lock is not None and not args.dry_run
              and not (args.subs_only or args.index) else None)
    with db:
        if keeper is not None:
            keeper.register(backup.Participant(db))
            keeper.poll(force=True)     # a conflict found now holds the downloads from the start
        if wants_web(args):
            with web_ui(root, args, lock=lock, store=store, keeper=keeper) as web:
                run(root, db, args, web.status, web.settled, store=store, keeper=keeper,
                    on_disk=web.manager.disk_seen, downloads=web.manager)
        else:
            keep_awake = KeepAwake()
            status = PipelineStatus()
            status.on_change = lambda: keep_awake.set(status.busy)
            try:
                run(root, db, args, status, store=store, keeper=keeper)
            finally:
                keep_awake.close()
    if keeper is not None:
        keeper.final()   # every connection closed: the backup has everything


def wants_web(args) -> bool:
    """The web page runs alongside the continuous watch only; reports, queries, one-shot
    runs, dry runs, subtitle-only merges and indexing are terminal commands that exit."""
    return not (args.no_web or args.dry_run or args.once or args.report or args.duplicates
                or args.subs_only or args.index or args.list_files is not None)


@dataclass
class WebUI:
    server: ClipvaultServer
    manager: DownloadManager
    status: PipelineStatus
    indexer: index.Indexer | None = None

    def settled(self, name: str, path: str) -> None:
        """A file from the root ended up at *path*: a download follows it, and the indexer
        makes its previews and fingerprint."""
        self.manager.video_settled(name, path)
        if self.indexer is not None:
            self.indexer.wake()


def _indexable(manager: DownloadManager) -> list[Video]:
    """Every video the indexer should prepare: what the database knows is there, less the
    root's files — pipeline input, fingerprinted as they're processed, and not to be held
    open while the pipeline renames them (a rename under an open file confuses the previews)."""
    with manager.lock:
        return [v for v in manager.db.all() if "/" in v.path]


@contextmanager
def web_ui(root: Path, args, lock: LibraryLock | None = None,
           store: LibraryStore | None = None,
           keeper: backup.Keeper | None = None) -> Iterator[WebUI]:
    """The download manager, the pipeline's status and the web server, for as long as the
    block runs. The manager has its own database connection, shared by the server's threads
    under its lock.

    Every change either side reports bumps the manager's version (which wakes the page's
    event stream) and re-checks whether anything is downloading or encoding, holding the
    Mac awake (KeepAwake) while it is.

    With a *keeper* (a database kept on the Mac), the manager's connection is one it reopens
    (holding the queue first), and a conflict between the database's copies holds the queue
    until it's settled."""
    if args.jobs < 1:
        die("--jobs must be at least 1")
    if args.limit is not None and not (args.limit >= 0 and math.isfinite(args.limit)):
        die("--limit must be 0 (none) or a positive number of MB/s")
    try:
        limit = args.limit if args.limit is not None else config.download_limit()
    except config.ConfigError as exc:
        die(str(exc))
    for tool in ("yt-dlp", "aria2c"):
        if shutil.which(tool) is None:
            warn(f"{tool} not found — downloads from the web page will fail until it's installed")
    store = store or LibraryStore.for_root(root)
    try:
        db = LibraryDB.open(store, shared=True)
    except (RuntimeError, OSError) as exc:
        die(f"Can't open the library database: {exc}")
    manager = DownloadManager(root, db, workers=args.jobs, limit_mbps=limit or None,
                              store=store)
    status = PipelineStatus(settings=_pipeline_settings(args))
    keep_awake = KeepAwake()

    def check_awake() -> None:
        downloading = manager.busy
        keep_awake.set(downloading or status.busy, screen=downloading and manager.keep_screen_on)

    manager.after_change = check_awake
    status.on_change = manager.notify
    try:
        server = bind_server(manager, args.port, pipeline=status, hosts=args.hosts)
    except OSError as exc:
        db.close()
        if port_busy(exc):
            last = min(args.port + PORT_TRIES, 65536) - 1
            die(f"Ports {args.port}–{last} are all in use — pick another with -P")
        die(f"Can't start the web page: {exc}")
    if server.server_address[1] != args.port:
        warn(f"Port {args.port} is in use (another clipvault, or another app) — "
             f"using {server.server_address[1]} instead")
    if lock is not None:
        lock.note(f"pid {os.getpid()}, page at {server.url}")
    indexer: index.Indexer | None = None
    participant: backup.Participant | None = None

    def held(conflict: backup.Conflict | None) -> None:
        if conflict is not None:
            manager.hold(backup.HOLD_CONFLICT)
        else:
            manager.release(backup.HOLD_CONFLICT)

    def pause_downloads() -> None:
        manager.hold(backup.HOLD_REOPEN)
        manager.settle()

    def set_store(moved: LibraryStore) -> None:
        """The database moved (Keeper's switch): under the manager's lock, before anything
        resumes."""
        manager.set_store(moved)
        server.library.store = moved
        if indexer is not None:
            indexer.store = moved

    if keeper is not None:
        participant = keeper.register(backup.Participant(
            db, lock=manager.lock, pause=pause_downloads, reload=manager.reload,
            resume=lambda: manager.release(backup.HOLD_REOPEN)))
        keeper.on_conflict.append(held)
        if keeper.conflict is not None:
            manager.hold(backup.HOLD_CONFLICT)
        keeper.wake = status.wake
        keeper.on_store.append(set_store)
        server.keeper = keeper
    try:
        manager.start()
        # Thumbnails, previews and fingerprints, made ahead in the background (while the
        # library's disk is there: Library.prepare).
        indexer = index.Indexer(store, lambda: _indexable(manager), server.library.prepare,
                                on_change=manager.notify)
        server.indexer = indexer
        indexer.start()
        server.start()
        if not (app_dir() / "index.html").is_file():
            warn("The web app isn't built, so the page will say so. Build it with "
                 "`cd frontend && pnpm install && pnpm run build`, or install a release (-u).")
        ok(f"Web page at {server.url}")
        if not args.no_browser:
            webbrowser.open(server.url)
        yield WebUI(server, manager, status, indexer)
    finally:
        if keeper is not None:
            if participant is not None:
                keeper.unregister(participant)
            if held in keeper.on_conflict:
                keeper.on_conflict.remove(held)
            if set_store in keeper.on_store:
                keeper.on_store.remove(set_store)
        if indexer is not None:
            indexer.stop()
        server.stop()
        if manager.running:
            n = manager.running
            info(f"Stopping {n} download{'' if n == 1 else 's'} — "
                 f"{'it resumes' if n == 1 else 'they resume'} next time…")
        manager.shutdown()
        keep_awake.close()
        db.close()


def _pipeline_settings(args) -> dict[str, object]:
    """The flags the page shows (it can't change them)."""
    return {"interval": args.interval, "hours": args.hours or "", "max_load": args.max_load,
            "gpu": args.gpu or env_setting("GPU") or "auto",
            "on_duplicate": args.on_duplicate, "bit_depth": args.bit_depth}


def _may_encode(status: PipelineStatus, args, window) -> bool:
    """Whether the pipeline may start work now. When it mayn't (paused, outside the -H window,
    load above -L), says why on the page and waits; the caller polls again."""
    if status.paused:
        status.set_state("paused")
        status.sleep(args.interval)
        return False
    if window is not None and not core.within_hours(window):
        delay = core.seconds_until(window)
        status.set_state("outside_hours", args.hours)
        info(f"Outside the encode window — sleeping {delay // 60} min")
        status.sleep(min(delay, 3600))
        return False
    if not load_ok(args.max_load):
        status.set_state("high_load", str(args.max_load))
        info(f"Load above {args.max_load} — waiting {args.interval}s")
        status.sleep(args.interval)
        return False
    return True


def run(root: Path, db: LibraryDB, args, status: PipelineStatus | None = None,
        on_settled: Callable[[str, str], None] | None = None,
        store: LibraryStore | None = None, keeper: backup.Keeper | None = None,
        on_disk: Callable[[DiskState], None] | None = None,
        downloads: DownloadManager | None = None) -> None:
    """Reports and queries, or the pipeline. *status* is what the web page shows of the
    pipeline (and how it pauses it); *on_settled(name, path)* is told where each file that
    was in the root ended up, so a download can follow its video; *on_disk(state)* is told the
    library disk's state at each poll (the download manager holds or lets go of downloads).
    *downloads* is the download manager, whose downloads waiting in the Mac download folder
    are encoded while the disk is away (encode_away). *keeper* backs a database
    kept on the Mac up to the disk before each poll, and carries out the page's pick when the
    copies disagree (backup.py), on this thread."""
    status = status or PipelineStatus()
    store = store or LibraryStore.for_root(root)
    # Reports, queries and subtitle merges read the database, so bring it in line with the
    # disk first — otherwise a file moved by hand since the last poll shows where it used to be.
    # Reports and queries also work from a database on the Mac while the disk is away.
    if args.list_files is not None:
        _sync_if_there(root, db, store)
        list_library(root, db, args)
        return

    if args.duplicates:
        _sync_if_there(root, db, store)
        show_duplicates(db)
        return

    if args.report:
        show_report(root, db, disk=_sync_if_there(root, db, store))
        return

    if args.subs_only:
        _need_disk(store, "-s/--subs-only works on its files")
        sync_library(root, db)
        merge_only(root, db, args)
        return

    if args.index:
        _need_disk(store, "-I/--index works on its files")
        sync_library(root, db)
        run_index(root, db, store)
        return

    require_tool("ffprobe", "part of ffmpeg")
    # A dry run never encodes, so it doesn't need HandBrake — that's what makes it usable
    # for checking naming and sorting on a machine that isn't the server. When HandBrake
    # *is* present the plan is still built, so the dry run reports the encoder and bit
    # depth it would really use rather than guessing.
    handbrake_present = shutil.which("HandBrakeCLI") is not None
    if not args.dry_run and not handbrake_present:
        require_tool("HandBrakeCLI", "https://handbrake.fr/downloads2.php")

    # addsub is an optional dependency: missing it just disables subtitle merging rather than
    # killing what may otherwise be a long-running continuous watcher.
    addsub_present = shutil.which("addsub") is not None

    window = None
    if args.hours:
        try:
            window = core.parse_hours(args.hours)
        except ValueError as exc:
            die(f"Bad --hours value: {exc}")

    plan = build_encoder_plan(
        args, [args.preset_1080, args.preset_720],
    ) if handbrake_present else None

    banner = Table.grid(padding=(0, 2))
    banner.add_column(style="bold")
    banner.add_column()
    banner.add_row("Library", str(root))
    if store.mode == "mac":
        banner.add_row("Database", f"{store.db_path}  [dim](on this Mac)[/]")
    if plan is not None:
        banner.add_row("Encoder", f"{plan.backend.name}  [dim]({plan.backend.encoder})[/]")
        if plan.has_10bit():
            depth = ("matches source" if args.bit_depth == "auto"
                     else f"forced {args.bit_depth}-bit")
            banner.add_row("Bit depth", f"{depth}  [dim]({plan.backend.encoder_10bit})[/]")
        else:
            banner.add_row("Bit depth", "[yellow]8-bit only — no 10-bit encoder here[/]")
    if args.quality is not None:
        banner.add_row("Quality", f"{args.quality}  [dim](override)[/]")
    banner.add_row("Presets", f"{args.preset_1080} / {args.preset_720}")
    if args.no_subs:
        banner.add_row("Sub merge", "disabled (--no-subs)")
    elif addsub_present:
        banner.add_row("Sub merge", "enabled")
    else:
        banner.add_row("Sub merge", "[yellow]addsub not found — disabled[/]")
    banner.add_row("Mode", "one-shot" if args.once else f"poll every {args.interval}s")
    if window:
        banner.add_row("Hours", args.hours)
    if args.max_load is not None:
        banner.add_row("Max load", str(args.max_load))
    if args.dry_run:
        banner.add_row("Dry run", "[yellow]nothing will be changed[/]")

    console.print(Panel(banner, title="[bold cyan]clipvault[/]",
                        border_style="cyan", expand=False))
    console.print()

    try:
        first_scan = True
        disk_warned = ""            # the disk state last warned about
        recovered = args.dry_run    # a dry run restores nothing
        while True:
            # An unplugged library disk (or, with the database on the Mac, a disk holding
            # another library): touch nothing (a sync would mark every video missing) until
            # it's back.
            # The page can move the database between the disk and the Mac: the keeper has
            # the store as it is now.
            current = keeper.store if keeper is not None else store
            disk = current.disk_state()
            if on_disk is not None:
                on_disk(disk)
            if disk != "present":
                if keeper is not None:
                    keeper.apply_decision()   # a pick from the page fails: it needs the disk
                    keeper.poll()       # notes the disk away: a backup is due when it's back
                if disk != disk_warned:
                    warn(f"{current.disk_problem(disk)} Waiting.")
                    disk_warned = disk
                # A database on the Mac: what downloaded into the Mac folder meanwhile is
                # encoded there, under the same Pause, -H and -L as the disk's files.
                if (downloads is not None and plan is not None and not args.dry_run
                        and current.mode == "mac" and downloads.to_encode()
                        and (keeper is None or keeper.conflict is None)):
                    # _may_encode waits when it says no; either way the disk may be back by now.
                    if _may_encode(status, args, window):
                        encode_away(downloads, db, plan, args, status, current)
                    if args.once:
                        break
                    continue
                status.set_state("disk_missing", str(root))
                if args.once:
                    break
                status.sleep(args.interval)
                continue
            if disk_warned:
                info(f"{root} is back")
                disk_warned = ""
            if keeper is not None:
                # The page's pick between the database's copies, then the backup when due.
                keeper.apply_decision()
                keeper.poll()
                if keeper.conflict is not None:
                    status.set_state("db_conflict", keeper.conflict.reason)
                    if args.once:
                        break
                    status.sleep(args.interval)
                    continue
            if not recovered:
                # Once, before the first poll that finds the disk (at start, or when a
                # database on the Mac started without it).
                recover_interrupted(root)
                recovered = True

            if not _may_encode(status, args, window):
                continue

            # Merges queued from the page run first, one at a time, on this thread.
            while not status.paused and (job := status.next_merge()) is not None:
                status.set_state("merging", job.stem)
                run_merge(root, db, job, status)
                if on_settled is not None and job.state == "done":
                    for part in job.paths:      # a download that was a part follows too
                        on_settled(part, job.output)

            # Hand renames and moves, and files added to folders by hand, are picked up
            # before anything in the root is judged new.
            status.set_state("scanning")
            sync_library(root, db)

            # Anything sitting in the root is fair game: it's either new, or one you moved
            # back from a folder of your own to be sorted. already_done() is what stops the
            # latter being re-encoded, so this filter only has to skip the cases that would
            # otherwise spin — a name still missing its trip field, a file that keeps failing
            # to transcode, and one whose destination is taken.
            videos = [
                v for v in scan(root)
                if args.force or should_process(v, root, db)
            ]

            if videos:
                console.print(f"[bold]Found {len(videos)} file(s)[/]\n")
                results = []
                status.begin_batch([v.name for v in videos])
                try:
                    with BatchDisplay(len(videos), status) as display:
                        # In the batch's order, which the page can change as it goes.
                        by_name = {v.name: v for v in videos}
                        while not status.paused and (name := status.next_file()) is not None:
                            v = by_name[name]   # a pause leaves the rest in the root
                            status.begin_file(v.name)
                            result = process(v, root, db, plan, args, display)
                            display.finish(result)
                            status.end_file(result)
                            results.append(result)
                            if on_settled is not None and result.get("path"):
                                on_settled(v.name, result["path"])
                finally:
                    status.end_batch()
                show_summary(results)
            elif args.once and first_scan:
                info("Nothing new to process.")

            # Runs every poll, including ones with no new video — that's exactly the case
            # where a subtitle was dropped in for a video that's already been sorted away.
            if addsub_present and not args.no_subs:
                sub_results = merge_subtitles(root, db, args)
                if sub_results:
                    show_summary(sub_results)

            if args.once or args.dry_run:
                break

            if videos:
                console.print(f"\n[dim]Watching (every {args.interval}s)… Ctrl+C to stop[/]")
            status.set_state("paused" if status.paused else "idle")
            status.sleep(args.interval)
            first_scan = False

    except KeyboardInterrupt:
        console.print("\n[bold yellow]Stopped.[/]")


if __name__ == "__main__":
    main()
