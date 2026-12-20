"""A Mac-mode library's backup on its disk (backup.py) and which copy to keep (reconcile.py):
the reconcile table, writing the backup safely, mirroring the previews, restoring onto the
Mac, settling a conflict both ways while a download runs, and moving the database between the
disk and the Mac (and back) under a running clipvault."""

from __future__ import annotations

import os
import shutil
import sqlite3
import threading
import time
from pathlib import Path

import pytest
from conftest import needs, session_cookie

from clipvault import backup, store
from clipvault.backup import Keeper, Participant
from clipvault.db import SCHEMA_VERSION, Download, LibraryDB, Video
from clipvault.downloads import DownloadManager
from clipvault.instance import LibraryBusy, LibraryLock
from clipvault.reconcile import DiskCopy, MacRecord, decide
from clipvault.store import CACHE_DIR, DB_NAME, LibraryStore

MAC_ONLY = "Lakes/Alice - Day 1 - Lakes [1080p].mp4"
DISK_ONLY = "Hills/Bob - Walk - Hills [1080p].mp4"
SLOW = "https://x/slow?size=8000000&speed=400000"     # 20 s: still running when held


# ── the reconcile table (no I/O) ───────────────────────────────────────

RECORD = MacRecord(exists=True, token="t1", size=100, mtime_ns=5)
SAME = DiskCopy(exists=True, token="t1", size=100, mtime_ns=5)


@pytest.mark.parametrize("mac, disk, verdict", [
    (RECORD, DiskCopy(exists=False), "first_backup"),
    (MacRecord(exists=True), DiskCopy(exists=False), "first_backup"),
    (RECORD, SAME, "in_step"),
    (MacRecord(exists=True, token="t1", size=1, mtime_ns=1, pending="t2"),
     DiskCopy(exists=True, token="t2", size=9, mtime_ns=9), "in_step"),   # crashed mid-record
    (RECORD, DiskCopy(exists=True, token="t9", size=100, mtime_ns=5), "conflict"),
    (RECORD, DiskCopy(exists=True, token="t1", size=101, mtime_ns=5), "conflict"),
    (RECORD, DiskCopy(exists=True, token="t1", size=100, mtime_ns=6), "conflict"),
    (RECORD, DiskCopy(exists=True, token="", size=100, mtime_ns=5), "conflict"),
    (RECORD, DiskCopy(exists=True, readable=False), "conflict"),
    (RECORD, DiskCopy(exists=True, settled=False, token="t1", size=100, mtime_ns=5), "conflict"),
    (MacRecord(exists=True), SAME, "conflict"),              # never backed up to this disk
    (MacRecord(exists=True, pending="t2"), DiskCopy(exists=True, token="", size=1, mtime_ns=1),
     "conflict"),                                           # an empty token never matches
    # Restored from a copy an older clipvault wrote: vouched for by its size and mtime.
    (MacRecord(exists=True, token="", size=100, mtime_ns=5),
     DiskCopy(exists=True, token="", size=100, mtime_ns=5), "in_step"),
    (MacRecord(exists=False), SAME, "restore"),
    (MacRecord(exists=False), DiskCopy(exists=False), "refuse"),
])
def test_the_reconcile_table(mac, disk, verdict):
    found, reason = decide(mac, disk)
    assert found == verdict
    assert bool(reason) == (verdict == "conflict")


# ── helpers ────────────────────────────────────────────────────────────


def mac_library(root: Path) -> LibraryStore:
    """A library on a 'disk' at *root* keeping its database on the Mac, with one video."""
    root.mkdir(parents=True, exist_ok=True)
    store.record_mode(root, "mac")
    found = LibraryStore.for_root(root)
    found.ensure_mac_folder()
    with LibraryDB(found.db_path) as db:
        db.upsert(Video(path=MAC_ONLY, status="sorted", height=1080, size=10, mtime=1.0))
    return found


class Clock:
    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now


def keeper_for(found: LibraryStore) -> tuple[Keeper, Clock]:
    clock = Clock()
    return Keeper(found, every=60, clock=clock), clock


def paths(db_file: Path) -> set[str]:
    """The videos in a database file at rest (immutable: a write still in its -wal isn't
    seen; read a live one through its connection, `live_paths`)."""
    conn = sqlite3.connect(f"{db_file.resolve().as_uri()}?immutable=1", uri=True)
    try:
        return {r[0] for r in conn.execute("SELECT path FROM videos")}
    finally:
        conn.close()


def live_paths(db: LibraryDB) -> set[str]:
    return {v.path for v in db.all()}


def disk_meta(found: LibraryStore) -> dict[str, str]:
    conn = sqlite3.connect(f"{(found.root / DB_NAME).resolve().as_uri()}?immutable=1", uri=True)
    try:
        return dict(conn.execute("SELECT key, value FROM meta").fetchall())
    finally:
        conn.close()


def mac_meta(found: LibraryStore) -> dict[str, str]:
    with LibraryDB(found.db_path) as db:
        return db.meta()


def written_on_disk(found: LibraryStore) -> None:
    """Another clipvault works on the disk's copy (disk mode): it adds a video."""
    with LibraryDB.open(LibraryStore.disk(found.root)) as db:
        db.upsert(Video(path=DISK_ONLY, status="sorted", height=1080, size=20, mtime=2.0))


def until(condition, timeout: float = 15) -> None:
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        if condition():
            return
        time.sleep(0.02)
    raise AssertionError("timed out waiting")


# ── writing the backup ─────────────────────────────────────────────────


def test_the_first_poll_writes_a_self_contained_backup(tmp_path):
    found = mac_library(tmp_path / "lib")
    keeper, _ = keeper_for(found)
    keeper.poll()
    disk = found.root / DB_NAME
    assert paths(disk) == {MAC_ONLY}
    meta = disk_meta(found)
    assert meta["writer"] == "backup" and meta["copy_token"] == mac_meta(found)["backup_token"]
    assert disk.read_bytes()[18:20] == b"\x01\x01"            # rollback journal, not WAL
    leftovers = [p.name for p in found.root.iterdir() if p.name.startswith(DB_NAME)]
    assert leftovers == [DB_NAME]                              # no partial, no sidecars
    assert keeper.snapshot()["backed_up"] is not None and keeper.conflict is None


def test_backups_come_every_interval_and_when_the_disk_is_back(tmp_path):
    found = mac_library(tmp_path / "lib")
    keeper, clock = keeper_for(found)
    keeper.poll()
    first = disk_meta(found)["copy_token"]
    clock.now += 30
    keeper.poll()
    assert disk_meta(found)["copy_token"] == first             # not due yet
    clock.now += 31
    keeper.poll()
    second = disk_meta(found)["copy_token"]
    assert second != first
    # Unplugged, then back a moment later: backed up at once.
    hidden = tmp_path / "away"
    found.root.rename(hidden)
    keeper.poll()
    hidden.rename(found.root)
    clock.now += 1
    keeper.poll()
    assert disk_meta(found)["copy_token"] not in (first, second)


def test_nothing_is_written_to_a_disk_that_isnt_this_librarys(tmp_path):
    found = mac_library(tmp_path / "lib")
    (found.root / store.ID_FILE).write_text("6f1c1f9e-3f6e-4c39-9d36-1a7f0f2d6a10\n")
    keeper, _ = keeper_for(found)
    keeper.poll(force=True)
    keeper.final()
    assert sorted(os.listdir(found.root)) == [store.ID_FILE]


def test_a_backup_that_fails_at_the_rename_leaves_the_last_one_whole(tmp_path, monkeypatch):
    found = mac_library(tmp_path / "lib")
    keeper, clock = keeper_for(found)
    keeper.poll()
    before = (found.root / DB_NAME).read_bytes()
    with LibraryDB(found.db_path) as db:
        db.upsert(Video(path="Lakes/Carol - Swim - Lakes.mp4", status="sorted"))

    def unplugged(*_args):
        raise OSError("the disk went away")

    monkeypatch.setattr(backup.os, "replace", unplugged)
    clock.now += 61
    keeper.poll()
    assert (found.root / DB_NAME).read_bytes() == before
    assert "the disk went away" in keeper.snapshot()["backup_error"]
    monkeypatch.undo()
    # The partial is cleared, and the next try goes through.
    (found.root / (DB_NAME + backup.PARTIAL_SUFFIX)).write_bytes(b"half a copy")
    clock.now += 61
    keeper.poll()
    assert keeper.conflict is None and keeper.error == ""
    assert "Lakes/Carol - Swim - Lakes.mp4" in paths(found.root / DB_NAME)
    assert not (found.root / (DB_NAME + backup.PARTIAL_SUFFIX)).exists()


def test_a_backup_that_fails_while_copying_leaves_the_last_one_whole(tmp_path, monkeypatch):
    found = mac_library(tmp_path / "lib")
    keeper, clock = keeper_for(found)
    keeper.poll()
    before = (found.root / DB_NAME).read_bytes()

    def half_copy(source, dest, meta=None):
        dest.write_bytes(b"half")
        raise sqlite3.OperationalError("disk I/O error")

    monkeypatch.setattr(backup, "_copy_db", half_copy)
    clock.now += 61
    keeper.poll()
    assert (found.root / DB_NAME).read_bytes() == before
    assert not (found.root / (DB_NAME + backup.PARTIAL_SUFFIX)).exists()
    monkeypatch.undo()
    clock.now += 61
    keeper.poll()                                      # still in step with the last backup
    assert keeper.conflict is None


def test_a_crash_between_the_rename_and_the_record_isnt_a_conflict(tmp_path, monkeypatch):
    found = mac_library(tmp_path / "lib")
    keeper, clock = keeper_for(found)
    keeper.poll()
    real = backup._set_meta
    calls: list[dict[str, str]] = []

    def crash_after_rename(path, values):
        calls.append(values)
        if "backup_token" in values:
            raise sqlite3.OperationalError("killed")
        real(path, values)

    monkeypatch.setattr(backup, "_set_meta", crash_after_rename)
    clock.now += 61
    keeper.poll()
    monkeypatch.undo()
    assert disk_meta(found)["copy_token"] == mac_meta(found)["backup_pending"]
    clock.now += 61
    keeper.poll()
    assert keeper.conflict is None and mac_meta(found)["backup_pending"] == ""


# ── conflicts ──────────────────────────────────────────────────────────


def test_a_disk_mode_writer_makes_the_copies_disagree(tmp_path):
    found = mac_library(tmp_path / "lib")
    keeper, clock = keeper_for(found)
    keeper.poll()
    written_on_disk(found)
    meta = disk_meta(found)
    assert meta["writer"] == "disk"
    seen: list[object] = []
    keeper.on_conflict.append(seen.append)
    clock.now += 61
    keeper.poll()
    conflict = keeper.conflict
    assert conflict is not None and seen == [conflict]
    assert "written since" in conflict.reason
    assert (conflict.mac.videos, conflict.disk.videos) == (1, 2)
    assert conflict.disk.writer == "disk"
    # Backups and the mirror stop: the disk's copy stays as it is.
    after = (found.root / DB_NAME).read_bytes()
    (found.cache_dir / "thumbs").mkdir(parents=True)
    (found.cache_dir / "thumbs" / "a.jpg").write_bytes(b"jpg")
    clock.now += 61
    keeper.poll()
    keeper.final()
    assert (found.root / DB_NAME).read_bytes() == after
    assert not (found.root / CACHE_DIR / "thumbs" / "a.jpg").exists()
    assert keeper.snapshot()["conflict"]["disk"]["videos"] == 2


def test_a_copy_written_by_an_older_clipvault_is_a_conflict(tmp_path):
    found = mac_library(tmp_path / "lib")
    keeper, _ = keeper_for(found)
    keeper.poll()
    disk = found.root / DB_NAME
    conn = sqlite3.connect(disk)
    conn.execute("DROP TABLE meta")
    conn.execute("PRAGMA user_version = 11")
    conn.commit()
    conn.close()
    keeper.poll(force=True)
    assert keeper.conflict is not None and "older clipvault" in keeper.conflict.reason
    assert keeper.conflict.disk.schema == 11


def test_unsaved_changes_beside_the_disks_copy_are_a_conflict(tmp_path):
    found = mac_library(tmp_path / "lib")
    keeper, _ = keeper_for(found)
    keeper.poll()
    disk = found.root / DB_NAME
    # A writer that stopped dead: its last change is still in the -wal.
    elsewhere = tmp_path / "elsewhere.db"
    shutil.copy(disk, elsewhere)
    conn = sqlite3.connect(elsewhere)
    conn.execute("PRAGMA journal_mode = WAL")
    conn.execute("PRAGMA wal_autocheckpoint = 0")
    conn.execute("UPDATE videos SET status = 'missing'")
    conn.commit()
    shutil.copy(elsewhere, disk)
    shutil.copy(tmp_path / "elsewhere.db-wal", found.root / (DB_NAME + "-wal"))
    conn.close()
    keeper.poll(force=True)
    assert keeper.conflict is not None and "never saved" in keeper.conflict.reason


# ── restoring onto the Mac ─────────────────────────────────────────────


def test_a_missing_mac_copy_is_restored_from_the_disk(tmp_path):
    found = mac_library(tmp_path / "lib")
    (found.cache_dir / "thumbs").mkdir(parents=True)
    (found.cache_dir / "thumbs" / "a.jpg").write_bytes(b"jpg")
    keeper, _ = keeper_for(found)
    keeper.poll()
    shutil.rmtree(found.mac_folder)                    # the Mac was reformatted
    assert backup.restore_if_missing(found)
    assert paths(found.db_path) == {MAC_ONLY}
    assert (found.cache_dir / "thumbs" / "a.jpg").read_bytes() == b"jpg"
    assert not backup.restore_if_missing(found)        # only when it's missing
    keeper, _ = keeper_for(found)
    keeper.poll()                                      # in step: no conflict
    assert keeper.conflict is None and keeper.error == ""


def test_a_copy_from_an_older_clipvault_is_restored_and_then_in_step(tmp_path):
    root = tmp_path / "lib"
    root.mkdir()
    with LibraryDB(root / DB_NAME) as db:
        db.upsert(Video(path=DISK_ONLY, status="sorted"))
        db.conn.execute("DROP TABLE meta")
        db.conn.execute("PRAGMA user_version = 11")
    store.record_mode(root, "mac")
    found = LibraryStore.for_root(root)
    assert backup.restore_if_missing(found)
    with LibraryDB.open(found) as db:
        assert db.get(DISK_ONLY) is not None
    keeper, _ = keeper_for(found)
    keeper.poll()
    assert keeper.conflict is None
    assert disk_meta(found)["writer"] == "backup"      # the disk carries a token from now on


def test_nothing_to_restore_from_is_refused_as_before(tmp_path):
    found = mac_library(tmp_path / "lib")
    shutil.rmtree(found.mac_folder)
    assert not backup.restore_if_missing(found)
    assert not found.db_path.exists()


# ── the preview cache ──────────────────────────────────────────────────


def test_the_mirror_adds_changes_and_drops(tmp_path):
    src, root = tmp_path / "cache", tmp_path / "lib"
    dst = root / CACHE_DIR
    (src / "thumbs").mkdir(parents=True)
    root.mkdir()
    (src / "thumbs" / "a.jpg").write_bytes(b"aaa")
    (src / "thumbs" / "b.jpg").write_bytes(b"bbb")
    assert backup.mirror(src, dst) == (2, 0)
    assert backup.mirror(src, dst) == (0, 0)            # nothing changed: nothing copied
    (src / "thumbs" / "a.jpg").write_bytes(b"a new one")
    (src / "thumbs" / "b.jpg").unlink()
    (src / "thumbs" / "c.jpg").write_bytes(b"ccc")
    (dst / "thumbs" / ".c.jpg.clipvault-partial").write_bytes(b"half")
    assert backup.mirror(src, dst) == (2, 1)
    assert sorted(p.name for p in (dst / "thumbs").iterdir()) == ["a.jpg", "c.jpg"]
    assert (dst / "thumbs" / "a.jpg").read_bytes() == b"a new one"


def test_the_mirror_never_creates_a_missing_root(tmp_path):
    src = tmp_path / "cache"
    (src / "thumbs").mkdir(parents=True)
    (src / "thumbs" / "a.jpg").write_bytes(b"aaa")
    with pytest.raises(FileNotFoundError):
        backup.mirror(src, tmp_path / "Volumes" / "Lib" / CACHE_DIR)
    assert not (tmp_path / "Volumes").exists()


# ── settling a conflict ────────────────────────────────────────────────


class Running:
    """What web_ui wires up: the pipeline's connection and the download manager's, both
    participants of the keeper, with a download running."""

    def __init__(self, found: LibraryStore, keeper: Keeper) -> None:
        self.pipeline_db = LibraryDB.open(found)
        self.db = LibraryDB.open(found, shared=True)
        self.manager = DownloadManager(found.root, self.db, pace_interval=0, workers=1,
                                       store=found)
        mgr = self.manager

        def held(conflict) -> None:
            if conflict is not None:
                mgr.hold(backup.HOLD_CONFLICT)
            else:
                mgr.release(backup.HOLD_CONFLICT)

        def pause() -> None:
            mgr.hold(backup.HOLD_REOPEN)
            mgr.settle(grace=3)

        keeper.register(Participant(self.pipeline_db))
        keeper.register(Participant(self.db, lock=mgr.lock, pause=pause, reload=mgr.reload,
                                    resume=lambda: mgr.release(backup.HOLD_REOPEN)))
        keeper.on_conflict.append(held)
        mgr.start()

    def close(self) -> None:
        self.manager.shutdown()
        self.db.close()
        self.pipeline_db.close()


def status(mgr: DownloadManager, download_id: int) -> str:
    with mgr.lock:
        return mgr.items[download_id].status


@pytest.fixture
def running(tmp_path, rate_ytdlp):
    made: list[Running] = []
    found = mac_library(tmp_path / "lib")
    keeper, clock = keeper_for(found)

    def make() -> Running:
        made.append(Running(found, keeper))
        return made[0]

    yield found, keeper, clock, make
    for r in made:
        r.close()


def test_keeping_this_macs_copy(running, own_trash):
    found, keeper, clock, make = running
    run = make()
    dl = run.manager.add(SLOW, "A - B - C")
    until(lambda: run.manager.live[dl.id].percent > 5)
    keeper.poll()                                       # the backup knows the download
    written_on_disk(found)
    clock.now += 61
    keeper.poll()
    assert keeper.conflict is not None
    until(lambda: dl.id in run.manager.held)            # stopped, partial kept, still queued
    assert status(run.manager, dl.id) == "queued" and run.manager.running == 0
    assert any((found.root / "_incoming" / str(dl.id)).iterdir())
    assert run.manager.snapshot()["hold"] == [backup.HOLD_CONFLICT]

    keeper.resolve_conflict("mac", wait=0)
    assert keeper.snapshot()["resolving"] == "mac"
    assert keeper.apply_decision()
    assert keeper.conflict is None
    # The disk's copy is in the Trash, whole, with the row only it had.
    trashed = list(own_trash.glob("clipvault database from the disk*/clipvault.db"))
    assert len(trashed) == 1 and DISK_ONLY in paths(trashed[0])
    # A fresh backup of the Mac's copy, which kept every row of its own.
    assert paths(found.root / DB_NAME) == {MAC_ONLY}
    assert disk_meta(found)["copy_token"] == mac_meta(found)["backup_token"]
    with run.manager.lock:
        assert run.pipeline_db.get(MAC_ONLY) is not None
    # The download carries on.
    until(lambda: status(run.manager, dl.id) == "downloading")
    assert not run.manager.held and run.manager.snapshot()["hold"] == []
    clock.now += 61
    keeper.poll()
    assert keeper.conflict is None


def test_keeping_the_disks_copy(running, own_trash):
    found, keeper, clock, make = running
    (found.cache_dir / "thumbs").mkdir(parents=True)
    (found.cache_dir / "thumbs" / "mac.jpg").write_bytes(b"mac")
    run = make()
    dl = run.manager.add(SLOW, "A - B - C")
    until(lambda: status(run.manager, dl.id) == "downloading")
    keeper.poll()                                       # the backup knows the download
    with run.manager.lock:                              # a change only the Mac's copy has
        run.pipeline_db.upsert(Video(path="Lakes/Carol - Swim - Lakes.mp4", status="sorted"))
        run.db.save_download(Download(url="https://x/mac-only", name="M - N - O"))
    written_on_disk(found)
    (found.root / CACHE_DIR / "thumbs" / "disk.jpg").write_bytes(b"disk")
    clock.now += 61
    keeper.poll()
    assert keeper.conflict is not None
    until(lambda: dl.id in run.manager.held)

    done = threading.Event()
    errors: list[BaseException] = []

    def page() -> None:                                 # the route, on a server thread
        try:
            keeper.resolve_conflict("disk", wait=30)
        except BaseException as exc:                    # noqa: BLE001
            errors.append(exc)
        done.set()

    threading.Thread(target=page).start()
    until(lambda: keeper.snapshot()["resolving"] == "disk")
    assert keeper.apply_decision()                      # the pipeline's thread
    assert done.wait(10) and not errors
    assert keeper.conflict is None

    # Every row of the disk's copy is the Mac's now, through both reopened connections.
    assert paths(found.db_path) == {MAC_ONLY, DISK_ONLY}
    assert run.pipeline_db.get(DISK_ONLY) is not None
    assert run.pipeline_db.get("Lakes/Carol - Swim - Lakes.mp4") is None
    with run.manager.lock:
        assert run.db.get(DISK_ONLY) is not None
        urls = {d.url for d in run.db.downloads()}
    assert urls == {SLOW}
    # This Mac's copy is in the Trash, with the rows only it had.
    trashed = list(own_trash.glob("clipvault database on this Mac*/clipvault.db"))
    assert len(trashed) == 1 and "Lakes/Carol - Swim - Lakes.mp4" in paths(trashed[0])
    # The disk's previews are the Mac's.
    assert sorted(p.name for p in (found.cache_dir / "thumbs").iterdir()) == ["disk.jpg", "mac.jpg"]
    # The queue is read from the kept copy, and the download carries on.
    until(lambda: status(run.manager, dl.id) == "downloading")
    assert not run.manager.held and run.manager.snapshot()["hold"] == []
    # In step from here: the next backup goes through.
    clock.now += 61
    keeper.poll()
    assert keeper.conflict is None and keeper.backed_up is not None
    assert paths(found.root / DB_NAME) == {MAC_ONLY, DISK_ONLY}


def test_keeping_the_disks_copy_trashes_the_dropped_downloads_folders(running, own_trash):
    found, keeper, clock, make = running
    run = make()
    keeper.poll()                                       # a backup without downloads
    # Each copy then makes a download 1 of its own; the Mac's left its file in _incoming/1.
    with run.manager.lock:
        mine = run.db.save_download(Download(url="https://x/mac-only", name="Mac - Only - X",
                                             status="paused"))
    with LibraryDB.open(LibraryStore.disk(found.root)) as db:
        theirs = db.save_download(Download(url="https://x/disk-only", name="Disk - Only - X",
                                           status="paused"))
    assert mine.id == theirs.id == 1
    folder = found.root / "_incoming" / "1"
    folder.mkdir(parents=True)
    from clipvault.downloads import job_owner
    (folder / ".clipvault-job").write_text(job_owner(mine))
    (folder / "Mac - Only - X.mp4").write_bytes(b"the mac's")
    clock.now += 61
    keeper.poll()
    assert keeper.conflict is not None
    keeper.resolve_conflict("disk", wait=0)
    assert keeper.apply_decision() and keeper.conflict is None
    assert not folder.exists()
    assert (own_trash / "1 (a dropped download's)" / "Mac - Only - X.mp4").read_bytes() == b"the mac's"
    with run.manager.lock:
        assert run.manager.items[1].url == "https://x/disk-only"


def test_a_pick_needs_a_conflict_and_the_disk(running):
    found, keeper, clock, make = running
    with pytest.raises(backup.ResolveError):
        keeper.resolve_conflict("mac", wait=0)
    keeper.poll()
    written_on_disk(found)
    clock.now += 61
    keeper.poll()
    with pytest.raises(backup.ResolveError):
        keeper.resolve_conflict("both", wait=0)
    found.root.rename(found.root.with_name("away"))
    with pytest.raises(backup.ResolveError):
        keeper.resolve_conflict("disk", wait=0)
    assert keeper.conflict is not None


def test_a_failed_swap_reopens_the_connections_and_keeps_the_conflict(running, monkeypatch):
    found, keeper, clock, make = running
    run = make()
    keeper.poll()
    written_on_disk(found)
    clock.now += 61
    keeper.poll()

    def refused(*_args):
        raise RuntimeError("the Trash refused it")

    monkeypatch.setattr(backup, "move_to_trash", refused)
    keeper.resolve_conflict("mac", wait=0)
    keeper.apply_decision()
    assert keeper.conflict is not None
    assert DISK_ONLY in paths(found.root / DB_NAME)     # put back, not deleted

    monkeypatch.setattr(backup, "copy_into_mac",
                        lambda _store: (_ for _ in ()).throw(OSError("copy failed")))
    keeper.resolve_conflict("disk", wait=0)
    keeper.apply_decision()
    assert keeper.conflict is not None
    assert run.pipeline_db.get(MAC_ONLY) is not None    # both connections work again
    with run.manager.lock:
        assert run.db.get(MAC_ONLY) is not None
    assert run.manager.snapshot()["hold"] == [backup.HOLD_CONFLICT]


def test_a_reopened_connection_refuses_a_missing_file(tmp_path):
    found = mac_library(tmp_path / "lib")
    db = LibraryDB.open(found)
    db.close()
    found.db_path.rename(found.db_path.with_name("elsewhere.db"))
    with pytest.raises(sqlite3.OperationalError):
        db.reopen()
    assert not found.db_path.exists()


def test_a_disk_mode_open_stamps_a_new_token(tmp_path):
    root = tmp_path / "lib"
    root.mkdir()
    tokens = []
    for _ in range(2):
        with LibraryDB.open(root) as db:
            tokens.append(db.meta()["copy_token"])
    assert tokens[0] != tokens[1]
    with LibraryDB.open(root, in_memory=True) as db:   # a dry run's copy changes nothing
        pass
    with LibraryDB(root / DB_NAME) as db:
        assert db.meta()["copy_token"] == tokens[1]


# ── the pipeline, the page and the command ─────────────────────────────


@needs("ffprobe", "HandBrakeCLI")   # the loop checks for them before it starts
def test_the_pipeline_waits_out_a_conflict(tmp_path):
    from clipvault import cli as clipvault
    from clipvault.status import PipelineStatus

    found = mac_library(tmp_path / "lib")
    keeper, clock = keeper_for(found)
    keeper.poll()
    written_on_disk(found)
    (found.root / "Bob - Swim - Lakes.mp4.processing").write_bytes(b"")
    clock.now += 61
    args = clipvault.build_parser().parse_args([str(found.root), "-O", "-S"])
    status = PipelineStatus()
    with LibraryDB.open(found) as db:
        clipvault.run(found.root, db, args, status, store=found, keeper=keeper)
        assert status.snapshot()["state"] == "db_conflict"
        assert db.get(DISK_ONLY) is None
    assert (found.root / "Bob - Swim - Lakes.mp4.processing").exists()   # nothing touched


def test_the_page_receives_the_conflict(tmp_path):
    from fastapi.testclient import TestClient

    from clipvault.server import ClipvaultServer

    found = mac_library(tmp_path / "lib")
    keeper, clock = keeper_for(found)
    keeper.poll()
    written_on_disk(found)
    clock.now += 61
    keeper.poll()
    db = LibraryDB.open(found, shared=True)
    manager = DownloadManager(found.root, db, pace_interval=0, store=found)
    manager.hold(backup.HOLD_CONFLICT)
    server = ClipvaultServer(manager, port=0)
    try:
        client = TestClient(server.app, base_url=f"http://127.0.0.1:{server.port}",
                            headers=session_cookie(server))
        assert client.get("/api/state").json()["storage"]["mode"] == "mac"   # no keeper: idle
        server.keeper = keeper
        state = client.get("/api/state").json()
        conflict = state["storage"]["conflict"]
        assert conflict["disk"]["videos"] == 2 and conflict["mac"]["videos"] == 1
        assert conflict["disk"]["writer"] == "disk" and conflict["disk"]["schema"] == SCHEMA_VERSION
        assert state["hold"] == [backup.HOLD_CONFLICT]
    finally:
        server.socket.close()
        manager.shutdown()
        db.close()


def test_starting_clipvault_restores_a_missing_mac_copy(tmp_path, run_cli):
    found = mac_library(tmp_path / "lib")
    keeper, _ = keeper_for(found)
    keeper.poll()
    shutil.rmtree(found.mac_folder)
    result = run_cli("clipvault", [str(found.root), "-l"])
    out = result.stdout + result.stderr
    assert result.returncode == 0 and "Restored the database" in out, out
    assert paths(found.db_path) == {MAC_ONLY}


# ── switching where the database lives ───────────────────────────────


def disk_library(root: Path) -> LibraryStore:
    """A library keeping its database on its disk at *root*, with one video."""
    root.mkdir(parents=True, exist_ok=True)
    found = LibraryStore.disk(root)
    with LibraryDB.open(found) as db:
        db.upsert(Video(path=MAC_ONLY, status="sorted", height=1080, size=10, mtime=1.0))
    return found


@pytest.fixture
def switching(tmp_path, rate_ytdlp):
    """A running library (Running) whose keeper holds its lock and hands a switch's store to
    the download manager, as web_ui does. make(found) starts it on *found*."""
    made: list[tuple[Running, LibraryLock]] = []

    def make(found: LibraryStore) -> tuple[Running, Keeper, Clock, LibraryLock]:
        lock = LibraryLock(found).acquire()
        clock = Clock()
        keeper = Keeper(found, every=60, clock=clock, lock=lock)
        run = Running(found, keeper)
        keeper.on_store.append(run.manager.set_store)
        made.append((run, lock))
        return run, keeper, clock, lock

    yield make
    for run, lock in made:
        run.close()
        lock.release()


def busy(found: LibraryStore) -> bool:
    try:
        LibraryLock(found).acquire().release()
    except LibraryBusy:
        return True
    return False


def test_moving_the_database_to_this_mac_while_a_download_runs(tmp_path, switching):
    on_disk = disk_library(tmp_path / "lib")
    (on_disk.cache_dir / "thumbs").mkdir(parents=True)
    (on_disk.cache_dir / "thumbs" / "a.jpg").write_bytes(b"a")
    run, keeper, clock, lock = switching(on_disk)
    dl = run.manager.add(SLOW, "A - B - C")
    until(lambda: status(run.manager, dl.id) == "downloading")
    assert keeper.snapshot()["mode"] == "disk"

    keeper.request_switch("mac", wait=0)
    assert keeper.snapshot()["switching"] == "mac"
    assert keeper.apply_decision()
    on_mac = LibraryStore.for_root(on_disk.root)
    assert on_mac.mode == "mac" and keeper.store == on_mac
    assert keeper.snapshot()["switching"] is None and keeper.snapshot()["mode"] == "mac"
    # Everything works on the Mac's copy now: both connections, and the download manager.
    assert paths(on_mac.db_path) == {MAC_ONLY}
    assert run.pipeline_db.path == on_mac.db_path and run.db.path == on_mac.db_path
    assert run.manager.store == on_mac
    run.pipeline_db.upsert(Video(path=DISK_ONLY, status="sorted"))
    with run.manager.lock:
        assert DISK_ONLY in live_paths(run.db)          # the other connection sees it
    assert DISK_ONLY not in paths(on_disk.db_path)
    # The previews came along; the disk's copy stays as the first backup, in step.
    assert (on_mac.cache_dir / "thumbs" / "a.jpg").read_bytes() == b"a"
    assert mac_meta(on_mac)["backup_token"] == disk_meta(on_mac)["copy_token"]
    # The lock moved with it: the Mac folder's is held, the disk's free.
    assert lock.path == on_mac.lock_path and busy(on_mac) and not busy(on_disk)
    # The download carries on, and the backups run as usual from here.
    until(lambda: status(run.manager, dl.id) == "downloading")
    assert run.manager.snapshot()["hold"] == []
    clock.now += 61
    keeper.poll()
    assert keeper.conflict is None and keeper.backed_up is not None
    assert paths(on_disk.root / DB_NAME) == {MAC_ONLY, DISK_ONLY}


def test_moving_the_database_back_to_its_disk(tmp_path, switching, own_trash):
    on_mac = mac_library(tmp_path / "lib")
    (on_mac.cache_dir / "thumbs").mkdir(parents=True)
    (on_mac.cache_dir / "thumbs" / "m.jpg").write_bytes(b"m")
    run, keeper, clock, lock = switching(on_mac)
    keeper.poll()                                       # the first backup
    run.pipeline_db.upsert(Video(path=DISK_ONLY, status="sorted"))   # newer than the backup
    backed = mac_meta(on_mac)["backup_token"]
    dl = run.manager.add(SLOW, "A - B - C")
    until(lambda: status(run.manager, dl.id) == "downloading")

    keeper.request_switch("disk", wait=0)
    assert keeper.apply_decision()
    on_disk = LibraryStore.for_root(on_mac.root)
    assert on_disk.mode == "disk" and keeper.store == on_disk
    # A last backup brought the disk's copy up to date, and both connections opened it.
    assert paths(on_disk.db_path) == {MAC_ONLY, DISK_ONLY}
    assert run.pipeline_db.path == on_disk.db_path and run.db.path == on_disk.db_path
    assert run.manager.store == on_disk
    # It's a disk-mode copy, with a token of its own.
    assert disk_meta(on_disk)["copy_token"] not in ("", backed)
    assert (on_disk.cache_dir / "thumbs" / "m.jpg").read_bytes() == b"m"
    # This Mac's folder (its copy, previews and lock file) is in the Trash; the ID stays.
    assert on_mac.mac_folder is not None and not on_mac.mac_folder.exists()
    trashed = list(own_trash.glob(f"{on_mac.library_id}*/clipvault.db"))
    assert len(trashed) == 1 and paths(trashed[0]) == {MAC_ONLY, DISK_ONLY}
    assert on_disk.library_id == on_mac.library_id
    assert lock.path == on_disk.lock_path and busy(on_disk)
    # The download carries on; nothing backs up in disk mode.
    until(lambda: status(run.manager, dl.id) == "downloading")
    clock.now += 61
    keeper.poll()
    assert not keeper.active and keeper.conflict is None


def test_there_and_back_is_one_library(tmp_path, switching, own_trash):
    on_disk = disk_library(tmp_path / "lib")
    run, keeper, _, _ = switching(on_disk)
    for mode in ("mac", "disk", "mac"):
        keeper.request_switch(mode, wait=0)
        assert keeper.apply_decision() and keeper.store.mode == mode
        run.pipeline_db.upsert(Video(path=f"Lakes/{mode}.mp4", status="sorted"))
    assert live_paths(run.pipeline_db) == {MAC_ONLY, "Lakes/mac.mp4", "Lakes/disk.mp4"}
    assert keeper.store.library_id == store.read_id(on_disk.root)


def test_a_switch_is_refused_when_it_cant_be_done(tmp_path, switching):
    on_mac = mac_library(tmp_path / "lib")
    run, keeper, clock, _ = switching(on_mac)
    with pytest.raises(backup.ResolveError, match="already"):
        keeper.request_switch("mac", wait=0)
    with pytest.raises(backup.ResolveError):
        keeper.request_switch("cloud", wait=0)
    keeper.poll()
    written_on_disk(on_mac)                             # the disk was used elsewhere
    clock.now += 61
    keeper.poll()
    assert keeper.conflict is not None
    with pytest.raises(backup.ResolveError, match="settle"):
        keeper.request_switch("disk", wait=0)
    # Without the lock (a run that doesn't hold it), nothing moves.
    with pytest.raises(backup.ResolveError, match="lock"):
        Keeper(on_mac).request_switch("disk", wait=0)


def test_the_disk_away_refuses_a_switch(tmp_path, switching):
    on_disk = disk_library(tmp_path / "Volumes" / "lib")
    _, keeper, _, _ = switching(on_disk)
    away = tmp_path / "Volumes" / "lib-away"
    on_disk.root.rename(away)
    try:
        with pytest.raises(backup.ResolveError, match="connected"):
            keeper.request_switch("mac", wait=0)
    finally:
        away.rename(on_disk.root)


def test_moving_back_onto_a_disk_used_elsewhere_is_refused(tmp_path, switching):
    on_mac = mac_library(tmp_path / "lib")
    run, keeper, _, lock = switching(on_mac)
    keeper.poll()
    written_on_disk(on_mac)       # not yet noticed: the next poll would find the conflict
    keeper.request_switch("disk", wait=0)
    assert keeper.apply_decision()
    assert keeper.store == on_mac and LibraryStore.for_root(on_mac.root).mode == "mac"
    assert keeper._outcome and "settle" in keeper._outcome
    # Neither copy was touched: the disk keeps the other Mac's work, this one its own.
    assert DISK_ONLY in paths(on_mac.root / DB_NAME) and DISK_ONLY not in paths(on_mac.db_path)
    assert run.pipeline_db.path == on_mac.db_path and lock.path == on_mac.lock_path


def test_a_failed_copy_leaves_the_library_on_its_disk(tmp_path, switching, monkeypatch):
    on_disk = disk_library(tmp_path / "lib")
    run, keeper, _, lock = switching(on_disk)

    def broken(found: LibraryStore) -> str:
        raise OSError("no space left on device")

    monkeypatch.setattr(backup, "copy_into_mac", broken)
    keeper.request_switch("mac", wait=0)
    assert keeper.apply_decision()
    assert "no space" in keeper._outcome
    assert keeper.store == on_disk and LibraryStore.for_root(on_disk.root).mode == "disk"
    assert run.pipeline_db.path == on_disk.db_path and run.manager.store == on_disk
    run.pipeline_db.upsert(Video(path=DISK_ONLY, status="sorted"))   # reopened, and working
    # The disk's lock is still held; the Mac folder's was let go.
    assert lock.path == on_disk.lock_path and busy(on_disk)
    assert not busy(LibraryStore.mac(on_disk.root, store.read_id(on_disk.root) or ""))
    assert run.manager.snapshot()["hold"] == []


def test_the_page_waits_for_the_switch(tmp_path, switching):
    on_disk = disk_library(tmp_path / "lib")
    _, keeper, _, _ = switching(on_disk)
    done = threading.Event()
    errors: list[BaseException] = []

    def page() -> None:                                 # the route, on a server thread
        try:
            keeper.request_switch("mac", wait=30)
        except BaseException as exc:                    # noqa: BLE001
            errors.append(exc)
        done.set()

    threading.Thread(target=page).start()
    until(lambda: keeper.snapshot()["switching"] == "mac")
    with pytest.raises(backup.ResolveError, match="already moving"):
        keeper.request_switch("mac", wait=0)
    assert keeper.apply_decision()                      # the pipeline's thread
    assert done.wait(10) and not errors


def test_a_switch_to_disk_mode_drops_the_mac_download_folder(tmp_path, switching, own_trash,
                                                             monkeypatch):
    monkeypatch.setattr(Path, "home", staticmethod(lambda: tmp_path))   # the folder's in it
    on_mac = mac_library(tmp_path / "Volumes" / "lib")
    run, keeper, _, _ = switching(on_mac)
    folder = tmp_path / "Downloads"
    run.manager.set_download_folder(folder)
    keeper.poll()
    keeper.request_switch("disk", wait=0)
    assert keeper.apply_decision()
    assert run.manager.folder is None and run.manager.target == on_mac.root
    # Kept in config.json: a switch back to the Mac gets it back.
    keeper.request_switch("mac", wait=0)
    assert keeper.apply_decision()
    assert run.manager.folder == folder


def test_the_running_page_follows_a_switch(tmp_path):
    """web_ui hands a switch's store to everything that holds one: the download manager, the
    Library and Review tabs' backend, the indexer, and the page's State."""
    from fastapi.testclient import TestClient

    from clipvault import cli as clipvault

    on_disk = disk_library(tmp_path / "lib")
    args = clipvault.build_parser().parse_args([str(on_disk.root), "--no-browser", "-P", "0"])
    args.hosts = ()                                     # main() fills it in from config.json
    with LibraryLock(on_disk) as lock, LibraryDB.open(on_disk) as pipeline_db:
        keeper = Keeper(on_disk, lock=lock)
        keeper.register(Participant(pipeline_db))
        with clipvault.web_ui(on_disk.root, args, lock=lock, store=on_disk, keeper=keeper) as web:
            client = TestClient(web.server.app, base_url=f"http://127.0.0.1:{web.server.port}",
                                headers=session_cookie(web.server))
            assert client.get("/api/state").json()["storage"]["mode"] == "disk"
            keeper.request_switch("mac", wait=0)
            assert keeper.apply_decision() and not keeper._outcome
            on_mac = keeper.store
            assert on_mac.mode == "mac"
            assert web.manager.store == on_mac and web.server.library.store == on_mac
            assert web.indexer is not None and web.indexer.store == on_mac
            storage = client.get("/api/state").json()["storage"]
            assert storage["mode"] == "mac" and storage["database"] == str(on_mac.db_path)
            assert storage["switching"] is None
        assert keeper.on_store == []                    # unhooked on the way out


def test_the_storage_and_keep_routes(tmp_path, switching):
    """The Settings toggle and the conflict banner's buttons: each queues the keeper's work,
    which the pipeline's thread (this one, as in cli.run) carries out while the route waits
    on a server thread."""
    from fastapi.testclient import TestClient

    from clipvault.server import ClipvaultServer

    on_disk = disk_library(tmp_path / "lib")
    run, keeper, clock, _ = switching(on_disk)
    server = ClipvaultServer(run.manager, port=0)

    def waited(path: str, body: dict):
        """POST from a server thread, the pipeline's work done here meanwhile."""
        answers = []
        call = threading.Thread(target=lambda: answers.append(http.post(path, json=body)))
        call.start()
        while call.is_alive():
            keeper.apply_decision()
            time.sleep(0.02)
        call.join()
        return answers[0]

    try:
        http = TestClient(server.app, base_url=f"http://127.0.0.1:{server.port}",
                          headers=session_cookie(server))
        assert http.post("/api/settings/storage", json={"mode": "mac"}).status_code == 409
        server.keeper = keeper
        answer = waited("/api/settings/storage", {"mode": "mac"})
        assert answer.status_code == 200, answer.text
        assert answer.json()["mode"] == "mac" and answer.json()["switching"] is None
        again = http.post("/api/settings/storage", json={"mode": "mac"})
        assert again.status_code == 409 and "already" in again.json()["error"]
        assert http.post("/api/settings/storage", json={"mode": "cloud"}).status_code == 400

        nothing = http.post("/api/storage/keep", json={"keep": "mac"})
        assert nothing.status_code == 409 and "disagree" in nothing.json()["error"]
        keeper.poll()
        written_on_disk(keeper.store)
        clock.now += 61
        keeper.poll()
        assert http.get("/api/state").json()["storage"]["conflict"] is not None
        kept = waited("/api/storage/keep", {"keep": "disk"})
        assert kept.status_code == 200, kept.text
        assert kept.json()["conflict"] is None
        assert DISK_ONLY in live_paths(run.pipeline_db)
    finally:
        server.socket.close()
