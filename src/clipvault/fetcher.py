"""Runs yt-dlp downloads for clipvault's web server.

yt-dlp (with aria2c doing the transfer) runs in worker threads, at most `slots` at a time
(changeable while it runs), and reports through callbacks rather than printing. Every output line is passed on; lines
that carry progress are parsed into a Progress first. Callbacks run on worker threads, so
whatever they touch must be thread-safe (the download manager takes its lock).

Each job writes into its own folder (`Job.folder`), so the finished file is whatever is left
there that isn't a partial — no need to predict the extension yt-dlp picks, or the title it
names an unnamed download after.
"""

from __future__ import annotations

import re
import subprocess
import threading
import time
from collections import deque
from collections.abc import Callable, Sequence
from concurrent.futures import Future
from dataclasses import dataclass, field
from pathlib import Path

from toolboxcli._common.tooling import detached_kwargs, terminate_tree

# yt-dlp runs aria2c with its live readout on and its summary off. Into a pipe the readout is
# buffered until aria2c exits, so the page saw 0% and then 100%. A one-line summary every
# second is flushed as it goes, and _ARIA2C_RE reads its "[#id 3MiB/9MiB(30%) … DL:…]" line.
# These come after yt-dlp's own aria2c options, so they win.
ARIA2C_ARGS = "aria2c:-x 16 -k 1M --summary-interval=1 --show-console-readout=false"
# The rest of each summary: banner, rules and the file name. Kept out of a job's tail, whose
# last line is shown as the reason a download failed.
_SUMMARY_NOISE = re.compile(r"^(?:\*\*\* Download Progress Summary|[=-]{20,}$|FILE: )")
TAIL_LINES = 15
# How long a quitting Engine.stop() lets yt-dlp and aria2c wind down before killing them.
STOP_GRACE = 3.0


# What yt-dlp and aria2c leave behind mid-download; never mistaken for the finished file.
PARTIAL_SUFFIXES = (".part", ".ytdl", ".aria2", ".temp", ".tmp")


# ── Progress lines ───────────────────────────────────────────────────


@dataclass(frozen=True)
class Progress:
    """Where a running download is, as read from one line of its output."""

    percent: float
    speed: str = ""     # as the tool printed it: "4.2MiB/s"
    eta: str = ""       # "00:05", "4m50s"

    @property
    def rate(self) -> float:
        """The speed in bytes per second; 0 when it couldn't be read."""
        return rate_bytes(self.speed)


# yt-dlp's own downloader (with --newline):
#   [download]  45.3% of ~  10.00MiB at    1.23MiB/s ETA 00:05 (frag 3/10)
_YTDLP_RE = re.compile(
    r"\[download\]\s+(?P<pct>\d+(?:\.\d+)?)%"
    r"(?:.*?\bat\s+(?P<speed>\S+/s))?(?:.*?\bETA\s+(?P<eta>[\d:]+))?"
)
# aria2c, which yt-dlp hands the download to here:
#   [#2089b0 400.0KiB/33.2MiB(1%) CN:16 DL:4.2MiB ETA:4m50s]
_ARIA2C_RE = re.compile(
    r"\[#\w+\s+\S+?\((?P<pct>\d+(?:\.\d+)?)%\)"
    r"(?:.*?\bDL:(?P<speed>[\d.]+\w*))?(?:.*?\bETA:(?P<eta>\w+))?"
)


def parse_progress(line: str) -> Progress | None:
    """A Progress from a yt-dlp or aria2c status line, or None for any other line."""
    for pattern, per_second in ((_YTDLP_RE, ""), (_ARIA2C_RE, "/s")):
        m = pattern.search(line)
        if m:
            speed = m.group("speed") or ""
            return Progress(
                percent=min(float(m.group("pct")), 100.0),
                speed=f"{speed}{per_second}" if speed and per_second else speed,
                eta=m.group("eta") or "",
            )
    return None


_UNITS = {"": 1, "B": 1, "K": 1e3, "M": 1e6, "G": 1e9, "KI": 1024, "MI": 1024**2, "GI": 1024**3}
_RATE_RE = re.compile(r"^([\d.]+)\s*([KMG]?I?)B?/S$")


def rate_bytes(speed: str) -> float:
    """A printed speed ("4.2MiB/s", "1.5MB/s", "800KiB/s") in bytes per second; 0 if unread."""
    m = _RATE_RE.match(speed.strip().upper())
    if not m or m.group(2) not in _UNITS:
        return 0.0
    try:
        return float(m.group(1)) * _UNITS[m.group(2)]
    except ValueError:
        return 0.0


# ── Commands ─────────────────────────────────────────────────────────


def _template_text(text: str) -> str:
    # -o is a yt-dlp template: a literal % must be doubled, or "100% Done" (or a folder
    # with a % in it) would be read as a broken template field.
    return text.replace("%", "%%")


def output_template(folder: Path, name: str | None) -> str:
    stem = _template_text(name) if name else "%(title)s"
    return f"{_template_text(str(folder))}/{stem}.%(ext)s"


def build_command(url: str, folder: Path, name: str | None,
                  limit: int | None = None, options: Sequence[str] = ()) -> list[str]:
    """yt-dlp's command; --newline makes it print one progress line per update. *limit*
    caps this download at that many bytes per second: aria2c's --max-download-limit, and
    yt-dlp's --limit-rate for what yt-dlp fetches itself (HLS, DASH fragments).
    *options* are the owner's for the site (ytdlp_options): first, so clipvault's own win."""
    aria2c_args = ARIA2C_ARGS
    capped: list[str] = []
    if limit is not None:
        aria2c_args += f" --max-download-limit={limit}"
        capped = ["--limit-rate", str(limit)]
    return [
        "yt-dlp",
        *options,
        "--newline",
        *capped,
        "--external-downloader", "aria2c",
        "--external-downloader-args", aria2c_args,
        "-o", output_template(folder, name),
        url,
    ]


def fetch_title(url: str, timeout: float = 120, options: Sequence[str] = ()) -> str:
    """The page's title, as yt-dlp reads it, without downloading anything, with the
    owner's *options* for the site. Raises RuntimeError with yt-dlp's last line of output when it can't."""
    try:
        result = subprocess.run(
            ["yt-dlp", *options, "--skip-download", "--no-warnings", "--no-playlist",
             "--print", "title", url],
            stdin=subprocess.DEVNULL, capture_output=True, text=True, encoding="utf-8",
            errors="replace", timeout=timeout, check=False,
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise RuntimeError(str(exc)) from exc
    lines = [ln.strip() for ln in result.stdout.splitlines() if ln.strip()]
    if result.returncode != 0 or not lines:
        errors = [ln.strip() for ln in result.stderr.splitlines() if ln.strip()]
        raise RuntimeError(errors[-1] if errors else f"yt-dlp exited {result.returncode}")
    return lines[0]


def check_options(options: Sequence[str], timeout: float = 20) -> str:
    """What yt-dlp itself has against *options* (ytdlp_options.parse), '' for nothing. Run without a
    link it reads its options, then stops for want of one. An option without a value is tried
    alone: before another, one that needs a value would take that for it. A yt-dlp that can't be
    asked says nothing."""
    flags = [o for o in options if "=" not in o]
    for tried in ([o for o in options if "=" in o], *([f] for f in flags)):
        if not tried:
            continue
        try:
            result = subprocess.run(
                ["yt-dlp", "--ignore-config", *tried], stdin=subprocess.DEVNULL,
                capture_output=True, text=True, encoding="utf-8", errors="replace",
                timeout=timeout, check=False)
        except (OSError, subprocess.TimeoutExpired):
            return ""
        errors = [ln.partition("error:")[2].strip() for ln in result.stderr.splitlines()
                  if "error:" in ln]
        if result.returncode != 0 and errors and "at least one URL" not in errors[-1]:
            return errors[-1]
    return ""


# A job folder's marker: which download the folder belongs to (downloads.claim_folder).
JOB_MARKER = ".clipvault-job"


def finished_files(folder: Path) -> list[Path]:
    """What a job left in its folder, partials and the folder's marker excluded."""
    if not folder.is_dir():
        return []
    return sorted(p for p in folder.iterdir()
                  if p.is_file() and p.name != JOB_MARKER
                  and not p.name.lower().endswith(PARTIAL_SUFFIXES))


@dataclass
class Job:
    """One download. `id` is the caller's: an index, a queue row, anything hashable."""

    id: object
    url: str
    folder: Path
    name: str | None = None
    # Asked just before the job starts; False skips it (marked cancelled, never run). Lets a
    # caller drop a job whose reason has gone away while it waited in the queue.
    still_wanted: Callable[[], bool] | None = None
    # Asked just before each start: why its folder mustn't be written to ('' = fine). A
    # reason fails the job without touching the folder (the library's disk holding another
    # library, say).
    blocked: Callable[[], str] | None = None
    # Asked after its folder is made, before each start (and restart): make sure the folder
    # holds nothing of another job's ('' = fine; a reason fails the job unstarted).
    claim: Callable[[], str] | None = None
    # Asked before each start: the owner's yt-dlp options for the link's site.
    options: Callable[[], Sequence[str]] | None = None
    returncode: int | None = None
    cancelled: bool = False
    # Asked to stop and start again (Engine.restart_running), resuming its partial files:
    # at once in the slot it holds, or (`requeue`) back at the front of the waiting line.
    restarting: bool = False
    requeue: bool = False
    started: int = 0      # order of its first start (1, 2, …); 0 = not started yet
    tail: deque[str] = field(default_factory=lambda: deque(maxlen=TAIL_LINES))


OnLine = Callable[[Job, str, Progress | None], None]
OnStart = Callable[[Job], None]
OnDone = Callable[[Job], None]
OnRequeue = Callable[[Job], None]
Picker = Callable[[list["Job"], list["Job"]], "int | None"]


def _noop(*_args: object) -> None:
    pass


class Engine:
    """Run jobs `slots` at a time, in the waiting line's order (first come first served,
    unless reorder() changes it). `slots` can change while it runs:
    raising it starts waiting jobs at once, lowering it never stops a running one (nothing new
    starts until fewer than `slots` run). Only restart_running(keep=…) stops a running one to
    put it back in line. Use as a context manager; leaving it cancels anything still
    running, so no yt-dlp is ever left behind.

    Each job runs on its own non-daemon thread, started when it gets a slot.

    With a `picker`, it decides instead of `slots` which waiting job starts next: it gets the
    waiting jobs (in line order) and the jobs holding slots, and answers the index of the one
    to start or None. It's called under the engine's lock, so it must not take any other
    (the download manager's lanes hand it a snapshot)."""

    def __init__(self, slots: int, on_line: OnLine = _noop, on_start: OnStart = _noop,
                 on_done: OnDone = _noop, on_requeue: OnRequeue = _noop,
                 picker: Picker | None = None) -> None:
        self._lock = threading.Lock()
        self._slots = max(1, slots)
        self._limit: int | None = None   # bytes/s for each job started from now on
        self._waiting: deque[tuple[Job, Future[Job]]] = deque()
        self._busy = 0                   # jobs holding a slot (running, or about to)
        self._holding: list[Job] = []    # … which ones
        self.picker = picker
        self._threads: set[threading.Thread] = set()
        self._closed = False
        self._running: dict[int, subprocess.Popen[str]] = {}   # id(job) -> process
        self._jobs: dict[int, Job] = {}
        self._started = 0                # how many jobs have ever started (Job.started)
        self.on_line, self.on_start, self.on_done = on_line, on_start, on_done
        self.on_requeue = on_requeue     # a running job was stopped and put back in line

    def __enter__(self) -> Engine:
        return self

    def __exit__(self, *exc: object) -> None:
        self.shutdown(cancel=exc[0] is not None)

    @property
    def slots(self) -> int:
        with self._lock:
            return self._slots

    @slots.setter
    def slots(self, value: int) -> None:
        with self._lock:
            self._slots = max(1, value)
            self._pump()

    def wake(self) -> None:
        """Start what may start now: after the picker's inputs changed."""
        with self._lock:
            self._pump()

    @property
    def limit(self) -> int | None:
        """Each job's cap in bytes/s, applied when it (re)starts; None = uncapped."""
        with self._lock:
            return self._limit

    @limit.setter
    def limit(self, value: int | None) -> None:
        with self._lock:
            self._limit = value

    @property
    def waiting(self) -> int:
        """Jobs waiting for a slot."""
        with self._lock:
            return len(self._waiting)

    def submit(self, job: Job) -> Future[Job]:
        future: Future[Job] = Future()
        with self._lock:
            if self._closed:
                raise RuntimeError("the engine has shut down")
            self._jobs[id(job)] = job
            self._waiting.append((job, future))
            self._pump()
        return future

    def reorder(self, order: list[Job]) -> None:
        """Put the waiting jobs in *order* first, in that order; any others keep theirs after
        them. Running jobs aren't touched."""
        with self._lock:
            rank = {id(job): i for i, job in enumerate(order)}
            self._waiting = deque(sorted(self._waiting,
                                         key=lambda pair: rank.get(id(pair[0]), len(rank))))

    def cancel(self, job: Job) -> None:
        """Stop a job: a running one is terminated, a waiting one never starts (it reports
        its end straight away, without waiting for a slot)."""
        with self._lock:
            job.cancelled = True
            proc = self._running.get(id(job))
            for i, (waiting, future) in enumerate(self._waiting):
                if waiting is job:
                    del self._waiting[i]
                    self._spawn(job, future, holds_slot=False)
                    break
        if proc is not None:
            terminate_tree(proc)

    def restart_running(self, keep: int | None = None) -> tuple[int, int]:
        """Stop every running job so it picks up the current `limit` and resumes from its
        partial files. The first *keep* to have started (all, without *keep*) start again at
        once in the slot they hold; the rest go back to the front of the waiting line,
        reported through `on_requeue`, until a slot frees. Returns (restarted, requeued)."""
        with self._lock:
            procs = sorted(((self._jobs[key], proc) for key, proc in self._running.items()),
                           key=lambda pair: pair[0].started)
            cut = len(procs) if keep is None else max(0, keep)
            for i, (job, _proc) in enumerate(procs):
                if i < cut:
                    job.restarting = True
                else:
                    job.requeue = True
        for _job, proc in procs:
            terminate_tree(proc)
        restarted = min(cut, len(procs))
        return restarted, len(procs) - restarted

    def shutdown(self, cancel: bool = False, wait: bool = True) -> None:
        """Stop taking jobs. With `cancel`, stop the running ones and drop the waiting ones
        (never run, no on_done). A UI quitting passes wait=False: the job threads finish on
        their own as soon as the terminated yt-dlp processes exit, without blocking the UI's
        event loop."""
        if cancel:
            with self._lock:
                jobs = list(self._jobs.values())
                dropped = list(self._waiting)
                self._waiting.clear()
                for job, _future in dropped:
                    self._jobs.pop(id(job), None)
            for job, future in dropped:
                job.cancelled = True
                future.cancel()
            for job in jobs:
                self.cancel(job)
        with self._lock:
            self._closed = True
        if wait:
            while True:
                with self._lock:
                    left = [t for t in self._threads if t is not threading.current_thread()]
                    if not left and not self._waiting:
                        return
                for thread in left:
                    thread.join()
                if not left:
                    time.sleep(0.05)

    @property
    def running(self) -> int:
        with self._lock:
            return len(self._running)

    def kill_running(self) -> int:
        """Kill every running job's process tree outright (after a cancel that wasn't heard
        in time). Their threads then report their ends as usual. Returns how many."""
        with self._lock:
            procs = list(self._running.values())
        for proc in procs:
            terminate_tree(proc, force=True)
        return len(procs)

    def stop(self, grace: float = STOP_GRACE) -> int:
        """Quit: drop the queued jobs, ask the running ones to stop, give them *grace*
        seconds, then kill whatever is still going. Returns how many had to be killed.

        Bounded on purpose. aria2c answers a terminate with a "graceful" shutdown that can
        take its time, and Python waits for every job thread (non-daemon) before it exits, so
        an unbounded wait left clipvault hanging after "Stopped." — and a second Ctrl+C then
        landed in the interpreter's own shutdown as a traceback. A Ctrl+C during the grace
        period skips straight to the kill."""
        self.shutdown(cancel=True, wait=False)
        end = time.monotonic() + grace
        try:
            while self.running and time.monotonic() < end:
                time.sleep(0.05)
        except KeyboardInterrupt:
            pass
        with self._lock:
            left = list(self._running.values())
        for proc in left:
            terminate_tree(proc, force=True)
        return len(left)

    # ── slots and threads (called under self._lock) ──

    def _pump(self) -> None:
        """Start waiting jobs while there are free slots (or the picker names one)."""
        while self._waiting:
            if self.picker is None:
                if self._busy >= self._slots:
                    return
                at: int | None = 0
            else:
                at = self.picker([job for job, _f in self._waiting], list(self._holding))
                if at is None:
                    return
            job, future = self._waiting[at]
            del self._waiting[at]
            self._spawn(job, future, holds_slot=True)

    def _spawn(self, job: Job, future: Future[Job], holds_slot: bool) -> None:
        if holds_slot:
            self._busy += 1
            self._holding.append(job)
        thread = threading.Thread(target=self._thread, args=(job, future, holds_slot),
                                  name=f"clipvault-download-{job.id}")
        self._threads.add(thread)
        thread.start()

    def _thread(self, job: Job, future: Future[Job], holds_slot: bool) -> None:
        requeued = False
        if future.running() or future.set_running_or_notify_cancel():
            try:
                requeued = not self._run(job)
                if not requeued:
                    future.set_result(job)
            except BaseException as exc:   # noqa: BLE001 — handed to whoever waits on it
                future.set_exception(exc)
        with self._lock:
            self._threads.discard(threading.current_thread())
            if holds_slot:
                self._busy -= 1
                self._holding.remove(job)
            if requeued:
                if job.cancelled or self._closed:   # cancelled or quit while it stopped
                    job.cancelled = True
                    self._spawn(job, future, holds_slot=False)
                else:   # at the front, among the others put back, in the order they started
                    at = next((i for i, (other, _f) in enumerate(self._waiting)
                               if not other.started or other.started > job.started),
                              len(self._waiting))
                    self._waiting.insert(at, (job, future))
            self._pump()

    # ── one job ──

    def _run(self, job: Job) -> bool:
        """Run *job* to its end and report it (True), or stop it to go back in line (False:
        `requeue`, reported through on_requeue)."""
        if not job.cancelled and job.still_wanted is not None and not job.still_wanted():
            job.cancelled = True
        if job.cancelled:
            with self._lock:
                self._jobs.pop(id(job), None)
            self.on_done(job)   # a job cancelled while it waited still reports its end
            return True
        requeued = False
        try:
            while True:
                if not self._attempt(job):
                    break
                with self._lock:
                    # A download that finished before the stop took effect is done.
                    stopped = (job.returncode != 0 and not job.cancelled
                               and not self._closed)
                    again, requeued = stopped and job.restarting, stopped and job.requeue
                    job.restarting = job.requeue = False
                if not again:
                    break
                job.returncode = None   # stopped to restart: resume under the new limit
        finally:
            with self._lock:
                self._running.pop(id(job), None)
                if not requeued:
                    self._jobs.pop(id(job), None)
        if requeued:
            job.returncode = None
            self.on_requeue(job)
            return False
        self.on_done(job)
        return True

    def _attempt(self, job: Job) -> bool:
        """Run yt-dlp once for *job*; False if it couldn't start at all."""
        reason = job.blocked() if job.blocked is not None else ""
        if reason:
            job.returncode = -1
            job.tail.append(reason)
            return False
        try:
            # Never parents=True: if the disk holding the target folder has been unplugged,
            # creating the path would put a stray folder where its mount point was (on macOS
            # the disk then comes back as "Name 1"). Only _incoming/ and the job folder are
            # ever created, so a missing target fails the job instead.
            job.folder.parent.mkdir(exist_ok=True)
            job.folder.mkdir(exist_ok=True)
            reason = job.claim() if job.claim is not None else ""
            if reason:
                job.returncode = -1
                job.tail.append(reason)
                return False
            with self._lock:
                limit = self._limit
            # Detached (its own session on POSIX) so a cancel can stop aria2c too: yt-dlp
            # runs it as a child writing into this same pipe, and outlives a kill of yt-dlp.
            proc = subprocess.Popen(
                build_command(job.url, job.folder, job.name, limit,
                              job.options() if job.options is not None else ()),
                stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                text=True, encoding="utf-8", errors="replace",  # also splits aria2c's \r
                **detached_kwargs(),
            )
        except OSError as exc:
            job.returncode = -1
            job.tail.append(str(exc))
            return False
        with self._lock:
            self._running[id(job)] = proc
            if not job.started:
                self._started += 1
                job.started = self._started
            if limit != self._limit:   # the limit changed while it started: start it again
                job.restarting = True
            if job.cancelled or job.restarting or job.requeue:   # asked before it registered
                terminate_tree(proc)
        self.on_start(job)
        try:
            assert proc.stdout is not None
            for raw in proc.stdout:
                line = raw.strip()
                if line and not _SUMMARY_NOISE.match(line):
                    job.tail.append(line)
                    self.on_line(job, line, parse_progress(line))
            job.returncode = proc.wait()
        finally:
            with self._lock:
                self._running.pop(id(job), None)
        return True
