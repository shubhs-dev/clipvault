"""Where a library's database, lock and cache live (store.py): on its disk, or on the Mac,
and what clipvault does when a Mac-mode library's disk is away or isn't this library's."""

from __future__ import annotations

import os
import shutil
import signal
import socket
import subprocess
import sys
import threading
import time
from pathlib import Path

import pytest
from conftest import needs

from clipvault import cli as clipvault, config, fetcher, store
from clipvault.db import LibraryDB, Video
from clipvault.downloads import HOLD_DISK_AWAY, DownloadManager
from clipvault.instance import LibraryBusy, LibraryLock
from clipvault.library import Library, LibraryError
from clipvault.status import PipelineStatus
from clipvault.store import ID_FILE, LibraryStore, StoreError


def mac_library(root: Path) -> LibraryStore:
    """A library on a 'disk' at *root*, switched to keeping its database on the Mac, with a
    database there holding one sorted video."""
    root.mkdir(parents=True, exist_ok=True)
    store.record_mode(root, "mac")
    found = LibraryStore.for_root(root)
    found.ensure_mac_folder()
    with LibraryDB(found.db_path) as db:
        db.upsert(Video(path="Lakes/Alice - Day 1 - Lakes [1080p].mp4", status="sorted",
                        height=1080, size=10, mtime=1.0))
    return found


def unplug(root: Path) -> None:
    shutil.rmtree(root)


# ── resolving ──────────────────────────────────────────────────────────


def test_a_library_keeps_everything_on_its_disk_by_default(tmp_path):
    root = tmp_path / "lib"
    root.mkdir()
    found = LibraryStore.for_root(root)
    assert (found.mode, found.library_id) == ("disk", None)
    assert found.db_path == root / ".clipvault.db"
    assert found.lock_path == root / ".clipvault.lock"
    assert found.cache_dir == root / ".clipvault-cache"
    assert found.disk_state() == "present"
    assert os.listdir(root) == []                      # resolving writes nothing
    gone = LibraryStore.for_root(tmp_path / "Volumes" / "Media")
    assert gone.mode == "disk" and gone.disk_state() == "missing"
    assert not (tmp_path / "Volumes").exists()


def test_a_disk_mode_library_reads_its_id_if_it_has_one(tmp_path):
    (tmp_path / ID_FILE).write_text("6f1c1f9e-3f6e-4c39-9d36-1a7f0f2d6a10\n")
    assert LibraryStore.for_root(tmp_path).library_id == "6f1c1f9e-3f6e-4c39-9d36-1a7f0f2d6a10"


def test_the_data_dir_is_the_env_var_else_the_config_folder(tmp_path, monkeypatch):
    assert store.data_dir() == tmp_path / "mac-data"            # conftest's env var
    monkeypatch.delenv(store.DATA_DIR_ENV)
    assert store.data_dir() == config.config_dir() / "libraries"


def test_a_mac_library_keeps_its_database_lock_and_cache_in_its_own_folder(tmp_path):
    root = tmp_path / "lib"
    found = mac_library(root)
    library_id = (root / ID_FILE).read_text().strip()
    assert store.valid_id(library_id) and found.library_id == library_id
    folder = tmp_path / "mac-data" / library_id
    assert (found.mode, found.mac_folder) == ("mac", folder)
    assert found.db_path == folder / "clipvault.db"
    assert found.lock_path == folder / "clipvault.lock"
    assert found.cache_dir == folder / "cache"
    assert config.load()["libraries"] == {str(root.resolve()): {"id": library_id, "db": "mac"}}
    assert sorted(os.listdir(root)) == [ID_FILE]       # nothing else on the disk
    assert found.disk_state() == "present"


def test_entering_mac_mode_needs_the_disk_and_never_creates_it(tmp_path):
    gone = tmp_path / "Volumes" / "Media"
    with pytest.raises(StoreError, match="disk connected"):
        store.record_mode(gone, "mac")
    assert not (tmp_path / "Volumes").exists() and config.load() == {}


def test_switching_back_to_disk_keeps_the_id(tmp_path):
    root = tmp_path / "lib"
    found = mac_library(root)
    assert store.record_mode(root, "disk") == found.library_id
    back = LibraryStore.for_root(root)
    assert (back.mode, back.library_id, back.db_path) == ("disk", found.library_id,
                                                          root / ".clipvault.db")
    assert store.record_mode(root, "mac") == found.library_id


@pytest.mark.parametrize("mode, is_dir, configured, on_disk, state", [
    ("disk", False, None, None, "missing"),
    ("disk", True, None, None, "present"),
    ("disk", True, "a", "b", "present"),           # the database is on the disk: its own
    ("mac", False, "a", None, "missing"),
    ("mac", True, "a", "a", "present"),
    ("mac", True, "a", "b", "foreign"),
    ("mac", True, "a", None, "unidentified"),
])
def test_disk_state(mode, is_dir, configured, on_disk, state):
    assert store.disk_state(mode, is_dir, configured, on_disk) == state


def test_a_mac_library_tells_its_own_disk_from_another(tmp_path):
    root = tmp_path / "lib"
    found = mac_library(root)
    (root / ID_FILE).write_text("6f1c1f9e-3f6e-4c39-9d36-1a7f0f2d6a10\n")
    assert found.disk_state() == "foreign"
    assert "different library" in found.disk_problem()
    (root / ID_FILE).write_text("garbled")
    assert found.disk_state() == "foreign"
    (root / ID_FILE).unlink()
    assert found.disk_state() == "unidentified"
    assert not (root / ID_FILE).exists()               # never written while resolving
    unplug(root)
    assert found.disk_state() == "missing" and not found.disk_ready()
    assert "disk connected" in found.disk_problem()


@pytest.mark.parametrize("entry", [
    "mac", {"db": "mac"}, {"db": "elsewhere"}, {"db": "mac", "id": "../escape"},
])
def test_a_malformed_entry_is_an_error_not_disk_mode(tmp_path, entry):
    config.save({"libraries": {str(tmp_path.resolve()): entry}})
    with pytest.raises(config.ConfigError):
        LibraryStore.for_root(tmp_path)


def test_a_mac_library_mounted_under_another_name_is_refused(tmp_path):
    root = tmp_path / "Lib1"
    mac_library(root)
    renamed = tmp_path / "Lib1 1"                      # how macOS mounts it after a stray folder
    root.rename(renamed)
    with pytest.raises(StoreError, match="start clipvault on"):
        LibraryStore.for_root(renamed)
    with pytest.raises(StoreError):
        LibraryDB.open(renamed)
    assert not (renamed / ".clipvault.db").exists()


# ── the database and the lock ──────────────────────────────────────────


def test_the_database_opens_from_the_mac_with_the_disk_away(tmp_path):
    root = tmp_path / "lib"
    found = mac_library(root)
    unplug(root)
    with LibraryDB.open(root) as db:
        assert db.path == found.db_path
        assert db.get("Lakes/Alice - Day 1 - Lakes [1080p].mp4") is not None
    with LibraryDB.open(found, in_memory=True) as db:          # a dry run's copy
        assert db.all()
    assert not root.exists()


def test_a_missing_mac_database_is_refused_not_created(tmp_path, monkeypatch):
    root = tmp_path / "lib"
    mac_library(root)
    monkeypatch.setenv(store.DATA_DIR_ENV, str(tmp_path / "elsewhere"))
    with pytest.raises(StoreError, match="isn't there"):
        LibraryDB.open(root)
    with pytest.raises(StoreError):
        LibraryDB.open(root, in_memory=True)
    assert not (tmp_path / "elsewhere").exists()


def test_the_lock_is_on_the_mac_and_works_without_the_disk(tmp_path):
    root = tmp_path / "lib"
    found = mac_library(root)
    unplug(root)
    with LibraryLock(root) as lock:
        assert lock.path == found.lock_path and found.lock_path.is_file()
        with pytest.raises(LibraryBusy):
            LibraryLock(found).acquire()
    assert not root.exists()


# ── the library's files while the disk isn't this library's ────────────


def test_the_library_tab_never_touches_another_librarys_disk(tmp_path):
    root = tmp_path / "lib"
    found = mac_library(root)
    other = root / "Lakes" / "Alice - Day 1 - Lakes [1080p].mp4"   # same path, other disk
    other.parent.mkdir()
    other.write_bytes(b"theirs")
    (root / ID_FILE).write_text("6f1c1f9e-3f6e-4c39-9d36-1a7f0f2d6a10\n")
    with LibraryDB.open(found) as db:
        lib = Library(root, db, threading.RLock(), store=found)
        row = db.get("Lakes/Alice - Day 1 - Lakes [1080p].mp4")
        assert row is not None and not lib.prepare(row)
        with pytest.raises(LibraryError, match="different library"):
            lib.file("Lakes/Alice - Day 1 - Lakes [1080p].mp4")
        # Its own disk is away: an edit waits for that one, and is never applied to this one.
        assert lib.trash("Lakes/Alice - Day 1 - Lakes [1080p].mp4") is True
        with pytest.raises(LibraryError, match="different library"):
            lib.apply_pending()
    assert other.read_bytes() == b"theirs"
    assert not found.cache_dir.exists()


def test_a_blocked_job_fails_without_touching_its_folder(tmp_path):
    target = tmp_path / "lib"
    target.mkdir()
    with fetcher.Engine(1) as eng:
        job = eng.submit(fetcher.Job(1, "https://x/a", target / "_incoming" / "1",
                                     blocked=lambda: "not this library")).result()
    assert job.returncode == -1 and list(job.tail) == ["not this library"]
    assert os.listdir(target) == []


def test_downloads_never_write_to_another_librarys_disk(tmp_path):
    root = tmp_path / "lib"
    found = mac_library(root)
    (root / ID_FILE).write_text("6f1c1f9e-3f6e-4c39-9d36-1a7f0f2d6a10\n")
    db = LibraryDB.open(found, shared=True)
    mgr = DownloadManager(root, db, pace_interval=0, workers=1)
    assert mgr.store == found
    mgr.start()
    try:
        dl = mgr.add("https://x/a", "Alice - Day 2 - Lakes")
        # With nowhere else to go the download waits for the right disk; lifting that hold
        # by hand (a race the hold can't see) still can't write to the wrong one.
        assert mgr.items[dl.id or 0].status == "queued" and mgr.holds == {HOLD_DISK_AWAY}
        mgr.release(HOLD_DISK_AWAY)
        end = time.monotonic() + 15
        while time.monotonic() < end and mgr.items[dl.id or 0].status != "failed":
            time.sleep(0.02)
        assert mgr.items[dl.id or 0].status == "failed"
        assert "different library" in mgr.items[dl.id or 0].error
    finally:
        mgr.shutdown()
        db.close()
    assert sorted(os.listdir(root)) == [ID_FILE]


# ── starting without the disk ──────────────────────────────────────────


def test_the_pipeline_waits_for_a_mac_librarys_disk(tmp_path):
    root = tmp_path / "Volumes" / "Lib"
    found = mac_library(root)
    unplug(root)
    args = clipvault.build_parser().parse_args([str(root), "-O", "-n", "-S"])
    status = PipelineStatus()
    with LibraryDB.open(found) as db:
        clipvault.run(root, db, args, status, store=found)
        assert status.snapshot()["state"] == "disk_missing"
        assert db.get("Lakes/Alice - Day 1 - Lakes [1080p].mp4").status == "sorted"
    assert not root.exists()


def test_the_pipeline_waits_while_the_disk_is_another_librarys(tmp_path):
    root = tmp_path / "lib"
    found = mac_library(root)
    (root / ID_FILE).write_text("6f1c1f9e-3f6e-4c39-9d36-1a7f0f2d6a10\n")
    (root / "Bob - Swim - Lakes.mp4.processing").write_bytes(b"theirs")
    args = clipvault.build_parser().parse_args([str(root), "-O", "-S"])
    status = PipelineStatus()
    with LibraryDB.open(found) as db:
        clipvault.run(root, db, args, status, store=found)
        assert status.snapshot()["state"] == "disk_missing"
    assert (root / "Bob - Swim - Lakes.mp4.processing").exists()   # not "recovered"


@needs("ffprobe", "HandBrakeCLI")   # the loop checks for them before it starts
def test_an_interrupted_encode_is_recovered_once_the_disk_is_there(tmp_path):
    root = tmp_path / "lib"
    found = mac_library(root)
    (root / "Bob - Swim - Lakes.mp4.processing").write_bytes(b"")
    (root / "Bob - Swim - Lakes.mp4.tmp").write_bytes(b"")
    args = clipvault.build_parser().parse_args([str(root), "-O", "-S", "-g", "cpu"])
    with LibraryDB.open(found) as db:
        clipvault.run(root, db, args, PipelineStatus(), store=found)
    assert not list(root.glob("*.processing")) and not list(root.glob("*.tmp"))


def test_queries_answer_from_the_mac_without_the_disk(tmp_path, run_cli):
    root = tmp_path / "Volumes" / "Lib"
    mac_library(root)
    unplug(root)
    for flags in (["-l"], ["-a", "alice"], ["-D"], ["-r"]):
        result = run_cli("clipvault", [str(root), *flags])
        out = result.stdout + result.stderr
        assert result.returncode == 0, out
        assert "isn't there" in out
        if flags != ["-D"]:
            assert "Alice - Day 1 - Lakes" in out or "Nothing below 1080p" in out, flags
    assert not root.exists()


def test_what_needs_the_files_stops_without_the_disk(tmp_path, run_cli):
    root = tmp_path / "Volumes" / "Lib"
    mac_library(root)
    unplug(root)
    video = tmp_path / "Bob - Swim - Lakes.mp4"
    video.write_bytes(b"")
    for flags in (["-n"], ["-O"], ["-s"], ["-I"], ["-A", str(video)]):
        result = run_cli("clipvault", [str(root), *flags])
        out = result.stdout + result.stderr
        assert result.returncode != 0 and "needs the library's disk" in out, (flags, out)
    assert not root.exists() and video.exists()


def test_a_disk_mode_library_without_its_disk_still_stops(tmp_path, run_cli):
    result = run_cli("clipvault", [str(tmp_path / "Volumes" / "Lib"), "-l"])
    assert result.returncode != 0 and "Not a directory" in result.stdout + result.stderr
    assert not (tmp_path / "Volumes").exists()


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


@needs("ffprobe", "HandBrakeCLI")   # the pipeline checks for them before its loop
@pytest.mark.skipif(sys.platform == "win32", reason="POSIX signals")
def test_clipvault_starts_without_a_mac_librarys_disk(tmp_path, sandbox_env, web_password):
    import http.client

    root = tmp_path / "Volumes" / "Lib"
    found = mac_library(root)
    unplug(root)
    port = _free_port()
    proc = subprocess.Popen(
        [sys.executable, "-m", "clipvault.cli", str(root), "-b", "-P", str(port), "-t", "1"],
        env=sandbox_env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    seen: list[str] = []
    try:
        assert proc.stdout is not None
        end = time.monotonic() + 60
        while time.monotonic() < end:
            line = proc.stdout.readline()
            if not line:
                break
            seen.append(line)
            if "Waiting." in "".join(seen) and "Web page at" in "".join(seen):
                break
        out = "".join(seen)
        assert "Web page at" in out and "isn't there" in out, out
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
        conn.request("GET", "/api/me", headers={"Host": f"127.0.0.1:{port}"})
        assert conn.getresponse().status == 200
        conn.close()
        assert found.lock_path.is_file()
    finally:
        proc.send_signal(signal.SIGINT)
        try:
            proc.wait(20)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait()
    assert not root.exists()
