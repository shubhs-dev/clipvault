"""The pending list (pending.py): edits made with the library's disk away, never dropped
unconfirmed, and applied on request once it's back."""

from __future__ import annotations

import threading
from pathlib import Path

import pytest
from conftest import needs, session_cookie
from fastapi.testclient import TestClient

from clipvault import store
from clipvault.db import SCHEMA_VERSION, LibraryDB, Video
from clipvault.downloads import DownloadManager
from clipvault.library import DiskAway, Library, LibraryError
from clipvault.pending import WouldDrop
from clipvault.server import ClipvaultServer
from clipvault.status import PipelineStatus
from clipvault.store import LibraryStore

ONE = "Lakes/Alice - Day 1 - Lakes [1080p].mp4"
TWO = "Lakes/Alice - Day 1 - Lakes [720p].mp4"
OTHER = "Peaks/Carol - Summit - Peaks.mp4"
PARKED = "_review/Alice - Day 1 - Lakes.mp4"


class Disk:
    """A Mac-mode library whose disk can be unplugged with its files on it."""

    def __init__(self, home: Path) -> None:
        self.root = home / "Volumes" / "Lib"
        self.root.mkdir(parents=True)
        store.record_mode(self.root, "mac")
        self.store = LibraryStore.for_root(self.root)
        self.store.ensure_mac_folder()
        with LibraryDB(self.store.db_path) as db:
            for n, path in enumerate((ONE, TWO, OTHER, PARKED), 10):
                (self.root / path).parent.mkdir(exist_ok=True)
                (self.root / path).write_bytes(b"x" * n)
                review = path == PARKED
                db.upsert(Video(path=path, status="review" if review else "sorted", size=n,
                                backend="x265", compared_with=ONE if review else ""))

    def unplug(self) -> None:
        self.root.rename(self.root.with_name("unplugged"))

    def plug(self) -> None:
        self.root.with_name("unplugged").rename(self.root)

    def has(self, path: str) -> bool:
        return (self.root / path).is_file()


@pytest.fixture
def disk(tmp_path, monkeypatch):
    monkeypatch.setattr(Path, "home", staticmethod(lambda: tmp_path))
    return Disk(tmp_path)


@pytest.fixture
def lib(disk):
    with LibraryDB.open(disk.store, shared=True) as db:
        yield Library(disk.root, db, threading.RLock(), store=disk.store)


def ids(lib: Library) -> list[int]:
    return [e["id"] for e in lib.pending_edits()]


def vid(lib: Library, path: str) -> int:
    found = lib.db.video_id(path)
    assert found is not None
    return found


def test_edits_wait_for_the_disk_and_survive_a_restart(disk, lib):
    disk.unplug()
    answer = lib.rename(OTHER, "Dave", "Summit", "Hills")
    assert answer["queued"] and answer["path"] == OTHER      # still what's on the disk
    assert lib.trash(TWO) is True
    assert lib.decide(PARKED, "both", "Alice", "Day 2", "Lakes") is True
    assert not disk.root.exists()
    with LibraryDB.open(disk.store, shared=True) as db:      # another run of clipvault
        again = Library(disk.root, db, threading.RLock(), store=disk.store)
        assert [(e["kind"], e["name"]) for e in again.pending_edits()] == [
            ("rename", "Dave - Summit - Hills.mp4"), ("trash", ""),
            ("decide", "Alice - Day 2 - Lakes.mp4")]
        with pytest.raises(DiskAway):
            again.apply_pending()
        disk.plug()
        assert disk.has(OTHER) and disk.has(TWO)             # nothing runs by itself
        assert again.apply_pending() == {"applied": 3, "failed": 0}
        assert again.pending_edits() == []
        assert db.get("Hills/Dave - Summit - Hills.mp4") and db.get(TWO) is None
    assert disk.has("Hills/Dave - Summit - Hills.mp4") and disk.has("Alice - Day 2 - Lakes.mp4")
    assert not disk.has(TWO) and not disk.has(OTHER) and not disk.has(PARKED) and disk.has(ONE)


def test_a_second_edit_needs_the_first_named_to_replace_it(disk, lib):
    disk.unplug()
    lib.rename(OTHER, "Dave", "Summit", "Peaks")
    first = ids(lib)
    with pytest.raises(WouldDrop) as refused:
        lib.trash(OTHER)
    assert [e["id"] for e in refused.value.edits] == first == ids(lib)
    with pytest.raises(WouldDrop):
        lib.trash(OTHER, drop=[first[0] + 100])              # not the one it would drop
    lib.trash(OTHER, drop=first)
    assert [e["kind"] for e in lib.pending_edits()] == ["trash"] and ids(lib) != first


@pytest.mark.parametrize("edit", [
    lambda lib, **k: lib.rename(OTHER, "Eve", "Summit", "Peaks", **k),
    lambda lib, **k: lib.trash(OTHER, **k),
    lambda lib, **k: lib.trash_many([vid(lib, TWO), vid(lib, OTHER)], **k),
])
def test_a_direct_edit_drops_a_pending_one_only_when_confirmed(disk, lib, edit):
    disk.unplug()
    lib.rename(OTHER, "Dave", "Summit", "Peaks")
    disk.plug()
    with pytest.raises(WouldDrop):
        edit(lib)
    assert disk.has(OTHER) and disk.has(TWO) and len(ids(lib)) == 1
    edit(lib, drop=ids(lib))
    assert not disk.has(OTHER) and ids(lib) == []


def test_a_direct_edit_that_fails_drops_nothing(disk, lib):
    disk.unplug()
    lib.rename(ONE, "Dave", "Day 1", "Lakes")
    disk.plug()
    (disk.root / "Lakes/Eve - Day 1 - Lakes [1080p].mp4").write_bytes(b"there")
    with pytest.raises(LibraryError, match="already exists"):
        lib.rename(ONE, "Eve", "Day 1", "Lakes", drop=ids(lib))
    assert len(ids(lib)) == 1


def test_renaming_back_clears_the_pending_rename(disk, lib):
    disk.unplug()
    assert lib.rename(OTHER, "Carol", "Summit", "Peaks")["queued"] is False
    lib.rename(OTHER, "Dave", "Summit", "Peaks")
    assert lib.rename(OTHER, "Carol", "Summit", "Peaks", drop=ids(lib))["queued"] is False
    assert ids(lib) == []


def test_one_that_fails_stays_with_its_reason_and_the_rest_go_on(disk, lib):
    disk.unplug()
    lib.rename(ONE, "Dave", "Day 1", "Lakes")
    lib.trash(TWO)
    lib.trash(OTHER)
    disk.plug()
    (disk.root / "Lakes/Dave - Day 1 - Lakes [1080p].mp4").write_bytes(b"in the way")
    (disk.root / TWO).write_bytes(b"another file under its name")
    assert lib.apply_pending() == {"applied": 1, "failed": 2}
    rename, trash = lib.pending_edits()
    assert "already exists" in rename["error"] and "has changed" in trash["error"]
    assert disk.has(ONE) and disk.has(TWO) and not disk.has(OTHER)
    (disk.root / "Lakes/Dave - Day 1 - Lakes [1080p].mp4").unlink()
    assert lib.apply_pending() == {"applied": 1, "failed": 1}


def test_an_edit_follows_a_file_moved_by_hand(disk, lib):
    disk.unplug()
    lib.trash(OTHER)
    disk.plug()
    (disk.root / OTHER).rename(disk.root / "Lakes/Moved.mp4")
    lib.db.move(OTHER, "Lakes/Moved.mp4")                    # as the pipeline's sync does
    assert lib.pending_edits()[0]["videos"][0]["path"] == "Lakes/Moved.mp4"
    assert lib.apply_pending()["applied"] == 1 and not disk.has("Lakes/Moved.mp4")


def test_an_edit_of_a_video_that_has_gone_stays_with_the_reason(disk, lib):
    disk.unplug()
    lib.trash(OTHER)
    disk.plug()
    lib.db.remove(OTHER)
    assert lib.apply_pending() == {"applied": 0, "failed": 1}
    assert "isn't in the library any more" in lib.pending_edits()[0]["error"]
    assert disk.has(OTHER)


def test_the_disk_going_mid_apply_blames_no_edit(disk, lib, monkeypatch):
    disk.unplug()
    lib.trash(OTHER)
    disk.plug()

    def gone(path, note, **_):
        disk.unplug()
        raise OSError("device not configured")

    monkeypatch.setattr(lib, "_trash", gone)
    with pytest.raises(DiskAway):
        lib.apply_pending()
    assert [e["error"] for e in lib.pending_edits()] == [""]


def test_the_copy_to_keep_is_never_lost(disk, lib):
    disk.unplug()
    one, two = vid(lib, ONE), vid(lib, TWO)
    assert lib.trash_many([two], keep=one)[0]["queued"]
    with pytest.raises(LibraryError, match="is the copy a pending edit keeps"):
        lib.trash(ONE, drop=ids(lib))
    disk.plug()
    with pytest.raises(LibraryError, match="is the copy a pending edit keeps"):
        lib.trash(ONE, drop=ids(lib))                        # nor directly
    (disk.root / ONE).unlink()
    assert lib.apply_pending() == {"applied": 0, "failed": 1}
    assert disk.has(TWO)


@pytest.mark.parametrize("away", [True, False])
def test_a_copy_waiting_for_the_trash_cant_be_the_one_to_keep(disk, lib, away):
    disk.unplug()
    lib.trash(ONE)
    if not away:
        disk.plug()
    with pytest.raises(LibraryError, match="itself waiting to go"):
        lib.trash_many([vid(lib, TWO)], keep=vid(lib, ONE))
    with pytest.raises(LibraryError, match="itself waiting to go"):
        lib.decide(PARKED, "old")


def test_deciding_new_drops_the_library_copys_pending_edit_only_when_confirmed(disk, lib):
    disk.unplug()
    lib.rename(ONE, "Dave", "Day 1", "Lakes")
    with pytest.raises(WouldDrop):
        lib.decide(PARKED, "new")
    lib.decide(PARKED, "new", drop=ids(lib))
    disk.plug()
    assert lib.apply_pending() == {"applied": 1, "failed": 0}
    assert not disk.has(ONE) and disk.has("Alice - Day 1 - Lakes.mp4")


def test_a_decision_against_another_copy_isnt_applied(disk, lib):
    disk.unplug()
    lib.decide(PARKED, "both", "Alice", "Day 2", "Lakes")
    disk.plug()
    parked = lib.db.get(PARKED)
    parked.compared_with = TWO
    lib.db.upsert(parked)
    assert lib.apply_pending() == {"applied": 0, "failed": 1}
    assert "decide it again" in lib.pending_edits()[0]["error"] and disk.has(PARKED)


def test_bad_edits_are_refused_when_made(disk, lib):
    disk.unplug()
    with pytest.raises(LibraryError, match="same video"):
        lib.decide(PARKED, "both", "Alice", "Day 1", "Lakes")
    with pytest.raises(LibraryError, match="isn't waiting in review"):
        lib.decide(ONE, "old")
    with pytest.raises(LibraryError, match="doesn't know"):
        lib.trash("nope.mp4")
    parked, unknown = lib.trash_many([vid(lib, PARKED), 999])
    assert "in Review" in parked["error"] and not unknown["ok"]
    assert ids(lib) == []


def test_keep_all_and_not_parts_apply_at_once(disk, lib):
    disk.unplug()
    pair = [vid(lib, ONE), vid(lib, TWO)]
    lib.dismiss_duplicates(pair)
    lib.dismiss_parts(pair)
    assert lib.db.duplicate_dismissals() == lib.db.part_dismissals() == [frozenset(pair)]
    lib.restore_duplicates(pair)
    assert lib.db.duplicate_dismissals() == [] and ids(lib) == []


def test_a_library_with_its_database_on_the_disk_queues_nothing(tmp_path):
    root = tmp_path / "lib"
    found = LibraryStore.disk(root)
    with LibraryDB(tmp_path / "x.db", shared=True) as db:
        db.upsert(Video(path=ONE, status="sorted"))
        lib = Library(root, db, threading.RLock(), store=found)
        for call in (lambda: lib.trash(ONE), lambda: lib.rename(ONE, "B", "T", "C"),
                     lambda: lib.trash_many([1]), lambda: lib.dismiss_parts([1, 2])):
            with pytest.raises(DiskAway):
                call()
        assert lib.pending_edits() == []


@pytest.fixture
def parts(disk, lib, make_video):
    """Two real parts, and the pipeline's status to queue their merge on."""
    lib.pipeline = PipelineStatus()
    paths = [f"Lakes/Alice - Row P{n} - Lakes.mp4" for n in (1, 2)]
    for path in paths:
        file = make_video(disk.root / path, "320x180", seconds=1)
        lib.db.upsert(Video(path=path, status="sorted", size=file.stat().st_size))
    return paths


@needs("ffmpeg", "ffprobe")
def test_a_merge_waits_then_joins_the_pipelines_queue(disk, lib, parts):
    disk.unplug()
    both = [vid(lib, p) for p in reversed(parts)]
    plan = lib.merge_plan(both)
    assert plan["waits"] and not plan["blocking"] and "disk is away" in plan["notes"][0]["text"]
    assert lib.queue_merge(both, "Alice", "Row", "Lakes") is None
    [edit] = lib.pending_edits()
    assert edit["name"] == "Alice - Row - Lakes.mp4"
    assert [v["path"] for v in edit["videos"]] == parts[::-1]      # in the order to join them
    assert lib.pipeline.next_merge() is None
    disk.plug()
    assert lib.apply_pending() == {"applied": 1, "failed": 0}
    job = lib.pipeline.next_merge()
    assert job.paths == parts[::-1] and job.stem == "Alice - Row - Lakes"
    assert lib.pending_edits() == [] and all(disk.has(p) for p in parts)


@needs("ffmpeg", "ffprobe")
def test_a_merge_that_cant_be_joined_stays_with_the_reason(disk, lib, parts):
    import subprocess
    silent = disk.root / "Lakes" / "Alice - Row P3 - Lakes.mp4"
    subprocess.run(["ffmpeg", "-v", "error", "-i", str(disk.root / parts[0]), "-an", "-c", "copy",
                    str(silent)], check=True)
    path = silent.relative_to(disk.root).as_posix()
    lib.db.upsert(Video(path=path, status="sorted", size=silent.stat().st_size))
    disk.unplug()
    lib.queue_merge([vid(lib, parts[0]), vid(lib, path)], "Alice", "Row", "Lakes")
    disk.plug()
    assert lib.apply_pending() == {"applied": 0, "failed": 1}
    assert "sound" in lib.pending_edits()[0]["error"] and lib.pipeline.next_merge() is None


@needs("ffmpeg", "ffprobe")
def test_a_merge_and_other_edits_of_its_parts(disk, lib, parts):
    both = [vid(lib, p) for p in parts]
    disk.unplug()
    lib.rename(parts[0], "Dave", "Row P1", "Lakes")
    with pytest.raises(WouldDrop):
        lib.queue_merge(both, "Alice", "Row", "Lakes")
    lib.queue_merge(both, "Alice", "Row", "Lakes", drop=ids(lib))
    assert [e["kind"] for e in lib.pending_edits()] == ["merge"]
    for plugged in (False, True):
        if plugged:
            disk.plug()
        for edit in (lambda: lib.trash(parts[0], drop=ids(lib)),
                     lambda: lib.rename(parts[1], "Eve", "Row", "Lakes", drop=ids(lib)),
                     lambda: lib.trash_many([vid(lib, TWO)], keep=both[0]),
                     lambda: lib.queue_merge(both, "Alice", "Row", "Lakes", drop=ids(lib))):
            with pytest.raises(LibraryError, match="pending merge|itself waiting"):
                edit()
    assert len(ids(lib)) == 1 and disk.has(TWO)


@needs("ffmpeg", "ffprobe")
def test_a_direct_merge_drops_a_parts_pending_edit_only_when_confirmed(disk, lib, parts):
    disk.unplug()
    lib.trash(parts[0])
    disk.plug()
    both = [vid(lib, p) for p in parts]
    with pytest.raises(WouldDrop):
        lib.queue_merge(both, "Alice", "Row", "Lakes")
    assert lib.pipeline.next_merge() is None
    assert lib.queue_merge(both, "Alice", "Row", "Lakes", drop=ids(lib))["state"] == "queued"
    assert ids(lib) == []


def test_an_older_database_gets_the_list(tmp_path):
    with LibraryDB(tmp_path / "x.db") as db:
        db.conn.execute("DROP TABLE pending_edits")
        db.conn.execute("PRAGMA user_version = 13")
        db.conn.commit()
    with LibraryDB(tmp_path / "x.db") as db:
        assert db.pending_edits() == []
        assert db.conn.execute("PRAGMA user_version").fetchone()[0] == SCHEMA_VERSION


def test_the_routes(disk):
    db = LibraryDB.open(disk.store, shared=True)
    mgr = DownloadManager(disk.root, db, store=disk.store, workers=1)
    server = ClipvaultServer(mgr, port=0)
    try:
        http = TestClient(server.app, base_url=f"http://127.0.0.1:{server.port}",
                          headers=session_cookie(server))
        disk.unplug()
        name = {"path": OTHER, "people": "Dave", "title": "Summit", "collection": "Peaks"}
        before = http.get("/api/state").json()
        res = http.post("/api/library/rename", json=name)
        assert res.status_code == 200 and res.json()["queued"] is True
        after = http.get("/api/state").json()
        assert after["pending"]["count"] == 1 and after["version"] > before["version"]
        assert after["pending"]["revision"] > before["pending"]["revision"]

        [edit] = http.get("/api/library/pending").json()["edits"]
        refused = http.post("/api/library/trash", json={"path": OTHER})
        assert refused.status_code == 409 and refused.json()["pending"] == [edit]
        assert http.post("/api/library/trash",
                         json={"path": OTHER, "drop": [edit["id"]]}).json()["queued"] is True
        assert http.post("/api/library/decide",
                         json={"path": PARKED, "keep": "old"}).json()["queued"] is True
        away = http.post("/api/library/pending/apply", json={})
        assert away.status_code == 409 and "disk" in away.json()["error"]

        # Settling a conflict with the disk's copy loses this Mac's list: it's shown first.
        lost = http.post("/api/storage/keep", json={"keep": "disk"})
        assert lost.status_code == 409 and len(lost.json()["pending"]) == 2
        assert "pending" not in http.post("/api/storage/keep", json={"keep": "mac"}).json()

        trash, decide = http.get("/api/library/pending").json()["edits"]
        assert http.delete(f"/api/library/pending/{decide['id']}").json() == {"ok": True}
        assert http.delete(f"/api/library/pending/{decide['id']}").status_code == 409
        disk.plug()
        assert http.post("/api/library/pending/apply", json={}).json() == {
            "applied": 1, "failed": 0}
        assert not disk.has(OTHER) and disk.has(PARKED)
        assert http.get("/api/state").json()["pending"]["count"] == 0
    finally:
        server.stop()
        mgr.shutdown()
        db.close()


def test_nothing_is_applied_while_the_databases_copies_disagree(disk):
    db = LibraryDB.open(disk.store, shared=True)
    mgr = DownloadManager(disk.root, db, store=disk.store, workers=1)
    server = ClipvaultServer(mgr, port=0)

    class Conflicted:
        conflict = object()

    try:
        http = TestClient(server.app, base_url=f"http://127.0.0.1:{server.port}",
                          headers=session_cookie(server))
        disk.unplug()
        http.post("/api/library/trash", json={"path": OTHER})
        disk.plug()
        server.keeper = Conflicted()  # pyright: ignore[reportAttributeAccessIssue]
        res = http.post("/api/library/pending/apply", json={})
        assert res.status_code == 409 and "disagree" in res.json()["error"]
        assert disk.has(OTHER)
    finally:
        server.keeper = None
        server.stop()
        mgr.shutdown()
        db.close()


def test_keeping_one_under_a_new_name_asks_about_the_kept_copys_edit_first(disk, lib):
    disk.unplug()
    one, two = vid(lib, ONE), vid(lib, TWO)
    name = ("Alice", "Day 1", "Hills")
    with pytest.raises(DiskAway):
        lib.keep_only([two], one, name)
    assert lib.duplicates()["sets"][0]["fills"] == [None, None]
    lib.rename(ONE, "Alice", "Dawn", "Lakes")
    [waiting] = ids(lib)
    disk.plug()
    with pytest.raises(WouldDrop):
        lib.keep_only([two], one, name)
    assert disk.has(ONE) and disk.has(TWO)      # nothing went before it asked
    answer = lib.keep_only([two], one, name, [waiting])
    assert answer["renamed"] == "Alice - Day 1 - Hills [1080p].mp4"
    assert ids(lib) == [] and not disk.has(TWO)
