"""Pausing and resuming downloads, through the download manager against the shared fake
yt-dlp (fake_ytdlp.py): a paused download keeps its partial file, stays paused across a
restart, and carries on from where it stopped."""

from __future__ import annotations

import time

import pytest
from conftest import fake_starts

from clipvault.db import LibraryDB
from clipvault.downloads import DownloadManager

SLOW = "https://x/slow?size=4000000&speed=400000"     # 10 s: still running when paused


@pytest.fixture
def root(tmp_path):
    root = tmp_path / "lib"
    root.mkdir()
    LibraryDB.open(root).close()
    return root


@pytest.fixture
def manager(root, rate_ytdlp):
    dbs: list[LibraryDB] = []
    made: list[DownloadManager] = []

    def make(**kwargs) -> DownloadManager:
        db = LibraryDB.open(root, shared=True)
        dbs.append(db)
        mgr = DownloadManager(root, db, pace_interval=0, workers=1, **kwargs)
        mgr.start()
        made.append(mgr)
        return mgr

    yield make
    for mgr in made:
        mgr.shutdown()
    for db in dbs:
        db.close()


def until(condition, timeout: float = 15) -> None:
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        if condition():
            return
        time.sleep(0.02)
    raise AssertionError("timed out waiting")


def status(mgr: DownloadManager, download_id: int) -> str:
    return mgr.items[download_id].status


def test_a_running_download_pauses_and_resumes_from_its_partial_file(manager, rate_ytdlp):
    mgr = manager()
    dl = mgr.add(SLOW, "A - B - C")
    until(lambda: mgr.live[dl.id].percent > 5)
    mgr.pause(dl.id)
    until(lambda: status(mgr, dl.id) == "paused")
    assert mgr.running == 0 and not mgr.busy
    assert mgr.snapshot()["overall"]["paused"] == 1
    mgr.resume(dl.id)
    until(lambda: len(fake_starts(rate_ytdlp)) == 2)
    assert fake_starts(rate_ytdlp)[1]["offset"] > 0   # carried on, didn't start over
    assert status(mgr, dl.id) in ("queued", "downloading")


def test_a_queued_download_pauses_without_starting(manager, rate_ytdlp):
    mgr = manager()
    first = mgr.add(SLOW, "A - B - C")
    second = mgr.add("https://x/second?size=100000", "B - B - C")
    until(lambda: status(mgr, first.id) == "downloading")
    mgr.pause(second.id)
    assert status(mgr, second.id) == "paused"
    mgr.cancel(first.id)
    until(lambda: status(mgr, first.id) == "cancelled")
    time.sleep(0.3)
    assert "https://x/second?size=100000" not in [s["url"] for s in fake_starts(rate_ytdlp)]
    assert status(mgr, second.id) == "paused"


def test_paused_stays_paused_across_a_restart(manager, rate_ytdlp):
    mgr = manager()
    dl = mgr.add("https://x/a?size=100000", "A - B - C")
    blocker = mgr.add(SLOW, "B - B - C")
    mgr.pause(blocker.id)
    until(lambda: status(mgr, dl.id) == "imported")
    mgr.shutdown()
    again = manager()
    time.sleep(0.3)
    assert status(again, blocker.id) == "paused"
    assert [s["url"] for s in fake_starts(rate_ytdlp)].count(SLOW) == 0


def test_pausing_while_quitting_leaves_it_paused(manager, rate_ytdlp):
    mgr = manager()
    dl = mgr.add(SLOW, "A - B - C")
    until(lambda: status(mgr, dl.id) == "downloading")
    with mgr.lock:   # asked to pause, and clipvault quits before its yt-dlp has ended
        mgr.pausing.add(dl.id)
    mgr.shutdown()
    again = manager()
    assert status(again, dl.id) == "paused"


def test_pause_all_and_resume_all_keep_the_order(manager, rate_ytdlp):
    mgr = manager()
    ids = [mgr.add(f"https://x/{n}?size=4000000&speed=400000", f"{n} - B - C").id
           for n in ("a", "b", "c")]
    until(lambda: status(mgr, ids[0]) == "downloading")
    assert mgr.pause_all() == 3
    until(lambda: all(status(mgr, i) == "paused" for i in ids))
    assert mgr.pause_all() == 0
    assert mgr.resume_all() == 3
    until(lambda: status(mgr, ids[0]) == "downloading")
    assert [status(mgr, i) for i in ids[1:]] == ["queued", "queued"]
    assert [d.id for d in mgr._waiting_line()] == ids[1:]


def test_a_resumed_download_keeps_its_place_in_line(manager, rate_ytdlp):
    mgr = manager()
    running = mgr.add(SLOW, "A - B - C")
    ids = [mgr.add(f"https://x/{n}?size=100000", f"{n} - B - C").id for n in ("b", "c")]
    until(lambda: status(mgr, running.id) == "downloading")
    mgr.pause(ids[0])
    mgr.resume(ids[0])
    assert [d.id for d in mgr._waiting_line()] == ids


def test_what_can_and_cant_be_paused(manager, rate_ytdlp):
    mgr = manager()
    dl = mgr.add("https://x/a?size=100000", "A - B - C")
    until(lambda: status(mgr, dl.id) == "imported")
    with pytest.raises(ValueError):
        mgr.pause(dl.id)
    with pytest.raises(ValueError):
        mgr.resume(dl.id)
    with pytest.raises(KeyError):
        mgr.pause(999)


def test_a_paused_download_can_be_cancelled_and_counts_as_in_the_queue(manager, rate_ytdlp):
    mgr = manager()
    blocker = mgr.add(SLOW, "A - B - C")
    dl = mgr.add("https://x/b?size=100000", "B - B - C")
    mgr.pause(dl.id)
    with pytest.raises(ValueError, match="already in the queue"):
        mgr.add("https://x/b?size=100000", "B - B - C")
    assert mgr.active("https://x/b?size=100000") == [{"status": "paused", "name": "B - B - C"}]
    mgr.cancel(dl.id)
    assert status(mgr, dl.id) == "cancelled"
    mgr.cancel(blocker.id)


# ── job folders belong to one download (downloads.claim_folder) ───────


def test_a_folder_holding_another_downloads_files_goes_to_the_trash(manager, root, own_trash,
                                                                    rate_ytdlp):
    # Another copy of the database had a download 1 too, and left its finished file.
    stale = root / "_incoming" / "1"
    stale.mkdir(parents=True)
    (stale / ".clipvault-job").write_text("https://x/someone-else\nabc\n")
    (stale / "Someone - Else - Entirely.mp4").write_bytes(b"not this download")
    mgr = manager()
    dl = mgr.add("https://x/mine?size=200000", "A - B - C")
    assert dl.id == 1
    until(lambda: status(mgr, dl.id) == "imported")
    assert (root / "A - B - C.mp4").is_file()
    assert not (root / "Someone - Else - Entirely.mp4").exists()     # never imported
    trashed = own_trash / "1 (another download's)"
    assert (trashed / "Someone - Else - Entirely.mp4").read_bytes() == b"not this download"
    assert fake_starts(rate_ytdlp)[0]["offset"] == 0                  # started afresh
    assert not stale.exists()                                         # cleared once imported


def test_an_unmarked_folder_is_adopted_and_resumed(manager, root, own_trash, rate_ytdlp):
    # A download in progress when clipvault was upgraded: its folder has no marker yet.
    folder = root / "_incoming" / "1"
    folder.mkdir(parents=True)
    (folder / "A - B - C.mp4.part").write_bytes(b"x" * 400000)
    mgr = manager()
    dl = mgr.add(SLOW, "A - B - C")
    until(lambda: status(mgr, dl.id) == "downloading")
    until(lambda: (folder / ".clipvault-job").is_file())
    with mgr.lock:
        owner = mgr.items[dl.id]
    from clipvault.downloads import job_owner
    assert (folder / ".clipvault-job").read_text() == job_owner(owner)
    until(lambda: len(fake_starts(rate_ytdlp)) == 1)
    assert fake_starts(rate_ytdlp)[0]["offset"] == 400000            # carried on
    assert not own_trash.exists() or not any(own_trash.iterdir())
    mgr.cancel(dl.id)
