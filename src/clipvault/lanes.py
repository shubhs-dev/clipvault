"""Download lanes: one per site, so a slow site's downloads don't wait behind a fast one's, and
a throttled site doesn't hold every slot while the line idles. No I/O and no clock of its own:
the download manager feeds it each running download's speed once a second, and the engine asks
`pick` which waiting download starts next.

- A download's site is its URL's host, normalised as `downloads.url_key` does
  (youtube.com, youtu.be and m.youtube.com are one site; `www.` is dropped).
- Each lane keeps its per-download speed (an average of its running downloads' speed,
  smoothed) and a class: `line` (its downloads share the line: running more of them slows each
  one, so they count against the Pacer's pool), `site` (throttled by the site: the line has room
  to spare while its downloads run, so they get slots beyond the pool), or `unknown` until
  CLASSIFY_AFTER seconds of samples (treated as `line`).
- The line's capacity is the best total speed seen lately (a peak that decays). A sample says
  "site-limited" when the line's spare room is at least one of the lane's downloads' speed;
  the class follows a smoothed score of those, with hysteresis.
- Slots: `line_slots` (the Pacer's count) for line and unknown lanes; `site_slots` more for
  site-limited lanes, which may also use free line slots; at most `site_max` running per site
  (overridable per site). When a slot frees, the lane with the fewest running gets it (ties:
  the queue's order, so a download put back in line resumes first); inside a lane, the
  waiting line's order. Fewest-running is what makes it round-robin.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from typing import Literal
from urllib.parse import urlsplit

Class = Literal["unknown", "line", "site"]

SITE_MAX = 3              # the most downloads at once from one site, unless a setting says
SITE_MAX_CEILING = 10     # the highest a setting may go
ALPHA = 0.1               # how much one second's sample moves a lane's per-download speed
SCORE_ALPHA = 0.05        # … and its site-limited score
CLASSIFY_AFTER = 20       # seconds of samples before a lane is classed
SITE_ABOVE = 0.7          # the score above which a lane is site-limited
LINE_BELOW = 0.3          # … and below which it's line-limited
PEAK_DECAY = 0.998        # per second: the line's best total fades over minutes, so a slower
                          # line (another network) is learnt again

_YOUTUBE = {"youtube.com", "youtu.be", "music.youtube.com", "youtube-nocookie.com"}


def site_key(url: str) -> str:
    """The lane a link's download runs in: its host in lower case, without `www.` or `m.`;
    YouTube's hosts are one. '' for a link without a host."""
    host = (urlsplit(url.strip()).hostname or "").lower()
    host = host.removeprefix("www.").removeprefix("m.")
    return "youtube.com" if host in _YOUTUBE else host


@dataclass
class Lane:
    site: str
    speed: float = 0.0        # bytes/s per running download, smoothed
    score: float = 0.5        # 0 line-limited … 1 site-limited, smoothed
    seconds: int = 0          # samples seen this run (or CLASSIFY_AFTER when remembered)
    klass: Class = "unknown"


@dataclass(frozen=True)
class Plan:
    """What `pick` decides by: a snapshot the manager hands the engine after each tick."""

    line_slots: int
    site_slots: int = 0
    classes: Mapping[str, Class] = field(default_factory=lambda: dict[str, Class]())
    site_max: int = SITE_MAX
    maxes: Mapping[str, int] = field(default_factory=lambda: dict[str, int]())

    def max_for(self, site: str) -> int:
        return max(1, self.maxes.get(site, self.site_max))


def pick(plan: Plan, waiting: Sequence[str], running: Sequence[str]) -> int | None:
    """Which waiting download starts next: its index in *waiting* (each one's site, in the
    line's order), or None when nothing may start. *running* holds the site of each download
    holding a slot."""
    per_site: dict[str, int] = {}
    for site in running:
        per_site[site] = per_site.get(site, 0) + 1
    site_running = sum(n for s, n in per_site.items() if plan.classes.get(s) == "site")
    line_used = (sum(n for s, n in per_site.items() if plan.classes.get(s) != "site")
                 + max(0, site_running - plan.site_slots))
    line_room = line_used < plan.line_slots
    site_room = site_running < plan.site_slots or line_room

    best: tuple[int, int] | None = None
    seen: set[str] = set()
    for i, site in enumerate(waiting):
        if site in seen:
            continue
        seen.add(site)
        if per_site.get(site, 0) >= plan.max_for(site):
            continue
        if not (site_room if plan.classes.get(site) == "site" else line_room):
            continue
        rank = (per_site.get(site, 0), i)
        if best is None or rank < best:
            best = rank
    return None if best is None else best[1]


@dataclass
class Lanes:
    """Every site's lane, learnt from the running downloads' speeds."""

    lanes: dict[str, Lane] = field(default_factory=lambda: dict[str, Lane]())
    peak: float = 0.0         # the line's best total speed lately, bytes/s

    def lane(self, site: str) -> Lane:
        if site not in self.lanes:
            self.lanes[site] = Lane(site)
        return self.lanes[site]

    def remember(self, site: str, speed: float, klass: Class) -> None:
        """A lane learnt in an earlier run: it starts classed, instead of from nothing."""
        lane = self.lane(site)
        lane.speed = max(0.0, speed)
        if klass != "unknown":
            lane.klass, lane.seconds = klass, CLASSIFY_AFTER
            lane.score = 1.0 if klass == "site" else 0.0

    def classes(self) -> dict[str, Class]:
        return {site: lane.klass for site, lane in self.lanes.items()}

    def tick(self, rates: Mapping[str, Sequence[float]]) -> list[str]:
        """One second's sample: each site's running downloads' speeds (bytes/s). Returns the
        sites whose class changed."""
        total = sum(sum(r) for r in rates.values())
        self.peak = max(total, self.peak * PEAK_DECAY)
        room = self.peak - total
        changed: list[str] = []
        for site, speeds in rates.items():
            if not speeds:
                continue
            lane = self.lane(site)
            per = sum(speeds) / len(speeds)
            lane.speed = per if lane.seconds == 0 else lane.speed + ALPHA * (per - lane.speed)
            lane.seconds += 1
            hint = 1.0 if per > 0 and room >= per else 0.0
            lane.score += SCORE_ALPHA * (hint - lane.score)
            before = lane.klass
            if lane.seconds >= CLASSIFY_AFTER:
                if lane.score > SITE_ABOVE:
                    lane.klass = "site"
                elif lane.score < LINE_BELOW or lane.klass == "unknown":
                    lane.klass = "line"
            if lane.klass != before:
                changed.append(site)
        return changed
