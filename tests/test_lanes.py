"""lanes.py: one lane per site, classed from the running downloads' speeds; which waiting
download starts next."""

from __future__ import annotations

import pytest

from clipvault import lanes
from clipvault.lanes import Lanes, Plan, pick, site_key

MB = 1_000_000


@pytest.mark.parametrize(("url", "site"), [
    ("https://www.youtube.com/watch?v=abc", "youtube.com"),
    ("https://youtu.be/abc", "youtube.com"),
    ("https://m.youtube.com/watch?v=abc", "youtube.com"),
    ("https://music.youtube.com/watch?v=abc", "youtube.com"),
    ("https://WWW.DevTube.example/watch/1", "devtube.example"),
    ("https://cdn.devtube.example:8443/v/1", "cdn.devtube.example"),
    ("not a link", ""),
])
def test_a_links_site_is_its_host_normalised(url, site):
    assert site_key(url) == site


def test_the_lane_with_fewest_running_gets_the_slot_then_the_queues_order():
    plan = Plan(line_slots=4)
    # Four from a fast site queued first, one from a slow site last: the slow one still starts
    # second, not fifth.
    assert pick(plan, ["fast", "fast", "fast", "fast", "slow"], []) == 0
    assert pick(plan, ["fast", "fast", "fast", "slow"], ["fast"]) == 3
    assert pick(plan, ["fast", "fast", "fast"], ["fast", "slow"]) == 0
    # Within a site, the line's order: the first of that site's.
    assert pick(plan, ["b", "a", "b"], ["b"]) == 1


def test_no_more_than_the_site_max_and_the_line_slots():
    plan = Plan(line_slots=4, site_max=2, maxes={"one": 1})
    assert pick(plan, ["a", "a"], ["a", "a"]) is None              # the site's max
    assert pick(plan, ["one", "b"], ["one"]) == 1                  # its own max of 1
    assert pick(Plan(line_slots=2), ["a"], ["b", "c"]) is None     # the line's slots are full


def test_site_limited_lanes_get_slots_beyond_the_line_and_may_use_free_line_slots():
    plan = Plan(line_slots=2, site_slots=2, classes={"slow": "site", "slow2": "site"})
    # The line's two slots are full of fast downloads; the throttled site still starts.
    assert pick(plan, ["fast", "slow"], ["fast", "fast"]) == 1
    assert pick(plan, ["slow2"], ["fast", "fast", "slow", "slow"]) is None   # its pool is full too
    # With line slots free, a site-limited download may take one.
    assert pick(plan, ["slow2"], ["slow", "slow"]) == 0
    # A line-limited site counts the site-limited overflow against the line.
    assert pick(plan, ["fast"], ["slow", "slow", "slow2", "slow2"]) is None


def run(lanes_: Lanes, seconds: int, rates: dict[str, list[float]]) -> None:
    for _ in range(seconds):
        lanes_.tick(rates)


def test_a_throttled_site_leaving_the_line_room_is_classed_site_limited():
    ls = Lanes()
    run(ls, 30, {"fast": [10 * MB, 10 * MB]})      # the line can do 20 MB/s
    assert ls.lanes["fast"].klass == "line"
    run(ls, 30, {"slow": [0.2 * MB, 0.2 * MB]})    # alone, far below what the line can do
    assert ls.lanes["slow"].klass == "site"
    assert ls.lanes["slow"].speed == pytest.approx(0.2 * MB)


def test_a_lane_is_unknown_until_it_has_been_watched_a_while():
    ls = Lanes()
    run(ls, lanes.CLASSIFY_AFTER - 1, {"a": [5 * MB]})
    assert ls.lanes["a"].klass == "unknown"
    run(ls, 1, {"a": [5 * MB]})
    assert ls.lanes["a"].klass == "line"


def test_a_site_limited_lane_turns_line_limited_once_the_line_fills():
    ls = Lanes()
    run(ls, 30, {"fast": [20 * MB]})
    run(ls, 40, {"s": [1 * MB]})
    assert ls.lanes["s"].klass == "site"
    # Now its downloads take the whole line: no room left beside them.
    run(ls, 60, {"s": [6 * MB, 6 * MB, 6 * MB]})
    assert ls.lanes["s"].klass == "line"


def test_a_remembered_lane_starts_classed():
    ls = Lanes()
    ls.remember("slow", 0.3 * MB, "site")
    assert ls.classes() == {"slow": "site"}
    ls.tick({"slow": [0.3 * MB]})
    assert ls.lanes["slow"].klass == "site"
