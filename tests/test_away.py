"""Running with the library's disk away: the Mac download folder (its validation, where a
download goes, holding without one, moving in once the disk is back), the read-only Library tab
(previews from the Mac's cache, 409s), the free-space meter, and -X being gone."""

from __future__ import annotations

import shutil
import time
from pathlib import Path

import pytest
from conftest import fake_starts, session_cookie
from fastapi.testclient import TestClient

from clipvault import backup, cli as clipvault, index, store
from clipvault.db import Download, LibraryDB, Video
from clipvault.downloads import HOLD_DISK_AWAY, DownloadManager
from clipvault.library import DiskAway, Library, LibraryError
from clipvault.server import ClipvaultServer
from clipvault.status import DiskMeter
from clipvault.store import ID_FILE, LibraryStore, StoreError

VIDEO = "Lakes/Alice - Day 1 - Lakes [1080p].mp4"
URL = "https://x/a?size=1000&speed=1000000"
SLOW = "https://x/b?size=1200000&speed=400000"     # about 3 s


@pytest.fixture
def home(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """The user's home is the test's tmp dir (so the config, data and library folders it
    holds are there to be refused), and `Path.home()` says so."""
    monkeypatch.setattr(Path, "home", staticmethod(lambda: tmp_path))
    return tmp_path


def mac_library(root: Path) -> LibraryStore:
    root.mkdir(parents=True, exist_ok=True)
    store.record_mode(root, "mac")
    found = LibraryStore.for_root(root)
    found.ensure_mac_folder()
    with LibraryDB(found.db_path) as db:
        db.upsert(Video(path=VIDEO, status="sorted", height=1080, size=10, mtime=1.0,
                        duration=60.0))
    return found


def unplug(root: Path) -> None:
    shutil.rmtree(root)


def plug(found: LibraryStore) -> None:
    found.root.mkdir(parents=True)
    (found.root / ID_FILE).write_text(f"{found.library_id}\n")


def until(condition, timeout: float = 15) -> None:
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        if condition():
            return
        time.sleep(0.02)
    raise AssertionError("timed out waiting")


@pytest.fixture
def manager(rate_ytdlp):
    made: list[tuple[DownloadManager, LibraryDB]] = []

    def make(found: LibraryStore, **kwargs) -> DownloadManager:
        db = LibraryDB.open(found, shared=True)
        mgr = DownloadManager(found.root, db, store=found, pace_interval=0, workers=1, **kwargs)
        mgr.start()
        made.append((mgr, db))
        return mgr

    yield make
    for mgr, db in made:
        mgr.shutdown()
        db.close()


def status_of(mgr: DownloadManager, dl) -> str:
    with mgr.lock:      # a finished download is "downloaded" just before its file is moved
        return mgr.items[dl.id].status


# ── the setting ────────────────────────────────────────────────────────


def test_a_download_folder_is_stored_per_library_and_survives_a_mode_switch(home):
    found = mac_library(home / "Volumes" / "Lib")
    folder = home / "Downloads" / "clipvault-Lib"
    assert store.download_folder(found.root) is None
    assert store.set_download_folder(found.root, folder) == folder
    assert store.download_folder(found.root) == folder
    assert not folder.exists()                       # made when first used
    store.record_mode(found.root, "disk")
    assert store.download_folder(found.root) is None  # a disk-mode library has none
    store.record_mode(found.root, "mac")
    assert store.download_folder(found.root) == folder
    assert store.set_download_folder(found.root, None) is None
    assert store.download_folder(found.root) is None


def test_a_leading_tilde_is_the_users_home(home):
    found = mac_library(home / "Volumes" / "Lib")
    assert store.set_download_folder(found.root, "~/dl") == home / "dl"


def test_only_a_mac_mode_library_has_a_download_folder(home):
    root = home / "Volumes" / "Lib"
    root.mkdir(parents=True)
    with pytest.raises(StoreError, match="keep their database on this Mac"):
        store.set_download_folder(root, home / "dl")


@pytest.mark.parametrize("where, why", [
    ("dl", "absolute"),
    ("/elsewhere/dl", "inside your home"),
    ("HOME", "inside your home"),
    ("Volumes/Lib", "library's own folder"),
    ("Volumes/Lib/more", "library's own folder"),
    ("Volumes", "library's own folder"),            # holds the library
    ("mac-data", "databases"),
    ("mac-data/x", "databases"),
    ("config/dl", "settings folder"),
    ("a-file", "is a file"),
])
def test_a_download_folder_is_refused_when(home, where, why):
    found = mac_library(home / "Volumes" / "Lib")
    (home / "a-file").write_text("x")
    path = (where if where in ("dl", "/elsewhere/dl") else str(home) if where == "HOME"
            else str(home / where))
    with pytest.raises(StoreError, match=why):
        store.set_download_folder(found.root, path)
    assert store.download_folder(found.root) is None


def test_a_folder_outside_home_is_refused_whatever_home_is(tmp_path):
    found = mac_library(tmp_path / "Volumes" / "Lib")
    with pytest.raises(StoreError, match="inside your home"):
        store.set_download_folder(found.root, tmp_path / "dl", home=tmp_path / "somebody")
    assert store.set_download_folder(found.root, tmp_path / "dl", home=tmp_path)


def test_two_libraries_cant_share_a_download_folder(home):
    one = mac_library(home / "Volumes" / "One")
    two = mac_library(home / "Volumes" / "Two")
    shared = home / "Downloads" / "both"
    store.set_download_folder(one.root, shared)
    for path in (shared, shared / "inner", home / "Downloads"):
        with pytest.raises(StoreError, match="already downloads into"):
            store.set_download_folder(two.root, path)
    assert store.set_download_folder(two.root, home / "Downloads" / "two")
    assert store.set_download_folder(one.root, shared)       # its own again


def test_a_folder_edited_into_config_by_hand_is_checked_when_read(home):
    found = mac_library(home / "Volumes" / "Lib")
    store.set_download_folder(found.root, home / "dl")
    from clipvault import config
    data = config.load()
    data["libraries"][store.library_key(found.root)]["downloads"] = "/etc/dl"
    config.save(data)
    with pytest.raises(StoreError, match="inside your home"):
        store.download_folder(found.root)


# ── where a download goes ──────────────────────────────────────────────


def test_a_download_started_with_the_disk_away_waits_in_the_mac_folder(home, manager):
    found = mac_library(home / "Volumes" / "Lib")
    folder = home / "Downloads" / "Lib"
    store.set_download_folder(found.root, folder)
    unplug(found.root)
    mgr = manager(found)
    snapshot = mgr.snapshot()
    assert snapshot["library_disk"] == "missing" and snapshot["download_folder"] == str(folder)
    assert snapshot["target"] == str(folder) and snapshot["hold"] == []

    dl = mgr.add(URL, "Alice - Day 2 - Lakes")
    until(lambda: status_of(mgr, dl) == "downloaded")
    row = mgr.items[dl.id]
    assert row.file == str(folder / "Alice - Day 2 - Lakes.mp4") and row.error == ""
    assert Path(row.file).is_file()
    assert not found.root.exists()                   # the disk's mount point never recreated
    assert not (folder / "_incoming" / str(dl.id)).exists()
    assert mgr.snapshot()["overall"]["percent"] == 100.0


def test_moving_in_once_the_disk_is_back(home, manager):
    found = mac_library(home / "Volumes" / "Lib")
    folder = home / "Downloads" / "Lib"
    store.set_download_folder(found.root, folder)
    unplug(found.root)
    mgr = manager(found)
    dl = mgr.add(URL, "Alice - Day 2 - Lakes")
    until(lambda: status_of(mgr, dl) == "downloaded")

    # Away: refused, and nothing moves by itself when the disk returns.
    with pytest.raises(ValueError, match="while its disk is away"):
        mgr.import_waiting()
    plug(found)
    mgr.disk_seen("present")
    time.sleep(0.3)
    assert status_of(mgr, dl) == "downloaded" and (folder / "Alice - Day 2 - Lakes.mp4").is_file()

    assert mgr.import_waiting() == (1, [])
    row = mgr.items[dl.id]
    assert row.status == "imported" and row.library_path == "Alice - Day 2 - Lakes.mp4"
    assert (found.root / "Alice - Day 2 - Lakes.mp4").is_file()
    assert not (folder / "Alice - Day 2 - Lakes.mp4").exists()
    assert mgr.snapshot()["target"] == str(found.root)


def test_an_encoded_download_moves_in_as_already_compressed(home, manager):
    found = mac_library(home / "Volumes" / "Lib")
    folder = home / "Downloads" / "Lib"
    store.set_download_folder(found.root, folder)
    unplug(found.root)
    mgr = manager(found)
    dl = mgr.add(URL, "Alice - Day 2 - Lakes")
    until(lambda: status_of(mgr, dl) == "downloaded")
    with mgr.lock:
        row = mgr.items[dl.id]
        row.encode, row.source_height, row.original_size, row.backend, row.fingerprint = (
            "encoded", 2160, 5000, "videotoolbox", "f1")
        mgr.db.save_download(row)

    plug(found)
    mgr.disk_seen("present")
    assert mgr.import_waiting() == (1, [])
    video = mgr.db.get("Alice - Day 2 - Lakes.mp4")
    assert video is not None and video.status == "compressed"
    assert (video.source_height, video.original_size, video.backend, video.fingerprint) == (
        2160, 5000, "videotoolbox", "f1")
    file = found.root / "Alice - Day 2 - Lakes.mp4"
    assert (video.size, video.mtime) == (file.stat().st_size, file.stat().st_mtime)
    # The pipeline tags and files it, and never encodes it again.
    assert clipvault.already_done(video, 8, "auto")


def test_an_encoded_download_that_cant_move_in_leaves_no_row(home, manager):
    found = mac_library(home / "Volumes" / "Lib")
    folder = home / "Downloads" / "Lib"
    store.set_download_folder(found.root, folder)
    unplug(found.root)
    mgr = manager(found)
    dl = mgr.add(URL, "Alice - Day 2 - Lakes")
    until(lambda: status_of(mgr, dl) == "downloaded")
    with mgr.lock:
        row = mgr.items[dl.id]
        row.encode = "encoded"
        mgr.db.save_download(row)

    plug(found)
    mgr.disk_seen("present")
    (found.root / "Alice - Day 2 - Lakes.mp4").write_bytes(b"in the way")
    moved, problems = mgr.import_waiting()
    assert moved == 0 and "already exists" in problems[0]
    assert mgr.db.get("Alice - Day 2 - Lakes.mp4") is None
    assert mgr.items[dl.id].status == "downloaded"


def test_a_subtitle_downloaded_while_away_moves_in_beside_its_video(home, manager):
    found = mac_library(home / "Volumes" / "Lib")
    folder = home / "Downloads" / "Lib"
    store.set_download_folder(found.root, folder)
    unplug(found.root)
    mgr = manager(found)
    dl = mgr.add(URL + "&sub=1", "Alice - Day 2 - Lakes")
    until(lambda: status_of(mgr, dl) == "downloaded")
    job = folder / "_incoming" / str(dl.id)
    assert (job / "Alice - Day 2 - Lakes.en.srt").is_file()      # kept with its marker
    assert (job / ".clipvault-job").is_file()
    plug(found)
    mgr.disk_seen("present")
    assert mgr.import_waiting() == (1, [])
    assert (found.root / "Alice - Day 2 - Lakes.mp4").is_file()
    assert (found.root / "Alice - Day 2 - Lakes.en.srt").is_file()
    assert not job.exists() and mgr.items[dl.id].error == ""


def test_a_clashing_subtitle_stays_and_is_reported_but_the_video_moves(home, manager):
    found = mac_library(home / "Volumes" / "Lib")
    folder = home / "Downloads" / "Lib"
    store.set_download_folder(found.root, folder)
    unplug(found.root)
    mgr = manager(found)
    dl = mgr.add(URL + "&sub=1", "Alice - Day 2 - Lakes")
    until(lambda: status_of(mgr, dl) == "downloaded")
    plug(found)
    mgr.disk_seen("present")
    (found.root / "Alice - Day 2 - Lakes.en.srt").write_text("theirs")
    moved, problems = mgr.import_waiting()
    assert moved == 1 and len(problems) == 1 and "en.srt stayed in" in problems[0]
    assert mgr.items[dl.id].status == "imported" and "en.srt" in mgr.items[dl.id].error
    assert (found.root / "Alice - Day 2 - Lakes.en.srt").read_text() == "theirs"
    job = folder / "_incoming" / str(dl.id)
    assert (job / "Alice - Day 2 - Lakes.en.srt").read_text() == "1\n"


def test_a_download_finished_before_sidecars_were_kept_moves_as_before(home, manager):
    found = mac_library(home / "Volumes" / "Lib")
    folder = home / "Downloads" / "Lib"
    folder.mkdir(parents=True)
    video = folder / "Old - Day 1 - Lakes.mp4"
    video.write_text("v")
    (folder / "Old - Day 1 - Lakes.en.srt").write_text("s")        # beside it, unrecorded
    store.set_download_folder(found.root, folder)
    mgr = manager(found)
    from clipvault.db import Download
    dl = mgr.db.save_download(Download("https://x/old", "Old - Day 1 - Lakes",
                                       status="downloaded", file=str(video)))
    with mgr.lock:
        mgr.items[dl.id] = dl
    assert mgr.import_waiting() == (1, [])
    assert (found.root / "Old - Day 1 - Lakes.mp4").is_file()
    assert (folder / "Old - Day 1 - Lakes.en.srt").is_file()       # as today: stays


def test_a_download_started_with_the_disk_present_goes_to_the_root(home, manager):
    found = mac_library(home / "Volumes" / "Lib")
    folder = home / "Downloads" / "Lib"
    store.set_download_folder(found.root, folder)
    plug_id = found.root / ID_FILE
    assert plug_id.is_file()
    mgr = manager(found)
    dl = mgr.add(URL, "Alice - Day 2 - Lakes")
    until(lambda: status_of(mgr, dl) == "imported")
    assert (found.root / "Alice - Day 2 - Lakes.mp4").is_file()
    assert not folder.exists()


def test_a_download_keeps_its_mac_folder_when_the_disk_returns_mid_download(home, manager,
                                                                           rate_ytdlp):
    found = mac_library(home / "Volumes" / "Lib")
    folder = home / "Downloads" / "Lib"
    store.set_download_folder(found.root, folder)
    unplug(found.root)
    mgr = manager(found)
    dl = mgr.add(SLOW, "Alice - Day 2 - Lakes")
    part = folder / "_incoming" / str(dl.id) / "Alice - Day 2 - Lakes.mp4.part"
    until(lambda: part.exists() and part.stat().st_size > 0)
    mgr.shutdown()                       # quit mid-download: the row resumes next time
    plug(found)

    again = manager(found)               # disk present now
    until(lambda: status_of(again, dl) == "downloaded")
    assert Path(again.items[dl.id].file).parent == folder
    assert [s["offset"] for s in fake_starts(rate_ytdlp)][-1] > 0     # resumed its .part
    assert not (found.root / "_incoming").exists()


def test_a_new_download_goes_to_the_root_while_an_old_one_waits_in_the_mac_folder(home, manager):
    found = mac_library(home / "Volumes" / "Lib")
    store.set_download_folder(found.root, home / "Downloads" / "Lib")
    unplug(found.root)
    mgr = manager(found)
    first = mgr.add(URL, "Alice - Day 2 - Lakes")
    until(lambda: status_of(mgr, first) == "downloaded")
    plug(found)
    mgr.disk_seen("present")
    second = mgr.add(URL.replace("/a?", "/c?"), "Alice - Day 3 - Lakes")
    until(lambda: status_of(mgr, second) == "imported")
    assert status_of(mgr, first) == "downloaded"
    assert (found.root / "Alice - Day 3 - Lakes.mp4").is_file()


# ── no folder: hold ────────────────────────────────────────────────────


def test_without_a_folder_downloads_wait_for_the_disk(home, manager, rate_ytdlp):
    found = mac_library(home / "Volumes" / "Lib")
    unplug(found.root)
    mgr = manager(found)
    assert mgr.snapshot()["hold"] == [HOLD_DISK_AWAY]
    dl = mgr.add(URL, "Alice - Day 2 - Lakes")
    time.sleep(0.5)
    assert status_of(mgr, dl) == "queued" and dl.id in mgr.held
    assert fake_starts(rate_ytdlp) == [] and not found.root.exists()

    plug(found)
    mgr.disk_seen("present")
    assert mgr.snapshot()["hold"] == []
    until(lambda: status_of(mgr, dl) == "imported")
    assert (found.root / "Alice - Day 2 - Lakes.mp4").is_file()


def test_setting_a_folder_lets_the_held_downloads_go(home, manager):
    found = mac_library(home / "Volumes" / "Lib")
    unplug(found.root)
    mgr = manager(found)
    dl = mgr.add(URL, "Alice - Day 2 - Lakes")
    assert dl.id in mgr.held
    folder = home / "Downloads" / "Lib"
    assert mgr.set_download_folder(folder) == folder
    assert mgr.snapshot()["hold"] == [] and mgr.snapshot()["download_folder"] == str(folder)
    until(lambda: status_of(mgr, dl) == "downloaded")
    assert Path(mgr.items[dl.id].file).parent == folder
    assert store.download_folder(found.root) == folder


def test_a_running_root_download_is_held_when_the_disk_goes(home, manager):
    found = mac_library(home / "Volumes" / "Lib")
    mgr = manager(found)
    dl = mgr.add(SLOW, "Alice - Day 2 - Lakes")
    until(lambda: status_of(mgr, dl) == "downloading")
    mgr.disk_seen("missing")
    assert mgr.snapshot()["hold"] == [HOLD_DISK_AWAY]
    mgr.settle()
    assert status_of(mgr, dl) == "queued" and dl.id in mgr.held
    assert (found.root / "_incoming" / str(dl.id)).is_dir()          # its partial stays


def test_a_conflict_holds_mac_folder_downloads_too(home, manager):
    found = mac_library(home / "Volumes" / "Lib")
    folder = home / "Downloads" / "Lib"
    store.set_download_folder(found.root, folder)
    unplug(found.root)
    mgr = manager(found)
    mgr.hold(backup.HOLD_CONFLICT)
    dl = mgr.add(URL, "Alice - Day 2 - Lakes")
    time.sleep(0.5)
    assert status_of(mgr, dl) == "queued" and not folder.exists()
    assert mgr.snapshot()["hold"] == [backup.HOLD_CONFLICT]
    mgr.release(backup.HOLD_CONFLICT)
    until(lambda: status_of(mgr, dl) == "downloaded")


def test_the_disk_returning_doesnt_lift_another_reason(home, manager):
    found = mac_library(home / "Volumes" / "Lib")
    unplug(found.root)
    mgr = manager(found)
    mgr.hold(backup.HOLD_CONFLICT)
    assert mgr.snapshot()["hold"] == sorted([HOLD_DISK_AWAY, backup.HOLD_CONFLICT])
    plug(found)
    mgr.disk_seen("present")
    assert mgr.snapshot()["hold"] == [backup.HOLD_CONFLICT]


def test_a_disk_mode_library_never_holds_for_its_disk(tmp_path, manager):
    root = tmp_path / "lib"
    root.mkdir()
    found = LibraryStore.disk(root)
    LibraryDB.open(found).close()
    mgr = manager(found)
    mgr.disk_seen("missing")
    assert mgr.snapshot()["hold"] == []
    with pytest.raises(StoreError):
        mgr.set_download_folder(tmp_path / "dl")


# ── the Library tab while the disk is away ─────────────────────────────


def away_library(home: Path):
    found = mac_library(home / "Volumes" / "Lib")
    thumb, strip = index.cache_paths(found.cache_dir, 10, 1.0)
    thumb.parent.mkdir(parents=True)
    thumb.write_bytes(b"THUMB")
    unplug(found.root)
    db = LibraryDB.open(found, shared=True)
    import threading
    return found, db, Library(found.root, db, threading.RLock(), store=found), strip


def test_the_library_lists_and_shows_previews_from_the_mac_while_away(home):
    found, db, lib, strip = away_library(home)
    with db:
        assert [v["path"] for v in lib.query()["videos"]] == [VIDEO]
        assert lib.thumbnail(VIDEO) == b"THUMB"                   # by the row's size + mtime
        with pytest.raises(LibraryError, match="no preview is saved"):
            lib.filmstrip(VIDEO)
        assert lib.video(VIDEO)["path"] == VIDEO
        assert lib.review_items() == []
    assert not found.root.exists()


def test_the_library_refuses_what_needs_its_files_while_away(home):
    found, db, lib, _ = away_library(home)
    with db:
        calls = [
            lambda: lib.file(VIDEO), lambda: lib.open(VIDEO), lambda: lib.open(VIDEO, reveal=True),
            lambda: lib.frame(VIDEO, 1.0), lambda: lib.trash(VIDEO),
            lambda: lib.rename(VIDEO, "Bob", "Day 1", "Hills"),
            lambda: lib.decide(VIDEO, "old"), lambda: lib.trash_many([1]),
            lambda: lib.dismiss_duplicates([1, 2]), lambda: lib.restore_duplicates([1]),
            lambda: lib.dismiss_parts([1, 2]),
        ]
        for call in calls:
            with pytest.raises(DiskAway, match="read-only while its disk is away"):
                call()
        assert db.get(VIDEO) is not None
    assert not found.root.exists()


def test_a_foreign_disk_gets_no_previews_or_probes(home):
    found, db, lib, _ = away_library(home)
    found.root.mkdir(parents=True)
    (found.root / ID_FILE).write_text("6f1c1f9e-3f6e-4c39-9d36-1a7f0f2d6a10\n")
    (found.root / "Lakes").mkdir()
    (found.root / VIDEO).write_bytes(b"theirs")
    with db:
        assert lib.thumbnail(VIDEO) == b"THUMB"
        assert lib.video(VIDEO)["path"] == VIDEO
        with pytest.raises(DiskAway):
            lib.file(VIDEO)
    assert (found.root / VIDEO).read_bytes() == b"theirs"


def test_the_routes_answer_409_while_the_disk_is_away(home, manager):
    found = mac_library(home / "Volumes" / "Lib")
    thumb, _ = index.cache_paths(found.cache_dir, 10, 1.0)
    thumb.parent.mkdir(parents=True)
    thumb.write_bytes(b"THUMB")
    unplug(found.root)
    mgr = manager(found)
    server = ClipvaultServer(mgr, port=0)
    try:
        http = TestClient(server.app, base_url=f"http://127.0.0.1:{server.port}",
                          headers=session_cookie(server), follow_redirects=False)
        path = {"path": VIDEO}
        assert http.get("/api/thumb", params=path).content == b"THUMB"
        assert http.get("/api/library", params={"view": "all"}).status_code == 200
        assert http.get("/api/library/video", params=path).status_code == 200
        for method, url in (("get", "/api/library/download"), ("get", "/api/frame")):
            res = getattr(http, method)(url, params=path)
            assert res.status_code == 409 and "read-only" in res.json()["error"], url
        for url, body in (("/api/library/open", path), ("/api/library/reveal", path),
                          ("/api/library/trash", path),
                          ("/api/library/rename", {**path, "people": "B", "title": "T",
                                                   "collection": "C"}),
                          ("/api/library/decide", {**path, "keep": "old"}),
                          ("/api/downloads/import", {})):
            res = http.post(url, json=body)
            assert res.status_code == 409, (url, res.status_code, res.text)
            assert "disk" in res.json()["error"], url
        state = http.get("/api/state").json()
        assert state["library_disk"] == "missing" and "mode" not in state
    finally:
        server.stop()


# ── the free-space meter ───────────────────────────────────────────────


def test_the_meter_measures_the_mac_download_folder_too(home, manager):
    found = mac_library(home / "Volumes" / "Lib")
    mgr = manager(found)
    server = ClipvaultServer(mgr, port=0)
    try:
        assert [label for label, _ in server.disk.folders] == ["Lib"]
        folder = home / "Downloads" / "Lib"
        folder.mkdir(parents=True)
        mgr.set_download_folder(folder)
        assert [(label, path) for label, path in server.disk.folders] == [
            ("Lib", found.root), ("Downloads on this Mac", folder)]
        unplug(found.root)       # the library's disk can't be read: the Mac folder still shows
        server.disk.refresh()
        assert [d["label"] for d in server.disk.snapshot()] == ["Downloads on this Mac"]
    finally:
        server.stop()


def test_the_meter_asks_for_its_folders_each_sample(tmp_path):
    folders: list[tuple[str, Path]] = []
    meter = DiskMeter(lambda: folders)
    assert meter.snapshot() == []
    folders.append(("here", tmp_path))
    meter.refresh()
    assert [d["label"] for d in meter.snapshot()] == ["here"]


# ── -X is gone ─────────────────────────────────────────────────────────


@pytest.mark.parametrize("flag", ["-X", "--download-only"])
def test_download_only_mode_is_gone(flag, capsys):
    with pytest.raises(SystemExit) as exc:
        clipvault.build_parser().parse_args(["/lib", flag, "/dl"])
    assert exc.value.code == 2
    assert "unrecognized arguments" in capsys.readouterr().err
    assert "-X" not in (clipvault.__doc__ or "")


def test_the_download_folder_route(home, manager):
    found = mac_library(home / "Volumes" / "Lib")
    mgr = manager(found)
    server = ClipvaultServer(mgr, port=0)
    try:
        http = TestClient(server.app, base_url=f"http://127.0.0.1:{server.port}",
                          headers=session_cookie(server))
        folder = home / "Downloads" / "clipvault"
        answer = http.post("/api/settings/download-folder", json={"path": "~/Downloads/clipvault"})
        assert answer.status_code == 200 and answer.json() == {"download_folder": str(folder)}
        assert http.get("/api/state").json()["download_folder"] == str(folder)
        refused = http.post("/api/settings/download-folder", json={"path": str(found.root)})
        assert refused.status_code == 400 and "library" in refused.json()["error"]
        assert mgr.folder == folder                     # unchanged by the refusal
        cleared = http.post("/api/settings/download-folder", json={"path": None})
        assert cleared.json() == {"download_folder": None} and mgr.folder is None
    finally:
        server.socket.close()


def test_a_disk_mode_library_has_no_download_folder(home, manager):
    root = home / "Volumes" / "Lib"
    root.mkdir(parents=True)
    mgr = manager(LibraryStore.disk(root))
    server = ClipvaultServer(mgr, port=0)
    try:
        http = TestClient(server.app, base_url=f"http://127.0.0.1:{server.port}",
                          headers=session_cookie(server))
        answer = http.post("/api/settings/download-folder", json={"path": "~/Downloads"})
        assert answer.status_code == 400 and "on this Mac" in answer.json()["error"]
    finally:
        server.socket.close()


def test_a_past_download_isnt_gone_while_the_disk_is_away(home, manager):
    found = mac_library(home / "disk" / "lib")
    with LibraryDB(found.db_path) as db:
        db.save_download(Download(URL, "Alice - Day 1 - Lakes", status="imported",
                                  library_path=VIDEO))
    unplug(found.root)
    [seen] = manager(found).seen(URL)
    assert seen["present"] and seen["where"] == VIDEO
