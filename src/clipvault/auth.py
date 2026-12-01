"""The web page's login: one password (its scrypt hash in `config.json`), sessions as random
tokens in a cookie, and a growing wait after wrong passwords.

Only each token's SHA-256 is stored, in `sessions.json` in the config folder, so a copy of
that file can't be used to log in. A session lasts SESSION_TTL from its last use (renewed at
most every RENEW_EVERY, so a busy page doesn't rewrite the file on every request). The file is
re-read whenever it changes on disk: setting a new password empties it, and that logs every
device out of a clipvault that's already running too.

⚠️ Nothing here looks at who is asking. Behind `tailscale serve` every request arrives from
127.0.0.1, and X-Forwarded-For is whatever the client wrote, so the wrong-password wait is
global, not per client: someone guessing can make the owner wait too, but can't dodge it.
"""

from __future__ import annotations

import hashlib
import json
import math
import secrets
import threading
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any

from clipvault import config

COOKIE = "clipvault_session"
SESSIONS_FILE = "sessions.json"
SESSION_TTL = 30 * 24 * 3600
RENEW_EVERY = 3600
# Wrong passwords allowed before each further one makes the next attempt wait: 1 s, 2 s,
# 4 s, … up to MAX_WAIT.
FREE_TRIES = 5
MAX_WAIT = 300


class LoginRefused(Exception):
    """A login that didn't happen: `status` is the HTTP answer, `retry_after` the seconds
    to wait when it's 429."""

    def __init__(self, status: int, message: str, retry_after: int = 0) -> None:
        super().__init__(message)
        self.status = status
        self.retry_after = retry_after


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


class Sessions:
    """Session tokens' hashes and when each expires, mirrored from `sessions.json`."""

    def __init__(self, path: Path, clock: Callable[[], float] = time.time) -> None:
        self.path = path
        self.clock = clock
        self._lock = threading.Lock()
        self._seen: tuple[int, int] | None = None
        self._expires: dict[str, float] = {}

    def _refresh(self) -> None:
        """Re-read the file if it changed (another clipvault, or a new password)."""
        try:
            st = self.path.stat()
        except FileNotFoundError:
            self._seen, self._expires = None, {}
            return
        stamp = (st.st_mtime_ns, st.st_size)
        if stamp == self._seen:
            return
        try:
            data: Any = json.loads(self.path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            data = {}
        self._expires = ({str(k): float(v) for k, v in data.items()  # pyright: ignore[reportUnknownVariableType, reportUnknownArgumentType]
                          if isinstance(v, int | float)}
                         if isinstance(data, dict) else {})
        self._seen = stamp

    def _write(self) -> None:
        now = self.clock()
        self._expires = {k: v for k, v in self._expires.items() if v > now}
        config.write_private(self.path, json.dumps(self._expires, indent=1) + "\n")
        st = self.path.stat()
        self._seen = (st.st_mtime_ns, st.st_size)

    def create(self) -> str:
        token = secrets.token_urlsafe(32)
        with self._lock:
            self._refresh()
            self._expires[token_hash(token)] = self.clock() + SESSION_TTL
            self._write()
        return token

    def check(self, token: str | None) -> tuple[bool, bool]:
        """(valid, renewed): whether *token* is a live session, and whether this use pushed
        its expiry out (so the cookie should be sent again with a fresh Max-Age)."""
        if not token:
            return False, False
        key = token_hash(token)
        with self._lock:
            self._refresh()
            expires = self._expires.get(key, 0.0)
            now = self.clock()
            if expires <= now:
                return False, False
            if expires - now > SESSION_TTL - RENEW_EVERY:
                return True, False
            self._expires[key] = now + SESSION_TTL
            self._write()
            return True, True

    def drop(self, token: str | None) -> None:
        if not token:
            return
        with self._lock:
            self._refresh()
            if self._expires.pop(token_hash(token), None) is not None:
                self._write()

    def clear(self) -> None:
        with self._lock:
            self._expires = {}
            self._write()


class Auth:
    """The password check, its wait after failures, and the sessions it hands out."""

    def __init__(self, folder: Path | None = None, clock: Callable[[], float] = time.monotonic,
                 wall_clock: Callable[[], float] = time.time) -> None:
        self.folder = folder or config.config_dir()
        self.clock = clock
        self.sessions = Sessions(self.folder / SESSIONS_FILE, wall_clock)
        self._lock = threading.Lock()
        self._failures = 0
        self._locked_until = 0.0

    def password_set(self) -> bool:
        return config.password_hash(self.folder) is not None

    def login(self, password: str) -> str:
        """A new session's token, or LoginRefused. One check at a time: each costs scrypt's
        memory, and the failure count stays exact."""
        with self._lock:
            wait = self._locked_until - self.clock()
            if wait > 0:
                seconds = math.ceil(wait)
                raise LoginRefused(429, f"too many wrong passwords — try again in {seconds} s",
                                   retry_after=seconds)
            stored = config.password_hash(self.folder)
            if stored is None:
                raise LoginRefused(503, "no password is set — run clipvault -k on the Mac")
            if not config.verify_password(password, stored):
                self._failures += 1
                if self._failures >= FREE_TRIES:
                    delay = min(2 ** (self._failures - FREE_TRIES), MAX_WAIT)
                    self._locked_until = self.clock() + delay
                raise LoginRefused(401, "wrong password")
            self._failures = 0
            self._locked_until = 0.0
        return self.sessions.create()

    def set_password(self, password: str) -> Path:
        """Store a new password and end every session: each device logs in again."""
        path = config.set_password(password, self.folder)
        self.sessions.clear()
        return path
