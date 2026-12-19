"""One clipvault at a time per library.

Two processes on one library would run two pipelines over the same root files (encoding,
moving and trashing them under each other) and two download queues over one table. The web
page's port used to be the only guard, and only by accident; now that a busy port just moves
the page to the next one, the library itself carries the lock.

The lock is an OS file lock (``flock``) on the library's lock file (``.clipvault.lock`` in the
library root, or ``clipvault.lock`` in its Mac folder: store.py), so it's released whenever the process ends, crash included, and a stale lock file never blocks
anything. What the file holds is a note for whoever finds the library busy (the holder's pid,
and its page once it's up).
"""

from __future__ import annotations

import errno
import fcntl
import os
from pathlib import Path
from types import TracebackType

from clipvault.store import LOCK_NAME, LibraryStore

__all__ = ["LOCK_NAME", "LibraryBusy", "LibraryLock", "read_note"]
# What a lock held elsewhere raises: flock's EWOULDBLOCK (EAGAIN).
# Anything else (a filesystem without locks) is a failure to lock, not a busy library.
_HELD = {errno.EAGAIN, errno.EWOULDBLOCK, errno.EACCES, errno.EDEADLK}


class LibraryBusy(Exception):
    """Another process holds the library's lock. The message is its note, if it left one."""


class LibraryLock:
    """Holds the library's lock file. Given a root, its store is looked up in config.json."""

    def __init__(self, root: Path | LibraryStore) -> None:
        self.store = root if isinstance(root, LibraryStore) else LibraryStore.for_root(root)
        self.path = self.store.lock_path
        self._fd: int | None = None
        self._note = ""

    def acquire(self) -> LibraryLock:
        # In disk mode O_CREAT makes only the file itself: if the disk was unplugged the root
        # is gone and this fails, rather than creating a folder where the disk is mounted.
        # A Mac folder is on the Mac, so it's made as needed.
        self.store.ensure_mac_folder()
        fd = os.open(self.path, os.O_RDWR | os.O_CREAT, 0o644)
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError as exc:
            os.close(fd)
            if exc.errno in _HELD:
                raise LibraryBusy(read_note(self.path)) from None
            raise
        self._fd = fd
        self.note(self._note or f"pid {os.getpid()}")
        return self

    def take_over(self, held: LibraryLock) -> None:
        """Become *held* (another store's lock, already acquired) and let go of this one: a
        library switching where its database lives (backup.Keeper) takes the new lock first
        and gives up the old one only once the switch is done, so neither place is ever
        unlocked while config.json could still point there. The note carries over."""
        if held._fd is None:
            raise ValueError("take_over needs a lock that's held")
        self.release()
        self.store, self.path, self._fd = held.store, held.path, held._fd
        held._fd = None
        if self._note:
            self.note(self._note)

    def note(self, text: str) -> None:
        """Replace the note in the lock file."""
        self._note = text
        if self._fd is None:
            return
        data = b"\n" + text.encode() + b"\n"
        os.lseek(self._fd, 0, os.SEEK_SET)
        os.write(self._fd, data)
        os.ftruncate(self._fd, len(data))

    def release(self) -> None:
        fd, self._fd = self._fd, None
        if fd is not None:
            try:
                fcntl.flock(fd, fcntl.LOCK_UN)
            finally:
                os.close(fd)

    def __enter__(self) -> LibraryLock:
        return self.acquire()

    def __exit__(self, exc_type: type[BaseException] | None, exc: BaseException | None,
                 tb: TracebackType | None) -> None:
        self.release()


def read_note(path: Path) -> str:
    """The holder's note: what follows the first byte of the lock file."""
    try:
        with open(path, "rb") as f:
            f.seek(1)
            return f.read(500).decode(errors="replace").strip()
    except OSError:
        return ""
