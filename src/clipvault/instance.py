"""One clipvault (or old vidlib) at a time per library.

Two processes on one library would run two pipelines over the same root files (encoding,
moving and trashing them under each other) and two download queues over one table. The web
page's port used to be the only guard, and only by accident; now that a busy port just moves
the page to the next one, the library itself carries the lock.

The lock is an OS file lock on ``.clipvault.lock`` (and ``.vidlib.lock``, which an old vidlib
holds, so the two refuse each other) in the library root — ``flock`` on POSIX,
``msvcrt.locking`` on Windows — so it's released whenever the process ends, crash included,
and a stale lock file never blocks anything. Byte 0 is the locked byte; what follows it is
a note for whoever finds the library busy (the holder's pid, and its page once it's up).
"""

from __future__ import annotations

import errno
import os
import sys
from pathlib import Path
from types import TracebackType

LOCK_NAME = ".clipvault.lock"
# The lock file of the old vidlib. clipvault takes it too, so it can't run beside a vidlib
# that is still on the library (that one knows only its own file).
OLD_LOCK_NAMES = (".vidlib.lock",)
# What a lock held elsewhere raises: flock's EWOULDBLOCK (EAGAIN), msvcrt's EACCES/EDEADLOCK.
# Anything else (a filesystem without locks) is a failure to lock, not a busy library.
_HELD = {errno.EAGAIN, errno.EWOULDBLOCK, errno.EACCES, errno.EDEADLK}


class LibraryBusy(Exception):
    """Another process holds the library's lock. The message is its note, if it left one."""


class LibraryLock:
    """Holds `.clipvault.lock` and every old name's lock file, or none of them."""

    def __init__(self, root: Path) -> None:
        self.path = root / LOCK_NAME
        self._paths = [self.path, *(root / name for name in OLD_LOCK_NAMES)]
        self._fds: list[int] = []

    def acquire(self) -> LibraryLock:
        try:
            for path in self._paths:
                self._fds.append(self._lock_file(path))
        except BaseException:
            self.release()
            raise
        self.note(f"pid {os.getpid()}")
        return self

    @staticmethod
    def _lock_file(path: Path) -> int:
        # O_CREAT makes only the file itself: if the disk was unplugged the root is gone and
        # this fails, rather than creating a folder where the disk is mounted.
        fd = os.open(path, os.O_RDWR | os.O_CREAT, 0o644)
        try:
            _lock(fd)
        except OSError as exc:
            os.close(fd)
            if exc.errno in _HELD:
                raise LibraryBusy(read_note(path)) from None
            raise
        return fd

    def note(self, text: str) -> None:
        """Replace the note after the locked byte, in every lock file."""
        data = b"\n" + text.encode() + b"\n"
        for fd in self._fds:
            os.lseek(fd, 0, os.SEEK_SET)
            os.write(fd, data)
            os.ftruncate(fd, len(data))

    def release(self) -> None:
        fds, self._fds = self._fds, []
        for fd in fds:
            try:
                _unlock(fd)
            finally:
                os.close(fd)

    def __enter__(self) -> LibraryLock:
        return self.acquire()

    def __exit__(self, exc_type: type[BaseException] | None, exc: BaseException | None,
                 tb: TracebackType | None) -> None:
        self.release()


def read_note(path: Path) -> str:
    """The holder's note — read past byte 0, which Windows won't let anyone else read."""
    try:
        with open(path, "rb") as f:
            f.seek(1)
            return f.read(500).decode(errors="replace").strip()
    except OSError:
        return ""


if sys.platform == "win32":
    import msvcrt

    def _lock(fd: int) -> None:
        os.lseek(fd, 0, os.SEEK_SET)
        msvcrt.locking(fd, msvcrt.LK_NBLCK, 1)

    def _unlock(fd: int) -> None:
        os.lseek(fd, 0, os.SEEK_SET)
        msvcrt.locking(fd, msvcrt.LK_UNLCK, 1)
else:
    import fcntl

    def _lock(fd: int) -> None:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)

    def _unlock(fd: int) -> None:
        fcntl.flock(fd, fcntl.LOCK_UN)
