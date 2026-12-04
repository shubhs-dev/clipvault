"""How many downloads run at once: the count adapts to the downloads' own total speed, or is
fixed by a cap on that total. No I/O and no clock of its own: the download manager feeds it
the time and the total speed once a second and reads `count` back.

Adapting (no limit set):

- The total speed is the sum over the running downloads, averaged over the last WINDOW
  seconds. A run starts at START (or the ceiling, if lower).
- Probe up: while downloads wait for a slot and the count is below the ceiling, add one,
  after a full window at the current count. Keep it if the next window's average is at least
  GAIN above the one before; otherwise step back by one and HOLD before probing again.
- A finished download changes the mix being measured, so it re-checks the same way: the
  speed history starts over, a probe in progress is dropped (its slot given back, no hold),
  and the next probe waits for a fresh window.
- Lowering the count never stops a running download: the engine just starts nothing new
  until fewer than `count` run.

Limited (a cap on the total speed): the count is fixed at floor(limit / PER_DOWNLOAD),
within 1..ceiling, and each download gets an equal share of the cap. Clearing the cap
resumes adapting from the current count.
"""

from __future__ import annotations

import math
from collections import deque
from dataclasses import dataclass, field
from typing import Literal

MB = 1_000_000            # the page's MB/s, decimal like yt-dlp's
WINDOW = 30.0             # seconds the total speed is averaged over
START = 2                 # the count a run starts at
GAIN = 0.15               # how much a probe must raise the total to be kept
HOLD = 300.0              # seconds after a step back before the next probe
PER_DOWNLOAD = 2 * MB     # bytes/s each download gets under a limit, which sets the count


def limited_count(limit: float, ceiling: int) -> int:
    """The fixed count under a cap of *limit* bytes/s."""
    return max(1, min(ceiling, math.floor(limit / PER_DOWNLOAD)))


@dataclass
class Pacer:
    """The count for one run. `ceiling` is -j/--jobs; `limit` is in bytes/s, None = no cap."""

    ceiling: int
    limit: float | None = None
    count: int = 0
    _samples: deque[tuple[float, float]] = field(default_factory=lambda: deque[tuple[float, float]]())
    _since: float | None = None          # when the current measuring window began
    _probe: tuple[float, float] | None = None   # (started, the average before it)
    _hold_until: float = 0.0

    def __post_init__(self) -> None:
        self.ceiling = max(1, self.ceiling)
        if self.limit is not None:
            self.count = limited_count(self.limit, self.ceiling)
        else:
            self.count = min(START, self.ceiling)

    @property
    def mode(self) -> Literal["auto", "limited"]:
        return "auto" if self.limit is None else "limited"

    @property
    def share(self) -> int | None:
        """Each download's share of the cap, in bytes/s; None without one."""
        if self.limit is None:
            return None
        return max(1, int(self.limit // self.count))

    def speed(self, now: float) -> float:
        """The total speed averaged over the last WINDOW seconds."""
        self._trim(now)
        if not self._samples:
            return 0.0
        return sum(s for _, s in self._samples) / len(self._samples)

    def set_limit(self, limit: float | None, now: float) -> None:
        """Set or clear the cap. Setting fixes the count; clearing adapts again from it."""
        self.limit = limit
        self._probe = None
        self._hold_until = 0.0
        self._restart_window(now)
        if limit is not None:
            self.count = limited_count(limit, self.ceiling)

    def finished(self, now: float) -> None:
        """A download ended: drop a probe in progress and measure afresh."""
        if self._probe is not None:
            self.count -= 1
            self._probe = None
        self._restart_window(now)

    def tick(self, now: float, total: float, running: int, waiting: int) -> int:
        """One sample: the summed speed of the *running* downloads, with *waiting* more
        queued for a slot. Returns the count."""
        if self._since is None:
            self._since = now
        self._samples.append((now, total))
        if self.limit is not None:
            return self.count
        if self._probe is not None:
            started, before = self._probe
            if now - started >= WINDOW:
                self._probe = None
                if self.speed(now) >= before * (1 + GAIN) and self.speed(now) > 0:
                    self._since = now   # kept: a full window at this count before the next
                else:
                    self.count -= 1
                    self._hold_until = now + HOLD
                    self._restart_window(now)
            return self.count
        if (waiting > 0 and running >= self.count and self.count < self.ceiling
                and now >= self._hold_until and now - self._since >= WINDOW):
            self._probe = (now, self.speed(now))
            self.count += 1
            self._samples.clear()   # the next window measures the new count alone
        return self.count

    def _restart_window(self, now: float) -> None:
        self._samples.clear()
        self._since = now

    def _trim(self, now: float) -> None:
        while self._samples and now - self._samples[0][0] >= WINDOW:
            self._samples.popleft()
