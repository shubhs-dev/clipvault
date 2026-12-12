"""How many downloads run at once (pacing.Pacer, on a fake clock), and the speed limit through
the download manager against the shared fake yt-dlp (fake_ytdlp.py)."""

from __future__ import annotations

import time

import pytest
from conftest import fake_starts

from clipvault import config
from clipvault.db import LibraryDB
from clipvault.downloads import DownloadManager
from clipvault.pacing import GAIN, HOLD, MB, START, WINDOW, Pacer, limited_count


class Clock:
    """Drives a Pacer one-second tick at a time, with whatever total speed a test scripts."""

    def __init__(self, pacer: Pacer) -> None:
        self.pacer = pacer
        self.now = 1000.0

    def run(self, seconds: float, total: float, waiting: int = 5,
            running: int | None = None) -> int:
        end = self.now + seconds
        while self.now < end:
            self.now += 1
            self.pacer.tick(self.now, total, self.pacer.count if running is None else running,
                            waiting)
        return self.pacer.count


def test_a_run_starts_at_two_or_the_ceiling_if_lower():
    assert Pacer(4).count == START == 2
    assert Pacer(1).count == 1
    assert Pacer(0).count == 1 and Pacer(0).ceiling == 1   # the floor


def test_no_probe_before_a_full_window_at_the_current_count():
    clock = Clock(Pacer(4))
    assert clock.run(WINDOW, 10 * MB) == 2
    assert clock.run(1, 10 * MB) == 3


def test_a_probe_that_raises_the_total_enough_is_kept():
    clock = Clock(Pacer(4))
    assert clock.run(WINDOW + 1, 10 * MB) == 3          # probing
    assert clock.run(WINDOW, 10 * MB * (1 + GAIN) + 1) == 3   # kept


def test_a_probe_that_doesnt_pay_steps_back_and_holds():
    clock = Clock(Pacer(4))
    clock.run(WINDOW + 1, 10 * MB)
    assert clock.pacer.count == 3
    assert clock.run(WINDOW, 10.5 * MB) == 2         # +5%: not enough
    assert clock.run(HOLD - 1, 10 * MB) == 2         # held, though downloads wait
    assert clock.run(2, 10 * MB) == 3                # then it tries again


def test_probes_climb_to_the_ceiling_and_no_further():
    clock = Clock(Pacer(3))
    speed = 10 * MB
    for _ in range(6):
        clock.run(WINDOW, speed)
        speed *= 1.5
    assert clock.pacer.count == 3


def test_no_probe_without_downloads_waiting_or_with_free_slots():
    clock = Clock(Pacer(4))
    assert clock.run(3 * WINDOW, 10 * MB, waiting=0) == 2
    assert clock.run(3 * WINDOW, 10 * MB, waiting=3, running=1) == 2


def test_a_finished_download_drops_the_probe_and_measures_afresh():
    clock = Clock(Pacer(4))
    clock.run(WINDOW + 1, 10 * MB)
    assert clock.pacer.count == 3
    clock.run(10, 20 * MB)
    clock.pacer.finished(clock.now)
    assert clock.pacer.count == 2                    # the probe's slot given back, no hold
    assert clock.pacer.speed(clock.now) == 0
    assert clock.run(WINDOW - 1, 10 * MB) == 2       # a fresh window first
    assert clock.run(1, 10 * MB) == 3


def test_the_total_speed_is_averaged_over_the_window():
    clock = Clock(Pacer(4))
    clock.run(10, 4 * MB, waiting=0)
    clock.run(10, 8 * MB, waiting=0)
    assert clock.pacer.speed(clock.now) == pytest.approx(6 * MB)
    clock.run(WINDOW, 2 * MB, waiting=0)
    assert clock.pacer.speed(clock.now) == pytest.approx(2 * MB)


@pytest.mark.parametrize("limit_mb, ceiling, count", [
    (1, 4, 1), (2, 4, 1), (5, 4, 2), (10, 4, 4), (100, 4, 4), (0.5, 4, 1), (10, 1, 1),
])
def test_a_limit_fixes_the_count(limit_mb, ceiling, count):
    assert limited_count(limit_mb * MB, ceiling) == count
    pacer = Pacer(ceiling, limit_mb * MB)
    assert pacer.count == count and pacer.mode == "limited"
    assert pacer.share == int(limit_mb * MB // count)


def test_under_a_limit_the_count_doesnt_adapt_and_clearing_it_adapts_from_there():
    clock = Clock(Pacer(4, 5 * MB))
    assert clock.run(5 * WINDOW, 5 * MB) == 2
    clock.pacer.set_limit(10 * MB, clock.now)
    assert clock.pacer.count == 4
    clock.pacer.set_limit(None, clock.now)
    assert clock.pacer.count == 4 and clock.pacer.mode == "auto" and clock.pacer.share is None
    clock.pacer.set_limit(2 * MB, clock.now)
    clock.pacer.set_limit(None, clock.now)
    assert clock.pacer.count == 1
    assert clock.run(WINDOW, 3 * MB, running=1) == 2


# ── the limit, through the manager and the shared fake yt-dlp ──────────


@pytest.fixture
def manager(tmp_path, rate_ytdlp):
    root = tmp_path / "lib"
    root.mkdir()
    LibraryDB.open(root).close()
    db = LibraryDB.open(root, shared=True)
    made: list[DownloadManager] = []

    def make(**kwargs) -> DownloadManager:
        mgr = DownloadManager(root, db, pace_interval=0, **kwargs)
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
        time.sleep(0.05)
    raise AssertionError("timed out waiting")


def fake_starts_of(mgr: DownloadManager) -> list[dict]:
    return fake_starts(mgr.staging.parent.parent / "yt-dlp-starts.jsonl")


def status(mgr: DownloadManager, download_id: int) -> str:
    with mgr.lock:
        return mgr.items[download_id].status


def test_each_download_starts_with_an_equal_share_of_the_limit(manager, rate_ytdlp):
    mgr = manager(workers=4, limit_mbps=5)
    assert mgr.snapshot()["pace"] == {"count": 2, "ceiling": 4, "mode": "limited",
                                      "speed": 0.0, "limit_mbps": 5.0, "sites": [],
                                      "site_max": 3, "site_maxes": {}}
    ids = [mgr.add(f"https://x/{n}?size=400000&speed=9000000", n).id for n in "abc"]
    until(lambda: all(status(mgr, i) == "imported" for i in ids))
    assert {s["limit"] for s in fake_starts(rate_ytdlp)} == {2_500_000}


def test_a_limit_change_restarts_running_downloads_and_they_resume(manager, rate_ytdlp):
    mgr = manager(workers=2)
    dl = mgr.add("https://x/big?size=2000000&speed=1000000", "Big")
    assert dl.id is not None
    part = mgr.staging / str(dl.id) / "Big.mp4.part"
    until(lambda: part.exists() and part.stat().st_size >= 300_000)

    assert mgr.set_limit(0.5) == (1, 0)
    until(lambda: len(fake_starts(rate_ytdlp)) == 2)
    first, second = fake_starts(rate_ytdlp)
    assert first["limit"] is None and first["offset"] == 0
    assert second["limit"] == 500_000 and second["offset"] >= 300_000   # resumed, capped
    until(lambda: mgr.snapshot()["downloads"][0]["speed"] == "500000B/s")
    assert mgr.snapshot()["pace"]["mode"] == "limited"

    assert mgr.set_limit(0.5) == (0, 0)     # the same limit again changes nothing
    assert mgr.set_limit(None) == (1, 0)    # clearing it restarts them too, uncapped
    until(lambda: status(mgr, dl.id) == "imported")
    starts = fake_starts(rate_ytdlp)
    assert len(starts) == 3 and starts[2]["limit"] is None
    assert starts[2]["offset"] >= second["offset"]
    assert (mgr.library / "Big.mp4").stat().st_size == 2_000_000


def test_a_limit_below_the_running_count_puts_the_last_started_back_in_line(manager):
    mgr = manager(workers=4, limit_mbps=8)
    # A site each: one site runs at most 3 at once (lanes.py).
    urls = {n: f"https://{n}.example/{n}?size=4000000&speed=1000000" for n in "abcde"}
    ids = {n: mgr.add(url, n).id for n, url in urls.items()}
    until(lambda: len(fake_starts_of(mgr)) == 4)
    assert mgr.running == 4 and status(mgr, ids["e"]) == "queued"

    # Clearing a limit stops nothing: all four restart, uncapped, in their slots.
    assert mgr.set_limit(None) == (4, 0)
    until(lambda: len(fake_starts_of(mgr)) == 8)
    assert mgr.pacer.count == 4 and mgr.engine.waiting == 1
    assert all(s["limit"] is None for s in fake_starts_of(mgr)[4:])
    parts = [mgr.staging / str(ids[n]) / f"{n}.mp4.part" for n in "abcd"]
    until(lambda: all(p.exists() and p.stat().st_size >= 400_000 for p in parts))

    # 4 MB/s: two at once. The first two to start restart under 2 MB/s each; the other two
    # stop and go back to the front of the queue, ahead of e, their rows queued again.
    with mgr.lock:
        by_start = sorted((j for j in mgr.jobs.values() if j.started), key=lambda j: j.started)
    first, last = [j.id for j in by_start[:2]], [j.id for j in by_start[2:4]]
    assert mgr.set_limit(4) == (2, 2)
    until(lambda: len(fake_starts_of(mgr)) == 10)
    restarted = fake_starts_of(mgr)[8:]
    assert {s["url"] for s in restarted} == {mgr.items[i].url for i in first}
    assert all(s["limit"] == 2_000_000 for s in restarted)
    until(lambda: all(status(mgr, i) == "queued" for i in last))
    assert [status(mgr, i) for i in first] == ["downloading"] * 2
    assert mgr.running == 2 and mgr.engine.waiting == 3
    with mgr.engine._lock:
        assert [j.id for j, _f in mgr.engine._waiting] == [*last, ids["e"]]

    # When one finishes, the next to start is one of those two, resuming its partial file.
    until(lambda: len(fake_starts_of(mgr)) >= 11, timeout=20)
    nxt = fake_starts_of(mgr)[10]
    assert nxt["url"] in {mgr.items[i].url for i in last} and nxt["offset"] > 0
    assert nxt["limit"] == 2_000_000
    until(lambda: all(status(mgr, i) == "imported" for i in ids.values()), timeout=30)


def test_the_page_tick_feeds_the_pacer_the_running_speeds(manager):
    mgr = manager(workers=4)
    dl = mgr.add("https://x/a?size=3000000&speed=1000000", "A")
    assert dl.id is not None
    until(lambda: mgr.snapshot()["downloads"][0]["speed"] == "1000000B/s")
    mgr.pace_tick()
    assert mgr.snapshot()["pace"]["speed"] == pytest.approx(1_000_000)


def test_the_limit_is_kept_in_the_config(private_config):
    assert config.download_limit() is None
    config.set_download_limit(5.0)
    config.set_password("a long password")
    assert config.download_limit() == 5.0
    config.set_download_limit(None)
    assert config.download_limit() is None
    config.save({config.LIMIT_KEY: "fast"})
    with pytest.raises(config.ConfigError):
        config.download_limit()


# ── lanes: one per site (lanes.py) ──


def test_a_slow_sites_download_starts_beside_a_fast_sites_queue(manager):
    mgr = manager(workers=2)
    sizes = [200_000, 40_000_000, 40_000_000, 40_000_000]    # the first ends at once
    fast = [mgr.add(f"https://fast.example/{n}?size={size}&speed=2000000", f"F{n}").id
            for n, size in enumerate(sizes)]
    slow = mgr.add("https://slow.example/s?size=40000000&speed=100000", "S").id
    until(lambda: len(fake_starts_of(mgr)) == 3)
    # Queued last, it took the first slot to free: the fast site's other two still wait.
    assert fake_starts_of(mgr)[2]["url"].startswith("https://slow.example/")
    assert status(mgr, slow) == "downloading"
    assert [status(mgr, i) for i in fast[1:]] == ["downloading", "queued", "queued"]
    sites = {s["site"]: s for s in mgr.snapshot()["pace"]["sites"]}
    assert (sites["fast.example"]["running"], sites["fast.example"]["waiting"]) == (1, 2)
    assert (sites["slow.example"]["running"], sites["slow.example"]["waiting"]) == (1, 0)


def test_a_throttled_site_gets_slots_beyond_the_line_and_its_speed_is_remembered(manager):
    mgr = manager(workers=1)
    with mgr.lock:
        mgr.lanes.remember("slow.example", 100_000, "site")
        mgr.lanes.peak = 20 * MB
        mgr._replan()
    fast = mgr.add("https://fast.example/f?size=40000000&speed=2000000", "F").id
    slow = [mgr.add(f"https://slow.example/{n}?size=40000000&speed=100000", f"S{n}").id
            for n in range(4)]
    until(lambda: len(fake_starts_of(mgr)) == 2)
    time.sleep(0.3)
    # One line slot (-j 1) for the fast site; the site-limited one gets -j (1) more.
    assert status(mgr, fast) == "downloading"
    assert [status(mgr, i) for i in slow] == ["downloading", "queued", "queued", "queued"]
    for _ in range(3):
        mgr.pace_tick()
    mgr.set_site_max(3, {"slow.example": 2})
    assert {s["site"]: s["max"] for s in mgr.snapshot()["pace"]["sites"]} == {
        "fast.example": 3, "slow.example": 2}
    with mgr.lock:
        mgr._save_speeds()
    learnt = {site: (klass, speed) for site, speed, klass in mgr.db.site_speeds()}
    assert learnt["slow.example"][0] == "site" and learnt["*"][1] >= 20 * MB * 0.99


def test_a_move_reorders_a_download_among_its_own_sites_only(manager):
    mgr = manager(workers=1)
    blocker = mgr.add("https://z.example/0?size=40000000&speed=100000", "Z0").id
    until(lambda: status(mgr, blocker) == "downloading")
    a1, b1, a2, b2 = (mgr.add(f"https://{s}.example/{n}?size=4000000&speed=100000", f"{s}{n}").id
                      for s, n in (("a", 1), ("b", 1), ("a", 2), ("b", 2)))

    def line() -> list[int]:
        with mgr.lock:
            return [d.id for d in mgr._waiting_line()]

    assert line() == [a1, b1, a2, b2]
    mgr.move(a2, "top")       # the first of a's, ahead of a1 only
    assert line() == [a2, b1, a1, b2]
    mgr.move(b1, "bottom")    # after b2, b's last
    assert line() == [a2, b2, a1, b1]
