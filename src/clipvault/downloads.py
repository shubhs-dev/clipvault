"""The download manager behind clipvault's web UI: the queue, its statuses, and moving finished
downloads into the library.

Every download is a row in the library database's `downloads` table, so history lives with
the library. Each one runs in its own folder, `<base>/_incoming/<id>/`, and is moved out once
yt-dlp finishes. The base is chosen when the job starts (`_place`) and kept for its life:

- the library's disk is there: the library root. The file goes straight into the root, where
  the pipeline picks it up as new input — status `imported`;
- the disk is away and the library has a download folder on the Mac (store.py): that folder.
  The file goes into it — status `downloaded` — and waits until import_waiting() ("Move into
  library", once the disk is back) moves it into the root.

A library whose database is on the Mac and which has no download folder holds its downloads
while the disk is away (`HOLD_DISK_AWAY`, `disk_seen`).

A file whose name is already taken where it's going stays where it is, `downloaded` with the
reason in `error`, for import_waiting() to retry once the clash is sorted out. Nothing is
ever overwritten.

All state sits behind one lock; engine callbacks arrive on worker threads and take it too.
Each change bumps `version` and notifies waiters, which is what the server's event stream
blocks on.

How many downloads run at once is the Pacer's call (`pacing.py`): once a second the manager
hands it the running downloads' summed speed and sets the engine's slots to its count. A cap
on the total speed (`set_limit`) fixes that count and gives each download an equal share,
restarting the running ones so they resume from their partial files under it.

With `auto_retry` on, a download that fails (not one the user cancels) waits RETRY_DELAY
seconds, still `queued` but outside the engine, then joins the back of the queue; after
MAX_RETRIES of those it's `failed` for real. Its `retries` is kept in the database, so a
restart doesn't start the count again; retrying by hand does.

Pausing a download takes it out of the engine (a running one is stopped) and keeps its
partial files; it stays `paused`, across restarts too, until resumed, when it rejoins its
site's line at the place it had and yt-dlp carries on from the partial files.

Holding the queue (`hold`, for clipvault's own reasons: the database's copies disagree, or its
connection is being reopened, backup.py) does the same to every queued and running download
without making it `paused`: the rows stay `queued`, outside the engine, and `release` puts back
exactly those, in their places. A user's own pauses are untouched either way.
"""

from __future__ import annotations

import math
import os
import re
import shutil
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from toolboxcli._common.console import warn
from toolboxcli._common.trash import move_to_trash

from clipvault import config, core, fetcher, lanes, naming, pacing, store as store_mod
from clipvault.db import INCOMING_DIR, Download, LibraryDB, Video
from clipvault.store import DiskState, LibraryStore, StoreError
from clipvault.ytdlp_options import for_site, parse as parse_options

# The statuses where a download is waiting on, or running in, the engine.
ACTIVE = ("queued", "downloading")
# Still on its way: in the engine, or paused by the user (out of it, partial files kept).
PENDING = (*ACTIVE, "paused")
# Finished one way or another: what "clear finished" removes.
FINISHED = ("imported", "cancelled")
# Automatic retries (auto_retry): how many, and how long a failed download waits before each.
MAX_RETRIES = 5
RETRY_DELAY = 30.0
SAVE_SPEEDS_EVERY = 60   # pace ticks (seconds) between saving what the lanes learnt
# The hold reason (hold/release) while the library's disk is away and it has nowhere else to
# download to. Lives here, not in backup.py: backup.py imports this module.
HOLD_DISK_AWAY = "disk_away"


_YOUTUBE_ID = re.compile(r"(?:v=|youtu\.be/|/shorts/|/live/|/embed/)([\w-]{11})")


# Query parameters that say where a link was found, never which video it is.
_TRACKING = re.compile(
    r"utm_\w+|fbclid|gclid|dclid|msclkid|yclid|ttclid|twclid|igsh(?:id)?|mc_[ce]id|_ga|spm|si"
    r"|ref|ref_src|ref_url|referrer|from|feature", re.IGNORECASE)


def link_key(url: str) -> str:
    """What two links to the same video share, for telling whether it's known: url_key
    without the scheme's http/https, the tracking parameters and the parameters' order.
    Only for comparing: a download's folder on disk is marked with its url_key."""
    key = url_key(url)
    parts = urlsplit(key)
    if parts.scheme not in ("http", "https"):
        return key
    query = sorted((k, v) for k, v in parse_qsl(parts.query, keep_blank_values=True)
                   if not _TRACKING.fullmatch(k))
    return urlunsplit(("https", parts.netloc, parts.path, urlencode(query), ""))


def url_key(url: str) -> str:
    """A link in one spelling. ⚠️ A partial download's folder is marked with it
    (job_owner), so changing what it gives makes those start over; `link_key` is the looser
    one for finding a video again. YouTube by video id, whatever the host or
    the extra parameters (youtu.be/x, m.youtube.com/watch?v=x&t=42); anything else without
    its #fragment and trailing slash, host in lower case."""
    url = url.strip()
    parts = urlsplit(url)
    host = parts.netloc.lower().removeprefix("www.").removeprefix("m.")
    if host in ("youtube.com", "youtu.be", "music.youtube.com", "youtube-nocookie.com"):
        m = _YOUTUBE_ID.search(url)
        if m:
            return f"youtube:{m.group(1)}"
    return urlunsplit((parts.scheme.lower(), host, parts.path.rstrip("/"), parts.query, ""))


PARTIAL_SUFFIX = ".clipvault-partial"


def move_file(src: Path, dest_dir: Path) -> Path:
    """Move *src* into *dest_dir* under its own name, never overwriting.

    On the same disk it's a rename. Across disks it's a copy to a hidden temp name (so the
    library scan never sees a half-copied file), a size check, and only then the rename into
    place and the source's removal. Raises FileExistsError when the name is taken, and
    FileNotFoundError when *dest_dir* doesn't exist — it's never created, since a missing
    library folder usually means its disk is unplugged."""
    dest = dest_dir / src.name
    if dest.exists():
        raise FileExistsError(f"{dest.name} already exists in {dest_dir}")
    if not dest_dir.is_dir():
        raise FileNotFoundError(f"{dest_dir} isn't there — is its disk connected?")
    try:
        if src.stat().st_dev == dest_dir.stat().st_dev:
            os.rename(src, dest)
            return dest
    except OSError:
        pass   # fall through to copying
    tmp = dest_dir / f".{src.name}{PARTIAL_SUFFIX}"
    try:
        shutil.copy2(src, tmp)
        if tmp.stat().st_size != src.stat().st_size:
            raise OSError(f"copying {src.name} to {dest_dir} came out the wrong size")
        if dest.exists():
            raise FileExistsError(f"{dest.name} already exists in {dest_dir}")
        os.replace(tmp, dest)
    finally:
        if tmp.exists():
            tmp.unlink()
    src.unlink()
    return dest


def job_owner(dl: Download) -> str:
    """What a download's job-folder marker says: its link's url_key and its row's token. The
    id alone isn't enough: two copies of the database (backup.py) can each have made a
    download with the same id, and whichever is kept would take the other's file."""
    return f"{url_key(dl.url)}\n{dl.token}\n"


def claim_folder(folder: Path, owner: str) -> Path | None:
    """Make the job folder *folder* (there already) the download *owner*'s, before each start.

    - Its marker names *owner*: nothing to do.
    - Its marker names another download: everything in it is that one's (a partial, or a
      finished file a resumed job would take for its own), so the whole folder goes to the
      Trash, under a name saying so, and the download starts in a fresh one. Returns the
      Trash's name for it. Raises (leaving it as it was) when the Trash refuses it.
    - No marker: made before job folders had one (an in-progress download resumed across the
      upgrade). It's adopted: until markers, a library had one database, whose ids were never
      reused, so the folder for this id could only hold this download's files.
    """
    marker = folder / fetcher.JOB_MARKER
    try:
        found: str | None = marker.read_text(encoding="utf-8")
    except FileNotFoundError:
        found = None
    if found == owner:
        return None
    trashed: Path | None = None
    if found is not None and any(p.name != fetcher.JOB_MARKER for p in folder.iterdir()):
        trashed = folder.with_name(f"{folder.name} (another download's)")
        os.rename(folder, trashed)
        try:
            move_to_trash(trashed)
        except (OSError, RuntimeError):
            os.rename(trashed, folder)
            raise
        folder.mkdir()          # in _incoming/, which is there: never its parents
    marker.write_text(owner, encoding="utf-8")
    return trashed


def _video_of(files: list[Path]) -> Path | None:
    """The video among a finished job's files (yt-dlp may also leave subtitles, thumbnails)."""
    videos = [f for f in files if f.suffix.lower() in core.VIDEO_EXTS]
    return max(videos, key=lambda f: f.stat().st_size) if videos else None


@dataclass
class _Live:
    percent: float = 0.0
    speed: str = ""
    eta: str = ""
    rate: float = 0.0     # speed in bytes/s


@dataclass
class DownloadManager:
    """Downloads for one library. Call start() once, shutdown() at the end."""

    library: Path                       # the library root
    db: LibraryDB                       # opened with shared=True; used under self.lock only
    workers: int = 2                    # the most downloads at once (-j); the Pacer picks how many
    limit_mbps: float | None = None     # cap on the total download speed, MB/s; None = none
    title_fetcher: Callable[..., str] = fetcher.fetch_title
    lock: threading.RLock = field(default_factory=threading.RLock)
    version: int = 0
    # Called (under the lock) after every change, e.g. to re-check KeepAwake.
    after_change: Callable[[], None] | None = None
    clock: Callable[[], float] = time.monotonic
    pace_interval: float = 1.0          # seconds between the Pacer's samples; 0 = no ticker
    keep_screen_on: bool = False        # the Mac's display too, while busy (cli's KeepAwake)
    auto_retry: bool = False            # a failed download goes back in the queue by itself
    retry_delay: float = RETRY_DELAY    # seconds it waits first
    site_max: int = lanes.SITE_MAX      # the most at once from one site…
    site_maxes: dict[str, int] = field(default_factory=lambda: dict[str, int]())  # … per site
    # The owner's yt-dlp options per site, as typed (set_ytdlp_options).
    ytdlp_options: dict[str, str] = field(default_factory=lambda: dict[str, str](), init=False)
    store: LibraryStore | None = None   # where the library's database is; None: looked up
    # The Mac folder downloads go to while the library's disk is away (store.py); None: none.
    # Read from config.json when not given; set_download_folder() changes it.
    folder: Path | None = None
    # Called (not under the lock) after set_download_folder, e.g. to re-measure free space.
    folder_changed: Callable[[], None] | None = None

    def __post_init__(self) -> None:
        if self.store is None:
            self.store = LibraryStore.for_root(self.library)
        if self.folder is None:
            try:
                self.folder = store_mod.download_folder(self.library)
            except (StoreError, config.ConfigError) as exc:
                warn(f"{exc} — downloads won't go to a folder on this Mac")
        # What the library's disk looked like when last asked (disk_seen): the page shows it.
        self.disk: DiskState = "present"
        # Where each download's job started this run: the base folder it keeps for its life.
        self._places: dict[int, Path] = {}
        self.changed = threading.Condition(self.lock)
        self.items: dict[int, Download] = {}
        self.live: dict[int, _Live] = {}
        self.jobs: dict[int, fetcher.Job] = {}
        self.fetching: set[int] = set()
        # Running downloads asked to pause: their job's end makes them `paused`, not cancelled.
        self.pausing: set[int] = set()
        # Failed downloads waiting out retry_delay before they rejoin the queue.
        self.retry_timers: dict[int, threading.Timer] = {}
        # Why the queue is held (hold/release); while any reason is left, nothing starts.
        self.holds: set[str] = set()
        # Queued downloads kept out of the engine while held, put back by release().
        self.held: set[int] = set()
        # Running downloads stopped by hold(): their job's end makes them `queued` and held.
        self.holding: set[int] = set()
        # Bumped by reload(): a title fetch started before it is for a row that's gone.
        self._generation = 0
        self.limit_mbps = check_limit(self.limit_mbps)
        self.pacer = pacing.Pacer(self.workers, _limit_bytes(self.limit_mbps))
        # One lane per site (lanes.py), started from what earlier runs learnt.
        self.lanes = lanes.Lanes()
        for site, speed, klass in self.db.site_speeds():
            if site == "*":
                self.lanes.peak = speed
            elif klass == "site":
                self.lanes.remember(site, speed, "site")
            else:
                self.lanes.remember(site, speed, "line" if klass == "line" else "unknown")
        self._plan = self._make_plan()
        self._ticks = 0
        self.engine = fetcher.Engine(self.pacer.count, on_start=self._on_start,
                                     on_line=self._on_line, on_done=self._on_done,
                                     on_requeue=self._on_requeue, picker=self._pick)
        self.engine.limit = self.pacer.share
        # Title fetches run on daemon threads, two at a time: there's nothing in one worth
        # waiting for on the way out, and Python waits for every non-daemon thread.
        self._titles = threading.Semaphore(2)
        self._closing = False
        self._ytdlp_options: dict[str, list[str]] = {}

    @property
    def library_name(self) -> str:
        """The library as the page and the extension name it: its folder."""
        return self.library.name or str(self.library)

    @property
    def staging(self) -> Path:
        """The library root's `_incoming/`, where downloads run while the disk is there."""
        return self.library / INCOMING_DIR

    @property
    def target(self) -> Path:
        """Where a download that started now would be saved: the Mac folder while the disk
        is away and there is one, else the library root."""
        if self.disk != "present" and self.folder is not None:
            return self.folder
        return self.library

    # ── the Mac download folder, and the disk being away ──

    def set_download_folder(self, path: str | Path | None) -> Path | None:
        """Set (or, with None, clear) the library's Mac download folder: validated and written
        to config.json (store.set_download_folder: StoreError, a ValueError for the route's
        409, says why not). Downloads held for lack of one are released. Running downloads
        keep the folder they started in."""
        if self.store is None or self.store.mode != "mac":
            raise StoreError("A download folder on this Mac is for libraries that keep their "
                             "database on this Mac")
        found = store_mod.set_download_folder(self.library, path)
        with self.lock:
            self.folder = found
            self._check_hold()
            self._bump()
        if self.folder_changed is not None:
            self.folder_changed()
        return found

    def disk_seen(self, state: DiskState) -> None:
        """The library's disk is (now) in *state*. Called by the pipeline's loop each poll and
        at start. A Mac-mode library with no download folder holds its downloads while the
        disk is away and lets them go when it's back; one with a folder carries on into it
        (each job decides where it goes when it starts: `_place`)."""
        with self.lock:
            changed = state != self.disk
            self.disk = state
            self._check_hold()
            if changed:
                self._bump()

    def set_store(self, store: LibraryStore) -> None:
        """The library's database moved (backup.Keeper's switch): take its new store, and the
        Mac download folder that goes with it (none in disk mode; a Mac-mode library gets back
        the one it had). Called under the lock, before the queue is released, so nothing
        starts on the old one."""
        with self.lock:
            self.store = store
            try:
                self.folder = store_mod.download_folder(self.library)
            except (StoreError, config.ConfigError) as exc:
                warn(f"{exc} — downloads won't go to a folder on this Mac")
                self.folder = None
            self._check_hold()
            self._bump()
        if self.folder_changed is not None:
            self.folder_changed()

    def _check_hold(self) -> None:
        assert self.store is not None   # set by __post_init__
        nowhere = (self.store.mode == "mac" and self.disk != "present"
                   and self.folder is None)
        if nowhere and HOLD_DISK_AWAY not in self.holds:
            self.hold(HOLD_DISK_AWAY)
        elif not nowhere and HOLD_DISK_AWAY in self.holds:
            self.release(HOLD_DISK_AWAY)

    # ── lifecycle ──

    def start(self) -> None:
        """Load the queue and start what's queued."""
        with self.lock:
            assert self.store is not None
            self.disk = self.store.disk_state()   # before anything is submitted: may hold it
            self._check_hold()
            for dl in self.db.downloads():
                assert dl.id is not None
                if dl.status == "downloading":   # interrupted: yt-dlp resumes its .part
                    dl.status = "queued"
                    self.db.save_download(dl)
                if dl.encode == "encoding":      # interrupted: encoded again from the start
                    dl.encode = ""
                    self.db.save_download(dl)
                self.items[dl.id] = dl
            for dl in sorted(self.items.values(), key=lambda d: (d.position, d.id or 0)):
                if dl.status == "queued":
                    self._submit(dl, keep_place=True)
                elif dl.status == "naming" and not dl.page_title:
                    self._fetch_title(dl)
            self._bump()
        if self.pace_interval > 0:
            # A daemon thread: a missed sample on the way out costs nothing.
            threading.Thread(target=self._pace_loop, name="clipvault-pacer", daemon=True).start()

    def shutdown(self, grace: float = fetcher.STOP_GRACE) -> int:
        """Stop every running download: asked to stop, then killed after *grace* seconds
        (fetcher.Engine.stop). Their rows stay `downloading`, which start() turns back into
        `queued` next time. Returns how many had to be killed."""
        with self.lock:
            self._closing = True
            for timer in self.retry_timers.values():
                timer.cancel()   # the row stays `queued`, so start() queues it next time
            self.retry_timers.clear()
            for download_id in self.pausing:   # stopping anyway: paused, not resumed next time
                self.items[download_id].status = "paused"
                self.db.save_download(self.items[download_id])
            self.pausing.clear()
        return self.engine.stop(grace)

    @property
    def running(self) -> int:
        """Downloads with a yt-dlp running right now."""
        return self.engine.running

    # ── how many at once, and the speed limit ──

    def _pace_loop(self) -> None:
        while True:
            time.sleep(self.pace_interval)
            with self.lock:
                if self._closing:
                    return
                self.pace_tick()

    def pace_tick(self) -> None:
        """One sample: each running download's speed, by site, teaches the lanes; the Pacer
        gets the line-limited ones' total (site-limited downloads hardly load the line, and
        would only blur what it measures). Then the engine's plan is renewed."""
        with self.lock:
            rates: dict[str, list[float]] = {}
            for i, d in self.items.items():
                if d.status == "downloading":
                    rates.setdefault(lanes.site_key(d.url), []).append(
                        self.live[i].rate if i in self.live else 0.0)
            before = self._pace()
            changed = self.lanes.tick(rates)
            classes = self.lanes.classes()
            line = [r for site, rs in rates.items() if classes.get(site) != "site" for r in rs]
            waiting = sum(1 for d in self._waiting_line()
                          if classes.get(lanes.site_key(d.url)) != "site")
            self.pacer.tick(self.clock(), sum(line), len(line), waiting)
            self.engine.slots = self.pacer.count
            self._replan()
            self._ticks += 1
            if changed or self._ticks % SAVE_SPEEDS_EVERY == 0:
                self._save_speeds()
            if self._pace() != before:
                self._bump()

    def _make_plan(self) -> lanes.Plan:
        # Under a cap every download shares it, so no slots go beyond the Pacer's count.
        return lanes.Plan(line_slots=self.pacer.count,
                          site_slots=self.workers if self.limit_mbps is None else 0,
                          classes=self.lanes.classes(), site_max=self.site_max,
                          maxes=dict(self.site_maxes))

    def _replan(self) -> None:
        """A new plan for the engine's picker (swapped whole: it reads it under its own
        lock), and a nudge to start what it now allows."""
        self._plan = self._make_plan()
        self.engine.wake()

    def _pick(self, waiting: list[fetcher.Job], holding: list[fetcher.Job]) -> int | None:
        """The engine's picker, called under the engine's lock: never takes self.lock."""
        return lanes.pick(self._plan, [lanes.site_key(job.url) for job in waiting],
                          [lanes.site_key(job.url) for job in holding])

    def _save_speeds(self) -> None:
        rows = [(site, lane.speed, lane.klass) for site, lane in self.lanes.lanes.items()
                if lane.seconds > 0 and site]
        self.db.save_site_speeds([*rows, ("*", self.lanes.peak, "line")])

    def set_site_max(self, default: int, sites: dict[str, int]) -> None:
        """The most downloads at once from one site, and per-site exceptions."""
        with self.lock:
            self.site_max, self.site_maxes = default, dict(sites)
            self._replan()
            self._bump()

    def set_ytdlp_options(self, sites: dict[str, str]) -> None:
        """The owner's yt-dlp options per site: for each download or title fetch that starts
        from now on, a retry's too. A running download keeps those it started with."""
        self._ytdlp_options = {site: parse_options(text) for site, text in sites.items()}
        self.ytdlp_options = dict(sites)

    def _options_for(self, url: str) -> list[str]:
        # Asked on a job's own thread: takes no lock, and the dict is swapped whole.
        return for_site(lanes.site_key(url), self._ytdlp_options)

    def _sites(self) -> list[dict[str, Any]]:
        """Each site with downloads running or waiting: counts, speed, class and its max."""
        counts: dict[str, list[int]] = {}
        for d in self.items.values():
            if d.status == "downloading":
                counts.setdefault(lanes.site_key(d.url), [0, 0])[0] += 1
        for d in self._waiting_line():
            counts.setdefault(lanes.site_key(d.url), [0, 0])[1] += 1
        out: list[dict[str, Any]] = []
        for site, (running, waiting) in sorted(counts.items()):
            lane = self.lanes.lanes.get(site)
            out.append({"site": site, "running": running, "waiting": waiting,
                        "speed": round(lane.speed, 1) if lane else 0.0,
                        "class": lane.klass if lane else "unknown",
                        "max": self._plan.max_for(site)})
        return out

    def set_limit(self, mbps: float | None) -> tuple[int, int]:
        """Cap the total download speed at *mbps* MB/s, or clear the cap (None). A change
        restarts the running downloads, which resume from their partial files under their
        new share. A cap that leaves more running than its count is the one time a running
        download is stopped: the last to start go back to the front of the queue (`queued`,
        partial files kept) so the total stays under the cap. Returns (restarted, requeued)."""
        mbps = check_limit(mbps)
        with self.lock:
            if mbps == self.limit_mbps:
                return 0, 0
            self.limit_mbps = mbps
            self.pacer.set_limit(_limit_bytes(mbps), self.clock())
            self.engine.slots = self.pacer.count
            self.engine.limit = self.pacer.share
            self._replan()
            keep = self.pacer.count if mbps is not None else None
            moved = self.engine.restart_running(keep)
            self._bump()
            return moved

    def _pace(self) -> dict[str, Any]:
        return {"count": self.pacer.count, "ceiling": self.pacer.ceiling,
                "mode": self.pacer.mode, "speed": round(self.pacer.speed(self.clock()), 1),
                "limit_mbps": self.limit_mbps, "sites": self._sites(),
                "site_max": self.site_max, "site_maxes": dict(self.site_maxes)}

    # ── change notification ──

    def _bump(self) -> None:
        self.version += 1
        self.changed.notify_all()
        if self.after_change is not None:
            self.after_change()

    def notify(self) -> None:
        """Something else the page shows (the pipeline) changed: wake the event stream."""
        with self.lock:
            self._bump()

    @property
    def busy(self) -> bool:
        with self.lock:
            return (any(d.status in ACTIVE and i not in self.held for i, d in self.items.items())
                    or bool(self.fetching))

    def video_settled(self, name: str, path: str) -> None:
        """The pipeline is done with root file *name*, now at *path* (root-relative): an
        imported download that was dropped in as *name* follows it there, on the list or
        cleared off it since."""
        with self.lock:
            self.db.follow_downloads(name, path)
            for dl in self.items.values():
                if dl.status == "imported" and dl.library_path == name:
                    dl.library_path = path
                    self._bump()

    def wait_for_change(self, seen: int, timeout: float) -> int:
        """Block until `version` moves past *seen* (or *timeout*); returns the version."""
        with self.lock:
            self.changed.wait_for(lambda: self.version != seen, timeout=timeout)
            return self.version

    # ── names ──

    def vocabulary(self) -> naming.Vocabulary:
        with self.lock:
            people, collections = self.db.spellings()
            skipped = self.db.skipped_segments()
            accepted = self.db.accepted_spellings()
        return naming.Vocabulary.from_spellings(people, collections, skipped,
                                                naming.accepted_rows(accepted))

    def accept_spelling(self, kind: str, text: str, spelling: str) -> None:
        """The user took the library's *spelling* for *text* (a "did you mean"): take it so
        from now on. ValueError unless that's what the library suggests for *text*."""
        vocab = self.vocabulary()
        if kind not in ("people", "collection"):
            raise ValueError(f"unknown kind: {kind}")
        match = vocab.person(text) if kind == "people" else vocab.collection(text)
        if match.kind != "loose" or match.spelling != spelling:
            raise ValueError(f"{spelling!r} isn't what the library suggests for {text!r}")
        with self.lock:
            self.db.accept_spelling(kind, text.strip(), spelling)

    def remembered(self) -> tuple[list[tuple[str, str, str]], list[str]]:
        """The accepted spellings (kind, text, spelling) and remembered skips, newest first."""
        with self.lock:
            return (self.db.accepted_spellings()[::-1], self.db.skipped_segments()[::-1])

    def forget_spelling(self, kind: str, text: str) -> None:
        with self.lock:
            self.db.forget_spelling(kind, text)

    def remember_skip(self, text: str) -> None:
        """Skip *text* from now on: as a title segment, and as a name among others."""
        text = text.strip()
        if not naming.loose_key(text):
            raise ValueError("nothing to skip")
        with self.lock:
            self.db.remember_skips([(naming.loose_key(text), text)])

    def forget_skip(self, text: str) -> None:
        with self.lock:
            self.db.forget_skips([naming.loose_key(text)])

    def learn_skips(self, page_title: str, roles: list[str]) -> None:
        """A name was saved from `page_title` with these segment roles: remember the segments
        the user skipped, and forget remembered ones they gave a role (`naming.skip_changes`).
        Roles that don't fit the title's segments (it was edited since) teach nothing."""
        segments = naming.split_segments(page_title)
        if len(roles) != len(segments) or not all(r in naming.ROLES for r in roles):
            return
        chosen: list[naming.Role] = [next(r for r in naming.ROLES if r == given)
                                     for given in roles]
        guessed = naming.guess_roles(segments, self.vocabulary())
        remember, forget = naming.skip_changes(segments, guessed, chosen)
        with self.lock:
            self.db.remember_skips([(naming.loose_key(t), t) for t in remember])
            self.db.forget_skips([naming.loose_key(t) for t in forget])

    # ── actions (each raises KeyError for an unknown id, ValueError for a bad request) ──

    def add(self, url: str, name: str, page_title: str = "", to_top: bool = False) -> Download:
        """Queue a named download at the end of the waiting line, or with *to_top* at its
        head (it starts next; one that gets a free slot straight away starts anyway)."""
        url = url.strip()
        if not url:
            raise ValueError("a URL is needed")
        with self.lock:
            key = link_key(url)
            if any(link_key(d.url) == key and d.status in (*PENDING, "naming")
                   for d in self.items.values()):
                raise ValueError("that URL is already in the queue")
            dl = self.db.save_download(Download(url=url, name=name.strip(),
                                                page_title=page_title, status="queued"))
            assert dl.id is not None
            self.items[dl.id] = dl
            self._submit(dl)
            if to_top and dl in self._waiting_line():
                self.move(dl.id, "top")
            self._bump()
            return dl

    def add_bulk(self, urls: list[str]) -> list[Download]:
        """Each new URL waits in `naming` while its title is fetched, to be named by hand."""
        added: list[Download] = []
        with self.lock:
            known = {link_key(d.url) for d in self.items.values() if d.status not in FINISHED}
            for url in dict.fromkeys(u.strip() for u in urls):
                if not url or link_key(url) in known:
                    continue
                known.add(link_key(url))
                dl = self.db.save_download(Download(url=url, status="naming"))
                assert dl.id is not None
                self.items[dl.id] = dl
                self._fetch_title(dl)
                added.append(dl)
            self._bump()
        return added

    def name_item(self, download_id: int, name: str, page_title: str | None = None) -> None:
        """Give a `naming` item its name and queue it."""
        with self.lock:
            dl = self.items[download_id]
            if dl.status != "naming":
                raise ValueError("that download isn't waiting for a name")
            dl.name = name.strip()
            if page_title is not None:
                dl.page_title = page_title
            dl.status, dl.error = "queued", ""
            self.db.save_download(dl)
            self._submit(dl)
            self._bump()

    def retry(self, download_id: int) -> None:
        with self.lock:
            dl = self.items[download_id]
            if dl.status not in ("failed", "cancelled"):
                raise ValueError("only a failed or cancelled download can be retried")
            self._requeue(dl)
            self._bump()

    def move(self, download_id: int, to: str) -> None:
        """Move a download waiting in the queue among its own site's: to the `top` (it's that
        site's next), `up` or `down` one place, or to the `bottom`. Across sites the lanes
        decide who gets a slot (lanes.py), so a move never jumps another site's line. The
        order is kept in the database, so a restart starts them in it. Running downloads
        aren't touched."""
        with self.lock:
            line = self._waiting_line()
            dl = self.items[download_id]
            if dl not in line:
                raise ValueError("only a download waiting in the queue can be moved")
            site = lanes.site_key(dl.url)
            lane = [d for d in line if lanes.site_key(d.url) == site]
            # The site's downloads take the same places in the line, in their new order.
            places = sorted(d.position for d in lane)
            for place, item in zip(places, core.moved(lane, dl, to), strict=True):
                if item.position != place:
                    item.position = place
                    self.db.save_download(item)
            self._reorder()
            self._bump()

    def _waiting_line(self) -> list[Download]:
        """The downloads waiting for a slot, in the order they'll start."""
        line = [d for d in self.items.values()
                if d.status == "queued" and d.id in self.jobs and d.id not in self.retry_timers]
        return sorted(line, key=lambda d: (d.position, d.id or 0))

    def retry_failed(self) -> int:
        """Retry every failed download, in the order they were added. Returns how many."""
        with self.lock:
            failed = [d for d in self.items.values() if d.status == "failed"]
            for dl in failed:
                self._requeue(dl)
            if failed:
                self._bump()
            return len(failed)

    def _requeue(self, dl: Download) -> None:
        """Back in the queue by hand: the automatic retries start counting again."""
        dl.status, dl.error, dl.retries = "queued", "", 0
        self.db.save_download(dl)
        self._submit(dl)

    def set_auto_retry(self, on: bool) -> int:
        """Turn automatic retries on or off. Off drops the downloads waiting for theirs
        straight into `failed`. Returns how many it dropped."""
        with self.lock:
            self.auto_retry = on
            dropped = 0
            if not on:
                for download_id in list(self.retry_timers):
                    self.retry_timers.pop(download_id).cancel()
                    dl = self.items[download_id]
                    dl.status = "failed"
                    self.db.save_download(dl)
                    dropped += 1
            self._bump()
            return dropped

    def _schedule_retry(self, dl: Download) -> bool:
        """A download just failed: with auto_retry on and retries left, keep it `queued`
        and put it back at the end of the queue after retry_delay. Called under the lock."""
        assert dl.id is not None
        if not self.auto_retry or dl.retries >= MAX_RETRIES or self._closing:
            return False
        dl.status = "queued"
        dl.retries += 1
        download_id = dl.id

        def due() -> None:
            with self.lock:
                if self.retry_timers.get(download_id) is not timer or self._closing:
                    return   # dropped, cancelled or removed since
                del self.retry_timers[download_id]
                item = self.items.get(download_id)
                if item is not None and item.status == "queued":
                    self._submit(item)
                    self._bump()

        timer = threading.Timer(self.retry_delay, due)
        timer.daemon = True
        self.retry_timers[download_id] = timer
        timer.start()
        return True

    def cancel(self, download_id: int) -> None:
        with self.lock:
            dl = self.items[download_id]
            timer = self.retry_timers.pop(download_id, None)
            if timer is not None:   # waiting for an automatic retry
                timer.cancel()
                dl.status = "cancelled"
                self.db.save_download(dl)
                self._bump()
                return
            if dl.status == "paused" or download_id in self.held:
                self.held.discard(download_id)
                dl.status = "cancelled"
                self.db.save_download(dl)
                self._bump()
                return
            job = self.jobs.get(download_id)
            if job is None:
                raise ValueError("that download isn't running")
            self.pausing.discard(download_id)
            self.engine.cancel(job)
            if dl.status == "queued":   # never started: its job ends without running
                dl.status = "cancelled"
                self.db.save_download(dl)
                self._bump()

    def pause(self, download_id: int) -> None:
        """Take a queued or running download out of the engine until resume(): a running
        one is stopped (it becomes `paused` once its yt-dlp has ended), and its partial files
        stay for yt-dlp to carry on from."""
        with self.lock:
            dl = self.items[download_id]
            if dl.status not in ACTIVE:
                raise ValueError("only a queued or running download can be paused")
            self._pause(dl)
            self._bump()

    def _pause(self, dl: Download) -> None:
        assert dl.id is not None
        if dl.id in self.held:   # held out of the engine already: paused, not put back
            self.held.discard(dl.id)
            dl.status = "paused"
            self.db.save_download(dl)
            return
        timer = self.retry_timers.pop(dl.id, None)
        if timer is not None:   # waiting out an automatic retry's delay: not in the engine
            timer.cancel()
        else:
            job = self.jobs.get(dl.id)
            if job is None:
                return
            if dl.status == "downloading":
                self.pausing.add(dl.id)   # _on_done makes it `paused`
                self.engine.cancel(job)
                return
            # Waiting for a slot: it never starts, and its job's end is old news.
            del self.jobs[dl.id]
            self.engine.cancel(job)
        dl.status = "paused"
        self.db.save_download(dl)

    def pause_all(self) -> int:
        """Pause every queued and running download. Returns how many."""
        with self.lock:
            line = [d for d in self.items.values()
                    if d.status in ACTIVE and d.id not in self.pausing
                    and d.id not in self.holding]
            for dl in line:
                self._pause(dl)
            if line:
                self._bump()
            return len(line)

    def resume(self, download_id: int) -> None:
        """A paused download back in its site's line, at the place it had."""
        with self.lock:
            dl = self.items[download_id]
            if dl.status != "paused":
                raise ValueError("that download isn't paused")
            self._resume(dl)
            self._reorder()
            self._bump()

    def resume_all(self) -> int:
        """Resume every paused download, in the queue's order. Returns how many."""
        with self.lock:
            paused = sorted((d for d in self.items.values() if d.status == "paused"),
                            key=lambda d: (d.position, d.id or 0))
            for dl in paused:
                self._resume(dl)
            if paused:
                self._reorder()
                self._bump()
            return len(paused)

    def _resume(self, dl: Download) -> None:
        dl.status, dl.error = "queued", ""
        self.db.save_download(dl)
        self._submit(dl, keep_place=True)

    def _reorder(self) -> None:
        """The engine's waiting line in `position` order (after a download rejoined it)."""
        self.engine.reorder([self.jobs[d.id] for d in self._waiting_line() if d.id is not None])

    # ── holding the queue (backup.py) ──

    def hold(self, reason: str) -> None:
        """Hold the queue for *reason*: nothing starts, and every queued or running download
        leaves the engine (a running one is stopped; its partial files stay), still `queued`,
        until release() lifts the last reason. Paused and naming rows are left as they are.
        Holding again for another reason only adds the reason."""
        with self.lock:
            first = not self.holds
            self.holds.add(reason)
            if not first:
                self._bump()
                return
            for dl in list(self.items.values()):
                if dl.status not in ACTIVE or dl.id is None or dl.id in self.pausing:
                    continue
                timer = self.retry_timers.pop(dl.id, None)
                job = self.jobs.get(dl.id)
                if timer is not None:      # waiting out a retry delay: not in the engine
                    timer.cancel()
                    dl.status = "queued"
                    self.held.add(dl.id)
                elif job is not None and dl.status == "downloading":
                    self.holding.add(dl.id)   # _on_done makes it `queued` and held
                    self.engine.cancel(job)
                elif job is not None:      # waiting for a slot: its end is old news
                    del self.jobs[dl.id]
                    self.engine.cancel(job)
                    self.held.add(dl.id)
                self.db.save_download(dl)
            self._bump()

    def release(self, reason: str) -> None:
        """Lift *reason*; once none is left, the held downloads rejoin the queue in their
        places (what was running first, as after a restart)."""
        with self.lock:
            self.holds.discard(reason)
            if self.holds:
                self._bump()
                return
            back = sorted((self.items[i] for i in self.held
                           if i in self.items and self.items[i].status == "queued"),
                          key=lambda d: (d.position, d.id or 0))
            self.held.clear()
            for dl in back:
                self._submit(dl, keep_place=True)
            self._reorder()
            self._bump()

    def settle(self, grace: float = fetcher.STOP_GRACE) -> None:
        """Wait for the downloads hold() stopped to end (killed after *grace* seconds), so
        nothing writes to the database or a job folder afterwards. Not under the lock: their
        ends take it."""
        for kill in (False, True):
            end = time.monotonic() + grace
            while self.engine.running and time.monotonic() < end:
                time.sleep(0.05)
            if not self.engine.running or kill:
                break
            self.engine.kill_running()
        with self.lock:
            self.changed.wait_for(lambda: not self.holding, timeout=grace)

    def reload(self) -> None:
        """Read the queue again from the database (its connection was reopened on another
        file: backup.Keeper.reopen). Call it under the lock, held. The queued rows are held
        until release(), like everything else; anything still under way from before is
        forgotten (its news is dropped: _job_item, _generation)."""
        with self.lock:
            for timer in self.retry_timers.values():
                timer.cancel()
            self.retry_timers.clear()
            for job in self.jobs.values():
                self.engine.cancel(job)
            self.jobs.clear()
            self.items.clear()
            self.live.clear()
            self.fetching.clear()
            self.pausing.clear()
            self.holding.clear()
            self.held.clear()
            self._generation += 1
            self._places.clear()   # ids may name other downloads in the other copy
            for dl in self.db.downloads():
                assert dl.id is not None
                if dl.status == "downloading":   # left running by whoever wrote this copy
                    dl.status = "queued"
                    self.db.save_download(dl)
                if dl.encode == "encoding":
                    dl.encode = ""
                    self.db.save_download(dl)
                self.items[dl.id] = dl
            for dl in sorted(self.items.values(), key=lambda d: (d.position, d.id or 0)):
                if dl.status == "queued":
                    self._submit(dl, keep_place=True)
                elif dl.status == "naming" and not dl.page_title:
                    self._fetch_title(dl)
            self._replan()
            self._bump()

    def remove(self, download_id: int) -> None:
        """Forget a download that isn't running. Its files, wherever they are, stay put."""
        with self.lock:
            if download_id not in self.items:
                raise KeyError(download_id)
            if (download_id in self.jobs or download_id in self.retry_timers
                    or download_id in self.held):
                raise ValueError("cancel it first")
            self._forget(self.items[download_id])
            del self.items[download_id]
            self.live.pop(download_id, None)
            self._bump()

    def _forget(self, dl: Download) -> None:
        """Off the list. A download that got somewhere stays on record, so the same link
        pasted again can say so; the rest go."""
        assert dl.id is not None
        self._places.pop(dl.id, None)
        if dl.status in ("downloaded", "imported"):
            self.db.clear_download(dl.id)
        else:
            self.db.delete_download(dl.id)

    def seen(self, url: str) -> list[dict[str, Any]]:
        """Earlier downloads of the same video (by link_key), newest first, each with where
        it is now and whether it's still there."""
        if not url.strip():
            return []
        return self.known([url])[link_key(url)][0]

    def active(self, url: str) -> list[dict[str, Any]]:
        """Downloads of the same video (by link_key) not in the library yet, oldest first:
        still in the queue, or downloaded and in the root waiting for the pipeline (status
        `waiting`) or being encoded (`encoding`)."""
        if not url.strip():
            return []
        return self.known([url])[link_key(url)][1]

    def known(self, urls: list[str]) -> dict[str, tuple[list[dict[str, Any]], list[dict[str, Any]]]]:
        """`seen` and `active` for many links at once, keyed by each one's link_key: one
        pass over the downloads, for the extension's check of a whole listing page."""
        found: dict[str, tuple[list[dict[str, Any]], list[dict[str, Any]]]] = {
            link_key(u): ([], []) for u in urls if u.strip()}
        assert self.store is not None   # set by __post_init__
        disk_ready = self.store.disk_ready()
        with self.lock:
            for dl in reversed(self.db.downloads(include_cleared=True)):
                hit = found.get(link_key(dl.url)) if dl.status in ("downloaded", "imported") else None
                if hit is None:
                    continue
                stage = self._unsorted(dl) if dl.status == "imported" else None
                where = dl.library_path if dl.status == "imported" else dl.file
                present = False
                if stage is None:
                    if dl.status == "downloaded" and dl.file and Path(dl.file).is_file():
                        present = True
                    elif now := self._video_now(dl, disk_ready):
                        where, present = now, True
                elif dl.id not in self.items:   # cleared off the list before it was filed
                    hit[1].append({"status": stage, "name": dl.name})
                hit[0].append({"added_at": dl.added_at, "name": dl.name, "status": dl.status,
                               "where": where, "present": present, "stage": stage})
            for d in self.items.values():
                hit = found.get(link_key(d.url))
                if hit is None:
                    continue
                if d.status in (*PENDING, "naming"):
                    hit[1].append({"status": d.status, "name": d.name})
                elif d.status == "imported" and (stage := self._unsorted(d)):
                    hit[1].append({"status": stage, "name": d.name})
        return found

    def _video_now(self, dl: Download, disk_ready: bool) -> str:
        """Where a past download's video is in the library ('' = it isn't): where the download
        was filed, else the video it was merged into, else a copy with its name (one that
        replaced it, or the one kept). While the disk is away the database's word is taken:
        an unplugged disk doesn't mean the video is gone."""
        def there(video: Video | None) -> bool:
            return (video is not None and video.status != "missing"
                    and (not disk_ready or (self.library / video.path).is_file()))

        path = dl.library_path
        if path and there(self.db.get(path)):
            return path
        merged = self.db.merged_into(path) if path else ""
        for name in (merged, Path(path).name):
            for copy in self.db.same_video(Path(name).stem) if name else []:
                if there(copy):
                    return copy.path
        return next((c.path for c in self.db.same_video(dl.name) if there(c)), "")

    def _unsorted(self, dl: Download) -> str | None:
        """For an imported download: `waiting` while its file sits in the root for the
        pipeline, `encoding` while the pipeline has it (renamed `.processing`), else None.
        The pipeline moves `library_path` along once it files the video (video_settled)."""
        path = dl.library_path
        if not path or "/" in path:
            return None
        if (self.library / path).is_file():
            return "waiting"
        if (self.library / f"{path}.processing").is_file():
            return "encoding"
        return None

    def on_the_way(self) -> list[dict[str, Any]]:
        """Named downloads not in the library yet and not in its root: queued, downloading,
        or downloaded elsewhere (the Mac download folder, a name clash) waiting to be imported."""
        with self.lock:
            return [{"name": d.name, "stage": d.status, "download_id": i,
                     "percent": self.live.get(i, _Live()).percent if d.status == "downloading"
                     else None}
                    for i, d in self.items.items()
                    if d.name and d.status in (*PENDING, "downloaded")]

    def clear_finished(self) -> int:
        with self.lock:
            done = [i for i, d in self.items.items() if d.status in FINISHED]
            for i in done:
                self._forget(self.items[i])
                del self.items[i]
                self.live.pop(i, None)
            self._bump()
            return len(done)

    def waiting(self) -> list[Download]:
        """Downloaded files not yet in the library (in the Mac download folder, or a name clash)."""
        with self.lock:
            return [d for d in self.items.values()
                    if d.status == "downloaded" and d.file and Path(d.file).is_file()]

    def to_encode(self) -> list[Download]:
        """Downloads waiting in the Mac download folder that no encode has taken yet, in the
        queue's order: what the pipeline encodes while the library's disk is away
        (cli.encode_away)."""
        with self.lock:
            found = [d for d in self.items.values()
                     if d.status == "downloaded" and d.encode == "" and d.file
                     and not Path(d.file).is_relative_to(self.library) and Path(d.file).is_file()]
            return sorted(found, key=lambda d: (d.position, d.id or 0))

    def set_encode(self, download_id: int, state: str, note: str = "", file: Path | None = None,
                   **measured: Any) -> None:
        """Record a Mac-folder encode's *state* (db.ENCODE_STATES) and *note*; with *file*, where
        the download's video now is (an encode can change its extension), and with *measured*,
        what the encode found (source_height, original_size, backend, fingerprint). A download
        removed from the list meanwhile is left alone."""
        with self.lock:
            dl = self.items.get(download_id)
            if dl is None:
                return
            dl.encode, dl.encode_note = state, note
            if file is not None:
                dl.file = str(file)
            for key, value in measured.items():
                setattr(dl, key, value)
            self.db.save_download(dl)
            self._bump()

    def import_waiting(self) -> tuple[int, list[str]]:
        """Move every waiting download, and its sidecar files, into the library root:
        (moved, problems; a sidecar that couldn't move is a problem, its video still moved). ValueError
        (the page's 409) while the library's disk isn't there to move them onto."""
        problem = self._library_problem()
        if problem:
            raise ValueError(f"Nothing can be moved into the library while its disk is away: "
                             f"{problem}")
        moved, problems = 0, []
        for dl in self.waiting():
            if dl.encode == "encoding":
                # Its encode finishes first (the disk came back during it); it moves next time.
                problems.append(f"{Path(dl.file).name} is still being encoded — move it in "
                                "once that's done")
                continue
            try:
                problems.extend(self._import(dl, Path(dl.file)))
                moved += 1
            except OSError as exc:
                problems.append(str(exc))
                with self.lock:
                    dl.error = str(exc)
                    self.db.save_download(dl)
        with self.lock:
            self._bump()
        return moved, problems

    def _library_problem(self) -> str:
        """Why the library root mustn't be written to now ('' = it may): see LibraryStore."""
        assert self.store is not None   # set by __post_init__
        return self.store.disk_problem()

    def _import(self, dl: Download, file: Path) -> list[str]:
        """Move *file* into the library root, and the sidecars that belong to it: those left
        in its job folder (the root's `_incoming/<id>/`, or the one a Mac download folder keeps
        beside the video, `_deliver`). The video's move decides the row; a sidecar that can't
        move stays where it is, and its reason is returned (and noted on the row)."""
        problem = self._library_problem()
        if problem:
            raise OSError(problem)
        sidecars: Path | None = None
        if file.parent.parent == self.staging:
            sidecars = file.parent
        else:   # a Mac folder's video: its sidecars wait in its job folder beside it
            mine = file.parent / INCOMING_DIR / str(dl.id)
            try:
                if (mine / fetcher.JOB_MARKER).read_text(encoding="utf-8") == job_owner(dl):
                    sidecars = mine
            except OSError:
                pass   # none (made before sidecars were kept, or another download's folder)
        if dl.encode == "encoded":
            final = self._move_in_encoded(dl, file)
        else:
            final = move_file(file, self.library)
        notes = self._move_sidecars(sidecars, self.library) if sidecars is not None else []
        with self.lock:
            dl.status, dl.error, dl.file = "imported", "; ".join(notes), ""
            dl.library_path = final.relative_to(self.library).as_posix()
            self.db.save_download(dl)
        return notes

    def _move_in_encoded(self, dl: Download, file: Path) -> Path:
        """Move a download encoded in the Mac folder into the root, its row saying it's already
        compressed, so the pipeline tags, compares and files it but never encodes it again
        (cli.already_done). The row is written before the file moves, as -A does (cli.adopt):
        a poll in between would otherwise take the file for new input. A move that fails puts
        the row back as it was."""
        dest_rel = file.name
        before = self.db.get(dest_rel)
        st = file.stat()
        row = Video(path=dest_rel, status="compressed", size=st.st_size, mtime=st.st_mtime,
                    source_height=dl.source_height, original_size=dl.original_size,
                    backend=dl.backend, fingerprint=dl.fingerprint)
        self.db.upsert(row)
        try:
            final = move_file(file, self.library)
        except OSError:
            if before is not None:
                self.db.upsert(before)
            else:
                self.db.remove(dest_rel)
            raise
        # A move across disks may round the mtime; keep the pair a hand rename is matched by.
        st = final.stat()
        if (row.size, row.mtime) != (st.st_size, st.st_mtime):
            row.size, row.mtime = st.st_size, st.st_mtime
            self.db.upsert(row)
        self.db.log_event(dest_rel, "moved in", "encoded on the Mac while the disk was away")
        return final

    def _move_sidecars(self, folder: Path, dest_dir: Path) -> list[str]:
        """Move a job folder's other files into *dest_dir*, never overwriting; returns why
        any couldn't move (a subtitle isn't worth failing the video over). Removes the folder
        once nothing but its marker is left."""
        notes: list[str] = []
        for extra in fetcher.finished_files(folder):
            try:
                move_file(extra, dest_dir)
            except OSError as exc:
                notes.append(f"{extra.name} stayed in {folder}: {exc}")
        try:
            if any(p.name != fetcher.JOB_MARKER for p in folder.iterdir()):
                return notes   # something stayed: its marker keeps it this download's
            (folder / fetcher.JOB_MARKER).unlink(missing_ok=True)
            folder.rmdir()
        except OSError:
            pass
        return notes

    # ── the engine ──

    def _submit(self, dl: Download, keep_place: bool = False) -> None:
        """Into the engine's line: at the back (its `position` after every other's), or
        where it was (*keep_place*: loading the queue at start)."""
        assert dl.id is not None
        if not keep_place:
            dl.position = 1 + max((d.position for d in self.items.values()), default=0)
            self.db.save_download(dl)
        self.live[dl.id] = _Live()
        if self.holds:   # nothing starts while held: release() submits it
            self.held.add(dl.id)
            return
        owner = job_owner(dl)
        # The folder is the root's until the job starts: _place (asked first) settles it.
        job = fetcher.Job(id=dl.id, url=dl.url, folder=self.staging / str(dl.id),
                          name=dl.name or None)
        job.blocked = lambda: self._place(job)
        job.claim = lambda: self._claim(job.folder, owner)
        job.options = lambda: self._options_for(job.url)
        self.jobs[dl.id] = job
        self.engine.submit(job)

    def _place(self, job: fetcher.Job) -> str:
        """Job.blocked: choose where the job runs, when it starts (and again on each restart).
        Returns why it can't ('' = it can). Runs on the job's thread, so it takes no lock.

        In order: a download whose job folder on the Mac already holds its files (the marker
        names it: it started there, maybe before a restart) goes on there; one that started
        in the library root this run goes on there, so a disk that's away fails it as it
        always did; otherwise the root while the disk is there, else the Mac folder, else
        nothing: the disk's reason. (After a restart a download whose partial files are on the
        away disk starts afresh in the Mac folder; the old ones stay in the root's
        `_incoming/<id>/` untouched.)"""
        assert isinstance(job.id, int) and self.store is not None
        dl = self.items.get(job.id)
        folder = self.folder
        base = self._places.get(job.id)
        state = self.store.disk_state()
        if base is None and folder is not None and dl is not None:
            mine = folder / INCOMING_DIR / str(job.id)
            try:
                if ((mine / fetcher.JOB_MARKER).read_text(encoding="utf-8") == job_owner(dl)
                        and any(p.name != fetcher.JOB_MARKER for p in mine.iterdir())):
                    base = folder
            except OSError:
                pass
        if base is None:
            if state == "present":
                base = self.library
            elif folder is not None:
                base = folder
        if base is None or (base == self.library and state != "present"):
            return self.store.disk_problem(state)
        if base != self.library:
            try:
                store_mod.ensure_download_folder(base)
            except OSError as exc:
                return f"Can't use the download folder {base}: {exc}"
        problem = self._library_problem() if base == self.library else ""
        if not problem:
            self._places[job.id] = base
            job.folder = base / INCOMING_DIR / str(job.id)
        return problem

    def _claim(self, folder: Path, owner: str) -> str:
        """Job.claim: the folder is this download's before it starts (claim_folder)."""
        try:
            trashed = claim_folder(folder, owner)
        except (OSError, RuntimeError) as exc:
            return (f"{folder} holds another download's files, and they couldn't go to the "
                    f"Trash ({exc})")
        if trashed is not None:
            warn(f"{folder} held another download's files: sent them to the Trash as "
                 f"“{trashed.name}”, and started this one afresh")
        return ""

    def _fetch_title(self, dl: Download) -> None:
        assert dl.id is not None
        download_id, url, generation = dl.id, dl.url, self._generation
        self.fetching.add(download_id)

        def work() -> None:
            with self._titles:
                if self._closing:
                    return
                try:
                    options = self._options_for(url)
                    title = (self.title_fetcher(url, options=options) if options
                             else self.title_fetcher(url))
                    error = ""
                except RuntimeError as exc:
                    title, error = "", str(exc)
            with self.lock:
                if self._closing or self._generation != generation:
                    return   # the database may already be closed (or swapped); start() or
                             # reload() fetches it again
                self.fetching.discard(download_id)
                item = self.items.get(download_id)
                if item is not None and item.status == "naming":
                    item.page_title, item.error = title, error
                    self.db.save_download(item)
                self._bump()

        threading.Thread(target=work, name=f"clipvault-title-{download_id}", daemon=True).start()

    def _job_item(self, job: fetcher.Job) -> Download | None:
        download_id = job.id
        assert isinstance(download_id, int)
        if self.jobs.get(download_id) is not job:
            return None   # retried since; this is the old job's news
        return self.items.get(download_id)

    def _on_start(self, job: fetcher.Job) -> None:
        with self.lock:
            dl = self._job_item(job)
            if dl is not None and not self._closing:
                dl.status = "downloading"
                self.db.save_download(dl)
                self._bump()

    def _on_requeue(self, job: fetcher.Job) -> None:
        with self.lock:
            dl = self._job_item(job)
            if dl is not None and dl.id is not None and not self._closing:
                dl.status = "queued"
                self.db.save_download(dl)
                self._bump()

    def _on_line(self, job: fetcher.Job, _line: str, prog: fetcher.Progress | None) -> None:
        if prog is None:
            return
        with self.lock:
            dl = self._job_item(job)
            if dl is not None and dl.id is not None:
                self.live[dl.id] = _Live(prog.percent, prog.speed, prog.eta, prog.rate)
                self._bump()

    def _on_done(self, job: fetcher.Job) -> None:
        with self.lock:
            dl = self._job_item(job)
            if dl is None or dl.id is None or self._closing:
                return   # shutting down: the row keeps its status, to resume next time
            del self.jobs[dl.id]
            self.pacer.finished(self.clock())
            self.engine.slots = self.pacer.count
            self._replan()
            if job.cancelled and dl.id in self.holding:   # held: back in line on release
                dl.status = "queued"
                self.holding.discard(dl.id)
                if self.holds:
                    self.held.add(dl.id)
                else:   # released while it stopped
                    self._submit(dl, keep_place=True)
                    self._reorder()
            elif job.cancelled:
                dl.status = "paused" if dl.id in self.pausing else "cancelled"
                self.pausing.discard(dl.id)
            elif job.returncode != 0:
                dl.status = "failed"
                dl.error = job.tail[-1] if job.tail else f"yt-dlp exited {job.returncode}"
                base = job.folder.parent.parent
                if not base.is_dir():
                    dl.error = f"{base} isn't there — is its disk connected?"
            else:
                self.holding.discard(dl.id)
                self._deliver(dl, job.folder)
            if dl.status == "failed":
                self._schedule_retry(dl)
            if dl.status in ("downloaded", "imported", "cancelled"):
                self._places.pop(dl.id, None)
            self.db.save_download(dl)
            self._bump()

    def _deliver(self, dl: Download, folder: Path) -> None:
        """A finished job's file, out of its folder: into the library root (it ran there), or
        its Mac download folder. Called under the lock."""
        video = _video_of(fetcher.finished_files(folder))
        if video is None:
            dl.status, dl.error = "failed", "yt-dlp finished but left no video file"
            return
        dl.status, dl.error, dl.file = "downloaded", "", str(video)
        try:
            base = folder.parent.parent
            if base == self.library:
                self._import(dl, video)
                return
            final = move_file(video, base)
            dl.file = str(final)
            # Its sidecars stay in the job folder, with its marker, as this download's: "Move
            # into library" takes them along. Nothing else left: the folder goes.
            if not fetcher.finished_files(folder):
                self._move_sidecars(folder, base)
        except OSError as exc:
            dl.error = f"{exc} — left in {folder}"

    # ── what the UI shows ──

    def snapshot(self) -> dict[str, Any]:
        with self.lock:
            rows: list[dict[str, Any]] = []
            for i, dl in self.items.items():
                live = self.live.get(i, _Live())
                rows.append({
                    "id": i, "url": dl.url, "name": dl.name, "page_title": dl.page_title,
                    "status": dl.status, "error": dl.error, "file": dl.file,
                    "library_path": dl.library_path, "added_at": dl.added_at,
                    "fetching": i in self.fetching,
                    "pausing": i in self.pausing,
                    "retries": dl.retries, "retry_waiting": i in self.retry_timers,
                    "held": i in self.held or i in self.holding,
                    "position": dl.position,
                    "percent": 100.0 if dl.status in ("downloaded", "imported") else live.percent,
                    "speed": live.speed if dl.status == "downloading" else "",
                    "eta": live.eta if dl.status == "downloading" else "",
                    "site": lanes.site_key(dl.url),
                    "encode": dl.encode, "encode_note": dl.encode_note,
                })
            return {
                "version": self.version,
                "library": str(self.library),
                "library_name": self.library_name,
                "target": str(self.target),
                "library_disk": self.disk,
                "download_folder": str(self.folder) if self.folder is not None else None,
                "downloads": rows,
                "overall": _overall(rows),
                "pace": self._pace(),
                "auto_retry": {"on": self.auto_retry, "max_retries": MAX_RETRIES,
                               "delay": self.retry_delay},
                "hold": sorted(self.holds),
            }


def check_limit(mbps: float | None) -> float | None:
    """A speed limit as given (MB/s): None or 0 means none; anything else must be a positive
    number. Raises ValueError."""
    if mbps is None or mbps == 0:
        return None
    if not math.isfinite(mbps) or mbps < 0:
        raise ValueError("the speed limit must be a positive number of MB/s")
    return float(mbps)


def _limit_bytes(mbps: float | None) -> float | None:
    return None if mbps is None else mbps * pacing.MB


def _overall(rows: list[dict[str, Any]]) -> dict[str, Any]:
    """The batch's progress: what's queued, running or finished since it was last cleared,
    counting a running download by its percentage. Failed and cancelled ones don't count."""
    counted = [r for r in rows if r["status"] in (*PENDING, "downloaded", "imported")]
    done = sum(1 for r in counted if r["status"] in ("downloaded", "imported"))
    running = [r for r in counted if r["status"] == "downloading"]
    progress = done + sum(r["percent"] / 100 for r in running)
    return {
        "total": len(counted), "done": done, "running": len(running),
        "queued": sum(1 for r in counted if r["status"] == "queued"),
        "paused": sum(1 for r in counted if r["status"] == "paused"),
        "failed": sum(1 for r in rows if r["status"] == "failed"),
        "naming": sum(1 for r in rows if r["status"] == "naming"),
        "percent": round(100 * progress / len(counted), 1) if counted else 0.0,
        "speed": sum(fetcher.rate_bytes(r["speed"]) for r in running),
    }

