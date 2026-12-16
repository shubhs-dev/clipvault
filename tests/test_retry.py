"""Retrying failed downloads: all at once by hand (retry_failed), and automatically
(auto_retry), through the download manager against the shared fake yt-dlp (fake_ytdlp.py)."""

from __future__ import annotations

import time

import pytest
from conftest import fake_starts

from clipvault import config
from clipvault.db import LibraryDB
from clipvault.downloads import MAX_RETRIES, DownloadManager

FAIL_ONCE = "https://x/a?size=100000&fail=1"
ALWAYS_FAILS = "https://x/bad?size=100000&fail=99"


@pytest.fixture
def root(tmp_path):
    root = tmp_path / "lib"
    root.mkdir()
    LibraryDB.open(root).close()
    return root


@pytest.fixture
def manager(root, rate_ytdlp):
    db = LibraryDB.open(root, shared=True)
    made: list[DownloadManager] = []

    def make(**kwargs) -> DownloadManager:
        kwargs.setdefault("retry_delay", 0.01)
        mgr = DownloadManager(root, db, pace_interval=0, workers=1, **kwargs)
        mgr.start()
        made.append(mgr)
        return mgr

    yield make
    for mgr in made:
        mgr.shutdown()
    db.close()


def until(condition, timeout: float = 15) -> None:
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        if condition():
            return
        time.sleep(0.02)
    raise AssertionError("timed out waiting")


def row(mgr: DownloadManager, download_id: int) -> dict:
    return next(r for r in mgr.snapshot()["downloads"] if r["id"] == download_id)


def status(mgr: DownloadManager, download_id: int) -> str:
    """As the page sees it, under the manager's lock: a failure that's about to be retried is
    `failed` for a moment inside it, which `mgr.items` would show."""
    return row(mgr, download_id)["status"]


def urls(log) -> list[str]:
    return [s["url"] for s in fake_starts(log)]


def test_with_it_off_a_failure_stays_failed(manager, rate_ytdlp):
    mgr = manager()
    dl = mgr.add(FAIL_ONCE, "A - B - C")
    until(lambda: status(mgr, dl.id) == "failed")
    time.sleep(0.2)
    assert status(mgr, dl.id) == "failed" and mgr.items[dl.id].retries == 0
    assert urls(rate_ytdlp) == [FAIL_ONCE]
    assert mgr.snapshot()["auto_retry"] == {"on": False, "max_retries": MAX_RETRIES,
                                            "delay": 0.01}


def test_a_failure_rejoins_the_back_of_the_queue(manager, rate_ytdlp):
    mgr = manager(auto_retry=True, retry_delay=0.3)
    first = mgr.add(FAIL_ONCE, "A - B - C")
    mgr.add("https://x/b?size=800000", "B - B - C")
    mgr.add("https://x/c?size=800000", "C - B - C")
    until(lambda: row(mgr, first.id)["retry_waiting"])
    r = row(mgr, first.id)
    assert r["status"] == "queued" and r["retries"] == 1 and "simulated" in r["error"]
    until(lambda: status(mgr, first.id) == "imported")
    assert urls(rate_ytdlp) == [FAIL_ONCE, "https://x/b?size=800000",
                                "https://x/c?size=800000", FAIL_ONCE]
    assert mgr.items[first.id].retries == 1
    with LibraryDB.open(mgr.library) as db:
        assert db.downloads()[0].retries == 1


def test_it_gives_up_after_five_retries(manager, rate_ytdlp):
    mgr = manager(auto_retry=True)
    dl = mgr.add(ALWAYS_FAILS, "A - B - C")
    until(lambda: status(mgr, dl.id) == "failed")
    assert mgr.items[dl.id].retries == MAX_RETRIES == 5
    assert urls(rate_ytdlp) == [ALWAYS_FAILS] * 6   # the first try and five retries
    assert mgr.snapshot()["overall"]["failed"] == 1


def test_a_retry_by_hand_starts_the_count_again(manager, rate_ytdlp):
    mgr = manager(auto_retry=True)
    dl = mgr.add(ALWAYS_FAILS, "A - B - C")
    until(lambda: status(mgr, dl.id) == "failed")
    mgr.retry(dl.id)
    assert mgr.items[dl.id].retries == 0
    until(lambda: status(mgr, dl.id) == "failed")
    assert mgr.items[dl.id].retries == MAX_RETRIES
    assert len(urls(rate_ytdlp)) == 12


def test_retry_failed_requeues_every_failure_and_resets_the_count(manager, rate_ytdlp):
    mgr = manager(auto_retry=True)
    a = mgr.add(ALWAYS_FAILS, "A - B - C")
    until(lambda: status(mgr, a.id) == "failed")
    mgr.set_auto_retry(False)
    b = mgr.add("https://x/b?size=100000&fail=1", "B - B - C")
    until(lambda: status(mgr, b.id) == "failed")
    good = mgr.add("https://x/ok?size=100000", "D - B - C")
    until(lambda: status(mgr, good.id) == "imported")

    assert mgr.retry_failed() == 2
    assert [mgr.items[i].retries for i in (a.id, b.id)] == [0, 0]
    until(lambda: status(mgr, b.id) == "imported" and status(mgr, a.id) == "failed")
    assert urls(rate_ytdlp).count(ALWAYS_FAILS) == 7
    assert status(mgr, good.id) == "imported"     # untouched
    assert mgr.retry_failed() == 1


def test_turning_it_off_drops_a_waiting_retry_into_failed(manager, rate_ytdlp):
    mgr = manager(auto_retry=True, retry_delay=30)
    dl = mgr.add(ALWAYS_FAILS, "A - B - C")
    until(lambda: row(mgr, dl.id)["retry_waiting"])
    assert mgr.set_auto_retry(False) == 1
    r = row(mgr, dl.id)
    assert r["status"] == "failed" and not r["retry_waiting"] and "simulated" in r["error"]
    assert mgr.retry_timers == {}


def test_a_cancel_never_retries(manager, rate_ytdlp):
    mgr = manager(auto_retry=True, retry_delay=30)
    slow = mgr.add("https://x/slow?size=10000000&speed=100000", "A - B - C")
    until(lambda: status(mgr, slow.id) == "downloading")
    mgr.cancel(slow.id)
    until(lambda: status(mgr, slow.id) == "cancelled")
    assert mgr.retry_timers == {}

    waiting = mgr.add(ALWAYS_FAILS, "B - B - C")
    until(lambda: row(mgr, waiting.id)["retry_waiting"])
    with pytest.raises(ValueError, match="cancel it first"):
        mgr.remove(waiting.id)
    mgr.cancel(waiting.id)                       # cancelled while it waits for its retry
    assert status(mgr, waiting.id) == "cancelled" and mgr.retry_timers == {}


def test_a_waiting_retry_survives_a_restart(manager, root, rate_ytdlp):
    mgr = manager(auto_retry=True, retry_delay=30)
    dl = mgr.add("https://x/a?size=100000&fail=2", "A - B - C")
    until(lambda: row(mgr, dl.id)["retry_waiting"])
    mgr.shutdown()
    again = manager(auto_retry=True, retry_delay=0.01)
    assert again.items[dl.id].retries == 1           # kept: it isn't counted from 0 again
    until(lambda: again.items[dl.id].status == "imported")
    assert again.items[dl.id].retries == 2


def test_the_switch_is_kept_in_config():
    assert config.auto_retry() is False
    config.set_auto_retry(True)
    assert config.auto_retry() is True
    config.set_download_limit(3.0)                    # other settings leave it alone
    assert config.auto_retry() is True and config.download_limit() == 3.0
    config.set_auto_retry(False)
    assert config.auto_retry() is False and config.download_limit() == 3.0
