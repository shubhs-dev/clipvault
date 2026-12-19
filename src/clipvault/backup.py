"""A Mac-mode library's backup on its disk, and settling which copy of its database to keep.

With its database on the Mac (store.py), a library still carries everything clipvault knows on
its disk, so any Mac can open it from the disk alone: a full backup, kept up to date while the
disk is connected.

|On the disk|From|
|---|---|
|`.clipvault.db`|the Mac's `clipvault.db`, through SQLite's backup API: the name disk mode opens|
|`.clipvault-cache/`|a mirror of the Mac's `cache/` (thumbnails and filmstrips)|

`Keeper` does it, on the pipeline's thread (cli.run calls `poll` before each poll of the
library): at the first poll that finds the disk (at start, or when it's plugged back in),
then at most every BACKUP_EVERY seconds, and once more on a clean exit. Before each backup it
checks the disk's copy is still the one this Mac last wrote (reconcile.py). When it isn't
(the disk was used elsewhere, an older clipvault wrote it) the copies are in **conflict**:
nothing is backed up, the pipeline and the downloads wait (`on_conflict`), and the owner picks
on the page which copy to keep (`resolve_conflict`). The other goes to the Trash; the two are
never merged.

|Kept|What happens|
|---|---|
|`mac`|The disk's `.clipvault.db` (and its sidecars) go to the Trash, a fresh backup is written and the cache mirrored|
|`disk`|`reopen`: every connection closes, the Mac's copy goes to the Trash, the disk's is copied in (and its cache), the connections open again|

A Mac whose copy is missing (reformatted, or a new Mac) and a disk with this library's ID and
a database: `restore_if_missing` copies it onto the Mac at start, before anything opens it.

⚠️ Writing to the disk only while `disk_state()` is `present` and there's no conflict, never
creating the root or its parents (gotchas §1, §18). A backup is written to a hidden partial
file beside `.clipvault.db`, fsynced, then renamed over it: the disk vanishing at any moment
leaves the previous backup whole, and the partial is cleared on a later try. Databases are
never deleted: the losing copy goes to the Trash, in a folder with its sidecars.
"""

from __future__ import annotations

import contextlib
import fcntl
import os
import shutil
import sqlite3
import threading
import time
from collections.abc import Callable, Iterator
from dataclasses import asdict, dataclass, field
from datetime import datetime
from pathlib import Path
from typing import Any, Literal

from toolboxcli._common.console import info, ok, warn
from toolboxcli._common.trash import move_to_trash

from clipvault import reconcile, store as store_mod
from clipvault.db import (
    INCOMING_DIR,
    SCHEMA_VERSION,
    LibraryDB,
    derived_token,
    host_name,
    new_token,
)
from clipvault.downloads import PARTIAL_SUFFIX, url_key
from clipvault.fetcher import JOB_MARKER
from clipvault.instance import LibraryBusy, LibraryLock
from clipvault.store import CACHE_DIR, DB_NAME, LibraryStore, Mode, StoreError

BACKUP_EVERY = 300.0     # seconds between backups while the disk stays connected
RESOLVE_WAIT = 600.0     # how long resolve_conflict waits for the pipeline's thread to do it
SIDECARS = ("-wal", "-shm", "-journal")
# A cache file whose mtime is this close to the source's is the same file: exFAT keeps 10 ms
# and HFS+ whole seconds, so a copied mtime can come back rounded.
MTIME_SLACK_NS = 2_000_000_000

Keep = Literal["mac", "disk"]
KEEPS: tuple[Keep, ...] = ("mac", "disk")
# The download manager's hold reasons (DownloadManager.hold).
HOLD_CONFLICT = "db_conflict"
HOLD_REOPEN = "reopening"


class ResolveError(ValueError):
    """A decision that can't be carried out (no conflict, the disk away, the copy failed)."""


# ── reading a copy ───────────────────────────────────────────────────


def _sidecar(path: Path, suffix: str) -> Path:
    return path.with_name(path.name + suffix)


def _size(path: Path) -> int:
    try:
        return path.stat().st_size
    except OSError:
        return 0


def _unsaved(path: Path) -> bool:
    """A -wal with frames or a -journal beside *path*: changes SQLite hasn't folded into it."""
    return _size(_sidecar(path, "-wal")) > 0 or _size(_sidecar(path, "-journal")) > 0


def _connect_ro(path: Path) -> sqlite3.Connection:
    """Read a database without writing anything beside it. With no unsaved changes beside it
    it's opened immutable: read-only alone would still make -wal and -shm files for a WAL
    database (and leave them). With some, read-only through them, so they're seen (or the
    open fails: a hot journal needs a writer to roll it back)."""
    uri = path.resolve().as_uri()
    if _unsaved(path):
        return sqlite3.connect(f"{uri}?mode=ro", uri=True, timeout=10)
    return sqlite3.connect(f"{uri}?immutable=1", uri=True)


def _connect_rw(path: Path) -> sqlite3.Connection:
    """An existing database, read-write; a missing one is refused, never created."""
    return sqlite3.connect(f"{path.resolve().as_uri()}?mode=rw", uri=True, timeout=10)


@dataclass(frozen=True)
class CopyFacts:
    """What the page shows of a copy, to choose between two."""

    schema: int = 0
    videos: int = 0
    downloads: int = 0
    last_change: str = ""      # the latest change any row records (ISO time), '' = none
    writer: str = ""           # who gave it its copy_token: "backup" or "disk"; '' = unknown
    writer_host: str = ""
    written_at: str = ""
    modified: float = 0.0      # the file's mtime (seconds since the epoch)

    def to_json(self) -> dict[str, Any]:
        return asdict(self)


def _scalar(conn: sqlite3.Connection, sql: str) -> Any:
    row = conn.execute(sql).fetchone()
    return row[0] if row else None


def _read(conn: sqlite3.Connection) -> tuple[dict[str, str], CopyFacts]:
    """A copy's meta and facts. Any table may be missing (an older or a half-made copy)."""
    tables = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}
    meta: dict[str, str] = ({str(k): str(v) for k, v in conn.execute("SELECT key, value FROM meta")}
                            if "meta" in tables else {})
    changes = [_scalar(conn, q) for t, q in (
        ("videos", "SELECT max(updated_at) FROM videos"),
        ("downloads", "SELECT max(updated_at) FROM downloads"),
        ("events", "SELECT max(at) FROM events")) if t in tables]
    facts = CopyFacts(
        schema=int(_scalar(conn, "PRAGMA user_version") or 0),
        videos=int(_scalar(conn, "SELECT count(*) FROM videos") or 0) if "videos" in tables else 0,
        downloads=(int(_scalar(conn, "SELECT count(*) FROM downloads") or 0)
                   if "downloads" in tables else 0),
        last_change=max((str(c) for c in changes if c), default=""),
        writer=meta.get("writer", ""), writer_host=meta.get("writer_host", ""),
        written_at=meta.get("written_at", ""))
    return meta, facts


def read_disk_copy(path: Path) -> tuple[reconcile.DiskCopy, CopyFacts]:
    """What the disk's `.clipvault.db` at *path* is, read without writing anything."""
    if not path.is_file():
        return reconcile.DiskCopy(exists=False), CopyFacts()
    settled = not _unsaved(path)
    try:
        conn = _connect_ro(path)
        try:
            meta, facts = _read(conn)
        finally:
            conn.close()
        st = path.stat()
    except (sqlite3.Error, OSError):
        try:
            modified = path.stat().st_mtime
        except OSError:
            modified = 0.0
        return (reconcile.DiskCopy(exists=True, readable=False, settled=settled),
                CopyFacts(modified=modified))
    copy = reconcile.DiskCopy(exists=True, readable=True, settled=settled,
                              token=meta.get("copy_token", ""), size=st.st_size,
                              mtime_ns=st.st_mtime_ns)
    return copy, CopyFacts(**{**facts.to_json(), "modified": st.st_mtime})


def _int(text: str | None) -> int | None:
    try:
        return int(text) if text else None
    except ValueError:
        return None


def read_mac_copy(path: Path) -> tuple[reconcile.MacRecord, CopyFacts]:
    """What the Mac's copy at *path* remembers of its last backup, and its facts."""
    if not path.is_file():
        return reconcile.MacRecord(exists=False), CopyFacts()
    conn = _connect_rw(path)
    try:
        meta, facts = _read(conn)
    finally:
        conn.close()
    record = reconcile.MacRecord(
        exists=True, token=meta.get("backup_token", ""), size=_int(meta.get("backup_size")),
        mtime_ns=_int(meta.get("backup_mtime_ns")), pending=meta.get("backup_pending", ""))
    return record, CopyFacts(**{**facts.to_json(), "modified": path.stat().st_mtime})


def _set_meta(path: Path, values: dict[str, str]) -> None:
    conn = _connect_rw(path)
    try:
        with conn:
            conn.executemany("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) "
                             "DO UPDATE SET value = excluded.value", list(values.items()))
    finally:
        conn.close()


# ── writing a copy ───────────────────────────────────────────────────


def _fsync(path: Path) -> None:
    """Onto the disk itself: macOS's fsync stops at the drive's cache, F_FULLFSYNC doesn't."""
    fd = os.open(path, os.O_RDONLY)
    try:
        try:
            fcntl.fcntl(fd, fcntl.F_FULLFSYNC)
        except (AttributeError, OSError):
            os.fsync(fd)
    finally:
        os.close(fd)


def _fsync_dir(folder: Path) -> None:
    """Make a rename in *folder* durable, where the filesystem allows it."""
    try:
        fd = os.open(folder, os.O_RDONLY)
    except OSError:
        return
    try:
        os.fsync(fd)
    except OSError:
        pass
    finally:
        os.close(fd)


def _remove_partial(partial: Path) -> None:
    """A partial copy of ours, and its sidecars: scratch files, never anyone's data."""
    for path in (partial, *(_sidecar(partial, s) for s in SIDECARS)):
        try:
            path.unlink()
        except FileNotFoundError:
            pass


def _copy_db(source: sqlite3.Connection, dest: Path, meta: dict[str, str] | None = None) -> None:
    """*source*'s database into a new file *dest* (SQLite's backup API: a consistent copy
    while others write), as a self-contained file: rollback-journal mode, so no -wal beside it
    carries any of it, and nobody reading it later makes one. *meta* is written into it."""
    dst = sqlite3.connect(dest)
    try:
        source.backup(dst)
        dst.execute("PRAGMA journal_mode = DELETE").fetchone()
        if meta:
            with dst:
                dst.executemany("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) "
                                "DO UPDATE SET value = excluded.value", list(meta.items()))
    finally:
        dst.close()
    _fsync(dest)


def _clear_sidecars(db: Path) -> None:
    """Before a new file is renamed over *db*: its old sidecars, which SQLite would otherwise
    apply to the new file. Only empty ones (a -shm is only an index of its -wal); one holding
    data is refused, never discarded."""
    if _unsaved(db):
        raise OSError(f"{db.name} has changes SQLite never saved into it; not replacing it")
    for suffix in SIDECARS:
        try:
            _sidecar(db, suffix).unlink()
        except FileNotFoundError:
            pass


def write_backup(store: LibraryStore) -> str:
    """Back the Mac's copy up to the disk as `.clipvault.db`; returns its new copy_token.
    Raises (OSError, sqlite3.Error, StoreError) with the previous backup left whole.

    The token is recorded on the Mac as `backup_pending` before the rename and as
    `backup_token` (with the file's size and mtime) after it, so a crash in between isn't
    taken for someone else's change (reconcile.py)."""
    if store.mode != "mac" or store.disk_state() != "present":
        raise StoreError(store.disk_problem() or "only a library kept on the Mac is backed up")
    dest = store.root / DB_NAME
    partial = store.root / (DB_NAME + PARTIAL_SUFFIX)
    _remove_partial(partial)       # a try the disk vanished during
    token = new_token()
    try:
        source = _connect_rw(store.db_path)
        try:
            _copy_db(source, partial, {"copy_token": token, "writer": "backup",
                                       "writer_host": host_name(),
                                       "written_at": datetime.now().isoformat(timespec="seconds")})
        finally:
            source.close()
        _set_meta(store.db_path, {"backup_pending": token})
        _clear_sidecars(dest)
        os.replace(partial, dest)
        _fsync_dir(store.root)
        st = dest.stat()
        _set_meta(store.db_path, {"backup_token": token, "backup_size": str(st.st_size),
                                  "backup_mtime_ns": str(st.st_mtime_ns), "backup_pending": ""})
    finally:
        with contextlib.suppress(OSError):
            _remove_partial(partial)
    return token


def _visible(name: str) -> str:
    """A database's name inside a folder in the Trash: Finder hides dot files."""
    return name.lstrip(".")


def _bundle(files: list[Path], folder: Path, label: str) -> Path:
    """Move a database and its sidecars into a new folder in *folder* (never creating
    *folder*), keeping them together and visible for the Trash. Undone on failure."""
    stamp = datetime.now().strftime("%Y-%m-%d %H.%M.%S")
    bundle = folder / f"{label} ({stamp})"
    bundle.mkdir()
    moved: list[Path] = []
    try:
        for f in files:
            os.rename(f, bundle / _visible(f.name))
            moved.append(f)
    except OSError:
        _unbundle(bundle, moved)
        raise
    return bundle


def _unbundle(bundle: Path, files: list[Path]) -> None:
    for f in files:
        with contextlib.suppress(OSError):
            os.rename(bundle / _visible(f.name), f)
    with contextlib.suppress(OSError):
        bundle.rmdir()


def _copy_files(db: Path) -> list[Path]:
    return [p for p in (db, *(_sidecar(db, s) for s in SIDECARS)) if p.exists()]


def trash_disk_copy(store: LibraryStore) -> None:
    """The disk's `.clipvault.db` and its sidecars to the Trash, together in one folder.
    Raises (and puts them back) when the Trash refuses: never deleted instead."""
    files = _copy_files(store.root / DB_NAME)
    if not files:
        return
    bundle = _bundle(files, store.root, "clipvault database from the disk")
    try:
        move_to_trash(bundle)
    except (OSError, RuntimeError):
        _unbundle(bundle, files)
        raise


def copy_into_mac(store: LibraryStore) -> str:
    """The disk's `.clipvault.db` as the Mac's copy, recorded as in step with it, and the
    disk's cache mirrored into the Mac's. The Mac's old copy (if any) goes to the Trash in a
    folder with its sidecars; nothing may have it open. Returns a problem to report ('' =
    none): the old copy left in the Mac folder when the Trash refused it.

    The new copy is made beside the old one and renamed over it, so the Mac folder never
    lacks a database for longer than a rename."""
    assert store.mac_folder is not None   # Mac mode
    disk = store.root / DB_NAME
    store.ensure_mac_folder()
    partial = store.mac_folder / (store.db_path.name + PARTIAL_SUFFIX)
    _remove_partial(partial)
    problem = ""
    bundle: Path | None = None
    try:
        source = _connect_ro(disk)
        try:
            _copy_db(source, partial)
        finally:
            source.close()
        st = disk.stat()
        # Brought up to this schema (a newer one is refused here, before anything changed),
        # and recorded as the backup this Mac has: they're the same now.
        with LibraryDB(partial) as db:
            db.set_meta({"backup_token": db.meta().get("copy_token", ""),
                         "backup_size": str(st.st_size), "backup_mtime_ns": str(st.st_mtime_ns),
                         "backup_pending": ""})
        _fsync(partial)
        old = _copy_files(store.db_path)
        bundle = _bundle(old, store.mac_folder, "clipvault database on this Mac") if old else None
        try:
            os.replace(partial, store.db_path)
        except OSError:
            if bundle is not None:
                _unbundle(bundle, old)
            raise
        _fsync_dir(store.mac_folder)
    finally:
        with contextlib.suppress(OSError):
            _remove_partial(partial)
    if bundle is not None:
        try:
            move_to_trash(bundle)
        except (OSError, RuntimeError) as exc:
            problem = f"this Mac's old copy couldn't go to the Trash ({exc}); it's in {bundle}"
    try:
        mirror(store.root / CACHE_DIR, store.cache_dir)
    except OSError as exc:   # derived images: the indexer makes what's missing
        problem = problem or f"copying the previews from {store.root} failed: {exc}"
    return problem


def _job_owners(conn: sqlite3.Connection) -> dict[int, str]:
    """Each download's id → what its job folder's marker says (downloads.job_owner), for a
    copy of any schema (one from before schema 12 gets the token its upgrade will give it)."""
    tables = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}
    if "downloads" not in tables:
        return {}
    columns = {r[1] for r in conn.execute("PRAGMA table_info(downloads)")}
    token = "token" if "token" in columns else "''"
    return {int(i): f"{url_key(url)}\n{tok or derived_token(int(i), url, added)}\n"
            for i, url, added, tok in conn.execute(
                f"SELECT id, url, added_at, {token} FROM downloads")}


def read_job_owners(path: Path) -> dict[int, str]:
    conn = _connect_ro(path)
    try:
        return _job_owners(conn)
    finally:
        conn.close()


def trash_dropped_jobs(root: Path, dropped: dict[int, str], kept: dict[int, str]) -> list[str]:
    """After keeping one copy of the database, the job folders (`_incoming/<id>/`) of the
    downloads only the other copy had go to the Trash: nothing will finish them, and a
    download of the kept copy with the same id would otherwise start in a folder holding
    another download's files. A folder whose marker names the kept copy's download stays; an
    unmarked one for an id both copies use differently goes (it can't be told whose it is,
    and a partial lost costs a download again, a wrong file taken costs a wrong video).
    Returns the problems (a folder the Trash refused stays where it is)."""
    problems: list[str] = []
    for download_id, owner in sorted(dropped.items()):
        if kept.get(download_id) == owner:
            continue                            # the same download in both copies
        folder = root / INCOMING_DIR / str(download_id)
        if not folder.is_dir():
            continue
        try:
            marker: str | None = (folder / JOB_MARKER).read_text(encoding="utf-8")
        except OSError:
            marker = None
        if marker is not None and marker == kept.get(download_id):
            continue
        trashed = folder.with_name(f"{folder.name} (a dropped download's)")
        try:
            os.rename(folder, trashed)
            try:
                move_to_trash(trashed)
            except (OSError, RuntimeError):
                os.rename(trashed, folder)
                raise
        except (OSError, RuntimeError) as exc:
            problems.append(f"{folder} couldn't go to the Trash ({exc})")
    return problems


def restore_if_missing(store: LibraryStore) -> bool:
    """At start, before anything opens the database: a Mac-mode library whose Mac copy is
    missing gets the disk's, if its disk is there with one. Under the library's lock (a run
    already holding it has done this). True when it restored."""
    if store.mode != "mac" or store.db_path.is_file():
        return False
    if store.disk_state() != "present" or not (store.root / DB_NAME).is_file():
        return False
    try:
        lock = LibraryLock(store).acquire()
    except LibraryBusy:
        return False
    try:
        if store.db_path.is_file():
            return False
        problem = copy_into_mac(store)
    finally:
        lock.release()
    if problem:
        warn(problem)
    return True


# ── the preview cache ────────────────────────────────────────────────


def _files(folder: Path) -> dict[str, tuple[int, int]]:
    """Every file under *folder* (relative POSIX path → size, mtime_ns), less hidden ones
    (partial copies, .DS_Store)."""
    found: dict[str, tuple[int, int]] = {}
    for top, dirs, names in os.walk(folder):
        dirs[:] = [d for d in dirs if not d.startswith(".")]
        rel = Path(top).relative_to(folder)
        for name in names:
            if name.startswith("."):
                continue
            try:
                st = (Path(top) / name).stat()
            except OSError:
                continue
            found[(rel / name).as_posix()] = (st.st_size, st.st_mtime_ns)
    return found


def _stale_partials(folder: Path) -> Iterator[Path]:
    for top, _dirs, names in os.walk(folder):
        for name in names:
            if name.startswith(".") and name.endswith(PARTIAL_SUFFIX):
                yield Path(top) / name


def mirror(src: Path, dst: Path) -> tuple[int, int]:
    """Make *dst* hold what *src* holds: new or changed files copied (by name, size and
    mtime), files *src* no longer has removed. For the preview caches only: their images
    are derived from the videos (index.prune_cache deletes them too), so dropping one costs a
    re-render at most. Only *dst* itself and folders inside it are created, never its parent
    (on the disk, the library root). Each file is copied to a hidden partial and renamed, so
    a vanished disk leaves no half image. Returns (copied, removed)."""
    have = _files(src) if src.is_dir() else {}
    if not dst.is_dir():
        if not have:
            return 0, 0
        dst.mkdir()
    for stale in _stale_partials(dst):
        with contextlib.suppress(OSError):
            stale.unlink()
    there = _files(dst)
    copied = removed = 0
    for rel, (size, mtime) in sorted(have.items()):
        old = there.get(rel)
        if old is not None and old[0] == size and abs(old[1] - mtime) < MTIME_SLACK_NS:
            continue
        target = dst / rel
        folder = dst
        for part in Path(rel).parent.parts:
            folder = folder / part
            folder.mkdir(exist_ok=True)
        tmp = target.with_name(f".{target.name}{PARTIAL_SUFFIX}")
        try:
            shutil.copy2(src / rel, tmp)
        except FileNotFoundError:
            if not (src / rel).exists():   # gone from the source since: nothing to copy
                with contextlib.suppress(OSError):
                    tmp.unlink()
                continue
            raise
        try:
            os.replace(tmp, target)
        except OSError:
            with contextlib.suppress(OSError):
                tmp.unlink()
            raise
        copied += 1
    for rel in sorted(there.keys() - have.keys()):
        try:
            (dst / rel).unlink()
        except FileNotFoundError:
            continue
        removed += 1
    return copied, removed


# ── the keeper ───────────────────────────────────────────────────────


def storage_state(store: LibraryStore | None) -> dict[str, Any]:
    """State.storage where no Keeper runs: disk mode (the disk's copy is the only one), or a
    run that doesn't back up."""
    return {"mode": store.mode if store else "disk",
            "database": str(store.db_path) if store else "", "backed_up": None,
            "backup_error": "", "conflict": None, "resolving": None, "switching": None}


@dataclass(frozen=True)
class Conflict:
    """The two copies disagree: why, and each one's facts for the page."""

    reason: str
    mac: CopyFacts
    disk: CopyFacts
    found_at: float          # when it was found (seconds since the epoch)

    def to_json(self) -> dict[str, Any]:
        return {"reason": self.reason, "mac": self.mac.to_json(), "disk": self.disk.to_json(),
                "found_at": self.found_at}


def _noop() -> None:
    pass


@dataclass
class Participant:
    """A database connection `Keeper.reopen` closes and opens again, and how to quiet its
    users first. *lock* is held from closing it to reopening it: every other thread that uses
    the connection must hold it too (the download manager's lock)."""

    db: LibraryDB
    lock: contextlib.AbstractContextManager[Any] | None = None
    pause: Callable[[], None] = _noop     # before: stop whatever writes through it
    reload: Callable[[], None] = _noop    # after reopening, under *lock*: re-read state
    resume: Callable[[], None] = _noop    # after everything, outside *lock*


@dataclass
class Keeper:
    """Backs a Mac-mode library up to its disk and settles conflicts (module docstring).
    In disk mode it does nothing: the disk's copy is the only one.

    Threads: `poll`, `apply_decision`, `final` and `reopen` run on the pipeline's thread (the
    main thread), so nothing they do overlaps; `resolve_conflict` and `snapshot` are for the
    server's threads. `_lock` guards the fields both sides read and is a leaf: nothing is
    called while holding it. `on_conflict(conflict | None)` and `wake` are called outside it.
    """

    store: LibraryStore
    every: float = BACKUP_EVERY
    clock: Callable[[], float] = time.monotonic
    # Told when a conflict is found (the conflict) and when it's settled (None): the download
    # manager holds its queue meanwhile.
    on_conflict: list[Callable[[Conflict | None], None]] = field(
        default_factory=lambda: list[Callable[[Conflict | None], None]]())
    wake: Callable[[], None] = _noop      # ends the pipeline's wait (PipelineStatus.wake)
    # The run's library lock: a switch hands it over to where the database goes (LibraryLock.take_over).
    lock: LibraryLock | None = None
    # Told the new store after a switch, before anything resumes: everything that holds one
    # (the download manager, the Library, the indexer) takes it.
    on_store: list[Callable[[LibraryStore], None]] = field(
        default_factory=lambda: list[Callable[[LibraryStore], None]]())

    def __post_init__(self) -> None:
        self._lock = threading.Lock()
        self.conflict: Conflict | None = None
        self.backed_up: float | None = None   # when the last backup was written (epoch)
        self.error = ""                       # why the last backup or mirror failed
        self._last: float | None = None       # self.clock() at the last try
        self._due = True                      # back up at the next poll that finds the disk
        self._decision: Keep | None = None
        self._switch: Mode | None = None      # a switch the page asked for (request_switch)
        self._outcome = ""
        self._done = threading.Event()
        self.participants: list[Participant] = []

    @property
    def active(self) -> bool:
        return self.store.mode == "mac"

    def register(self, participant: Participant) -> Participant:
        self.participants.append(participant)
        return participant

    def unregister(self, participant: Participant) -> None:
        if participant in self.participants:
            self.participants.remove(participant)

    # ── the pipeline's thread ──

    def poll(self, force: bool = False) -> None:
        """Reconcile, then back up and mirror, when it's due: the disk just found, every
        `every` seconds, or *force*. Nothing while in conflict or the disk is away."""
        if not self.active or self.conflict is not None:
            return
        if self.store.disk_state() != "present":
            self._due = True
            return
        now = self.clock()
        if not (force or self._due or self._last is None or now - self._last >= self.every):
            return
        self._last, self._due = now, False
        self._sync()

    def final(self) -> None:
        """On a clean exit: one last backup, if the disk is there and nothing's in conflict."""
        self.poll(force=True)

    def _sync(self) -> None:
        try:
            mac, mac_facts = read_mac_copy(self.store.db_path)
            disk, disk_facts = read_disk_copy(self.store.root / DB_NAME)
        except (OSError, sqlite3.Error) as exc:
            self._failed(f"Can't read the database's copies: {exc}")
            return
        verdict, reason = reconcile.decide(mac, disk)
        if verdict == "conflict":
            self._enter_conflict(Conflict(reason, mac_facts, disk_facts, time.time()))
        elif verdict in ("first_backup", "in_step"):
            self._backup()

    def _failed(self, message: str) -> None:
        with self._lock:
            changed = message != self.error
            self.error = message
        if changed:
            warn(f"{message} — trying again later")

    def _backup(self) -> bool:
        try:
            write_backup(self.store)
        except (OSError, sqlite3.Error, StoreError) as exc:
            self._failed(f"Backing the database up to {self.store.root} failed: {exc}")
            return False
        with self._lock:
            self.backed_up = time.time()
            self.error = ""
        try:
            mirror(self.store.cache_dir, self.store.root / CACHE_DIR)
        except OSError as exc:
            self._failed(f"Copying the previews to {self.store.root} failed: {exc}")
        return True

    def _enter_conflict(self, conflict: Conflict) -> None:
        with self._lock:
            self.conflict = conflict
        warn(f"This Mac's copy of the database and the one on {self.store.root} disagree "
             f"({conflict.reason}). Nothing runs until you pick which to keep on the page.")
        for hook in list(self.on_conflict):
            hook(conflict)

    def apply_decision(self) -> bool:
        """Carry out the owner's pick (resolve_conflict) or switch (request_switch), if one is
        waiting. True if one ran."""
        with self._lock:
            keep, switch = self._decision, self._switch
        if switch is not None:
            self._apply_switch(switch)
            return True
        if keep is None:
            return False
        outcome = ""
        try:
            if self.store.disk_state() != "present":
                raise ResolveError(self.store.disk_problem())
            if keep == "mac":
                self._keep_mac()
            else:
                self._keep_disk()
        except (OSError, RuntimeError, sqlite3.Error, StoreError, ResolveError) as exc:
            outcome = str(exc) or type(exc).__name__
            warn(f"Keeping the {'Mac' if keep == 'mac' else 'disk'}'s copy failed: {outcome}")
        with self._lock:
            self._decision, self._outcome = None, outcome
            if not outcome:
                self.conflict = None
        self._done.set()
        if not outcome:
            ok(f"Kept {'this Mac' if keep == 'mac' else 'the disk'}'s copy of the database")
            for hook in list(self.on_conflict):
                hook(None)
        return True

    def _keep_mac(self) -> None:
        trash_disk_copy(self.store)
        self._last, self._due = self.clock(), False
        # The disk has no database now: a failed backup is tried again at the next poll.
        self._backup()

    def _keep_disk(self) -> None:
        problems: list[str] = []

        def swap() -> None:
            dropped = read_job_owners(self.store.db_path)
            kept = read_job_owners(self.store.root / DB_NAME)
            problems.append(copy_into_mac(self.store))
            problems.extend(trash_dropped_jobs(self.store.root, dropped, kept))

        self.reopen(swap)
        for problem in problems:
            if problem:
                warn(problem)
        # The two copies are the same file now: the next backup is due as usual.
        self._last, self._due = self.clock(), False

    # ── switching where the database lives (request_switch) ──

    def _apply_switch(self, mode: Mode) -> None:
        outcome = ""
        try:
            if self.store.disk_state() != "present":
                raise ResolveError(self.store.disk_problem())
            if self.conflict is not None:
                raise ResolveError("settle which copy of the database to keep first")
            if mode == "mac":
                self._to_mac()
            else:
                self._to_disk()
        except (OSError, RuntimeError, sqlite3.Error, StoreError, ResolveError,
                LibraryBusy) as exc:
            outcome = str(exc) or type(exc).__name__
            warn(f"Moving the database {'to this Mac' if mode == 'mac' else 'to its disk'} "
                 f"failed: {outcome}")
        with self._lock:
            self._switch, self._outcome = None, outcome
        self._done.set()
        if not outcome:
            ok(f"Moved the database {'to this Mac' if mode == 'mac' else 'to its disk'}: "
               f"{self.store.db_path}")

    def _take_lock(self, store: LibraryStore) -> LibraryLock | None:
        """*store*'s lock, taken before anything moves (LibraryBusy: someone has it)."""
        return LibraryLock(store).acquire() if self.lock is not None else None

    def _switched(self, held: LibraryLock | None) -> None:
        if self.lock is not None and held is not None:
            self.lock.take_over(held)

    def _set_store(self, store: LibraryStore) -> None:
        """Hand *store* to everything that holds one (on_store), then take it."""
        for hook in list(self.on_store):
            hook(store)
        with self._lock:
            self.store = store

    def _to_mac(self) -> None:
        """Disk mode → Mac mode: the disk's database (and previews) copied into a folder on
        this Mac, recorded as in step with the disk's copy, which stays as the first backup.
        The Mac folder's lock is taken first and the disk's let go only once it's done; a
        failed copy leaves everything on the disk as it was."""
        old = self.store
        if old.mode == "mac":
            return
        new = LibraryStore.mac(old.root, store_mod.ensure_id(old.root))
        held = self._take_lock(new)
        problems: list[str] = []

        def swap() -> None:
            # Every connection is closed: the disk's copy is whole, its -wal checkpointed.
            problems.append(copy_into_mac(new))
            store_mod.record_mode(new.root, "mac")

        try:
            self.reopen(swap, path=new.db_path, after=lambda: self._set_store(new))
        except BaseException:
            if held is not None:
                held.release()
            raise
        self._switched(held)
        for problem in problems:
            if problem:
                warn(problem)
        # In step with the disk's copy (copy_into_mac recorded it): the next backup is due as
        # usual, and the first backup made from here on replaces it.
        self._last, self._due = self.clock(), False

    def _to_disk(self) -> None:
        """Mac mode → disk mode: a last backup brings the disk's copy (and its previews) up
        to date, the connections open it, and this Mac's folder (copy, previews, lock file)
        goes to the Trash. Refused while the copies disagree: a backup would overwrite the
        disk's changes. Files waiting in the Mac download folder stay there, importable as
        before (each row has its file's path); the folder itself is kept in config.json for a
        switch back."""
        old = self.store
        if old.mode == "disk":
            return
        mac, _ = read_mac_copy(old.db_path)
        disk, _ = read_disk_copy(old.root / DB_NAME)
        verdict, reason = reconcile.decide(mac, disk)
        if verdict not in ("first_backup", "in_step"):
            raise ResolveError(f"the disk's copy of the database isn't the one this Mac last "
                               f"wrote ({reason}): settle which to keep first")
        new = LibraryStore.disk(old.root, old.library_id)
        held = self._take_lock(new)
        problems: list[str] = []

        def swap() -> None:
            write_backup(old)
            try:
                mirror(old.cache_dir, new.cache_dir)
            except OSError as exc:   # derived images: the indexer makes what's missing
                problems.append(f"copying the previews to {new.root} failed: {exc}")
            store_mod.record_mode(new.root, "disk")

        def after() -> None:
            self._set_store(new)
            # A disk-mode copy carries a token of its own, as every disk-mode open stamps.
            if self.participants:
                self.participants[0].db.stamp("disk")

        try:
            self.reopen(swap, path=new.db_path, after=after)
        except BaseException:
            if held is not None:
                held.release()
            raise
        self._switched(held)
        folder = old.mac_folder
        assert folder is not None   # Mac mode
        try:
            move_to_trash(folder)
        except (OSError, RuntimeError) as exc:
            problems.append(f"this Mac's copy couldn't go to the Trash ({exc}); it's in {folder}")
        for problem in problems:
            warn(problem)
        with self._lock:
            self.backed_up, self.error = None, ""

    def reopen(self, swap: Callable[[], None], path: Path | None = None,
               after: Callable[[], None] | None = None) -> None:
        """Pause → close every connection → *swap*() → reopen (at *path*, else where they
        were) → resume: for changing the database file under a running clipvault.

        Runs on the pipeline's thread, between polls: the pipeline's connection is idle by
        construction. Each other participant is paused first (the downloads: held, then
        waited for until every running one has ended), then its lock is taken and held until
        its connection is open again, so no server thread, download callback or timer can
        reach a closed one. Lock order: the participants' locks in the order they were
        registered (the download manager's is the only one), then whatever reload() and
        *after* take under them (the status lock); the keeper's own lock is never held here.

        *after* runs once every connection is open at *path*, still under the locks and before
        anything resumes (a switch hands out its new store there, so no download starts on the
        old one). A failed swap reopens the connections where they were, not at *path*, skips
        *after*, then raises."""
        parts = list(self.participants)
        for part in parts:
            part.pause()
        try:
            with contextlib.ExitStack() as stack:
                for part in parts:
                    if part.lock is not None:
                        stack.enter_context(part.lock)
                for part in parts:
                    part.db.close()
                failure: BaseException | None = None
                try:
                    swap()
                except BaseException as exc:   # noqa: BLE001 — re-raised once reopened
                    failure = exc
                for part in parts:
                    part.db.reopen(path if failure is None else None)
                    part.reload()
                if failure is not None:
                    raise failure
                if after is not None:
                    after()
        finally:
            for part in parts:
                part.resume()

    # ── the server's threads ──

    def resolve_conflict(self, keep: str, wait: float | None = RESOLVE_WAIT) -> None:
        """The owner's pick: keep this Mac's copy (`mac`) or the disk's (`disk`). The
        pipeline's thread carries it out (apply_decision), so this wakes it and waits up to
        *wait* seconds (None or 0: doesn't wait). Raises ResolveError when it can't be done
        or failed, TimeoutError when it's still going."""
        if keep not in KEEPS:
            raise ResolveError('keep is "mac" or "disk"')
        with self._lock:
            conflict = self.conflict
            if conflict is None:
                raise ResolveError("the database's copies don't disagree")
            if self._decision is not None:
                raise ResolveError("already keeping one of them")
        problem = self.store.disk_problem()
        if problem:
            raise ResolveError(problem)
        if keep == "disk" and conflict.disk.schema > SCHEMA_VERSION:
            raise ResolveError("the disk's copy was written by a newer clipvault: update "
                               "clipvault before keeping it")
        with self._lock:
            self._decision, self._outcome = "mac" if keep == "mac" else "disk", ""
            self._done.clear()
        info(f"Keeping {'this Mac' if keep == 'mac' else 'the disk'}'s copy of the database…")
        self.wake()
        if not wait:
            return
        if not self._done.wait(wait):
            raise TimeoutError("still at it: the page shows when it's done")
        with self._lock:
            outcome = self._outcome
        if outcome:
            raise ResolveError(outcome)

    def request_switch(self, mode: str, wait: float | None = RESOLVE_WAIT) -> None:
        """The owner's switch: keep the library's database on this Mac (`mac`) or on its disk
        (`disk`). Needs the disk, this run's lock and no conflict. The pipeline's thread
        does it (apply_decision); this wakes it and waits up to *wait* seconds (None or 0:
        doesn't wait). ResolveError when it can't be done or failed, TimeoutError when it's
        still going."""
        if mode not in store_mod.MODES:
            raise ResolveError('the database goes to "mac" or "disk"')
        if self.lock is None:
            raise ResolveError("this run of clipvault doesn't hold the library's lock")
        with self._lock:
            if self.store.mode == mode:
                raise ResolveError(f"the database is already on "
                                   f"{'this Mac' if mode == 'mac' else 'its disk'}")
            if self.conflict is not None:
                raise ResolveError("settle which copy of the database to keep first")
            if self._decision is not None or self._switch is not None:
                raise ResolveError("already moving the database")
        problem = self.store.disk_problem()
        if problem:
            raise ResolveError(problem)
        with self._lock:
            self._switch, self._outcome = ("mac" if mode == "mac" else "disk"), ""
            self._done.clear()
        info(f"Moving the database {'to this Mac' if mode == 'mac' else 'to its disk'}…")
        self.wake()
        if not wait:
            return
        if not self._done.wait(wait):
            raise TimeoutError("still at it: the page shows when it's done")
        with self._lock:
            outcome = self._outcome
        if outcome:
            raise ResolveError(outcome)

    def snapshot(self) -> dict[str, Any]:
        """What the page shows (State.storage)."""
        with self._lock:
            return {"mode": self.store.mode, "database": str(self.store.db_path),
                    "backed_up": self.backed_up, "backup_error": self.error,
                    "conflict": self.conflict.to_json() if self.conflict else None,
                    "resolving": self._decision, "switching": self._switch}
