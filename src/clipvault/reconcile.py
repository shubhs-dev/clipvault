"""Which copy of a Mac-mode library's database to trust, from what was found of each (no I/O).

A library that keeps its database on the Mac (store.py) backs it up to its disk, as
`.clipvault.db` in the root, so the disk alone carries the library to any Mac. The backup is
only a backup while nothing else writes it. Anything that does gives it a new `copy_token`
(db.py, schema 12): a backup gets a fresh one each time it's written, and every clipvault
that opens the disk's copy to work on it (disk mode: another Mac, or this one switched back)
stamps one on open. The Mac's copy remembers the token of the backup it last wrote, and that
file's size and mtime after writing (a second check, for anything that writes without
stamping); while it writes one, the new token is recorded first as `backup_pending`, so a
crash between the rename and the record isn't taken for a change.

|Disk's `.clipvault.db`|Mac's copy|Verdict|
|---|---|---|
|none|there|`first_backup`|
|token, size and mtime as last written (or the pending token)|there|`in_step`: the Mac's is newer or the same, so the backup is refreshed|
|anything else: another token, none, a size or mtime that moved, unreadable, unsaved changes beside it|there|`conflict`: the owner picks which to keep|
|there|missing|`restore` it onto the Mac|
|none|missing|`refuse`|

Whatever can't be vouched for is a conflict, never "in step": a copy written by an older
clipvault has no token; a `-wal` with frames (or a `-journal`) beside it means a writer
stopped without SQLite folding its last changes into the file.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

Verdict = Literal["first_backup", "in_step", "conflict", "restore", "refuse"]


@dataclass(frozen=True)
class DiskCopy:
    """What was found of the disk's `.clipvault.db`."""

    exists: bool
    readable: bool = True     # SQLite opened it and read its meta
    settled: bool = True      # no -wal holding frames, no -journal beside it
    token: str = ""           # its copy_token; '' = none (an older clipvault, or no meta)
    size: int = 0
    mtime_ns: int = 0


@dataclass(frozen=True)
class MacRecord:
    """What the Mac's copy remembers of the backup it last wrote to the disk."""

    exists: bool              # the Mac's copy is there
    token: str = ""           # backup_token
    size: int | None = None   # backup_size: None = it has never written (or restored) one
    mtime_ns: int | None = None
    pending: str = ""         # backup_pending: the token of a backup it was writing


def decide(mac: MacRecord, disk: DiskCopy) -> tuple[Verdict, str]:
    """The verdict, and for a conflict why (for the page)."""
    if not mac.exists:
        return ("restore", "") if disk.exists else ("refuse", "")
    if not disk.exists:
        return "first_backup", ""
    if not disk.readable:
        return "conflict", "the disk's copy can't be read"
    if not disk.settled:
        return "conflict", ("the disk's copy has changes SQLite never saved into it: "
                            "something was using it when it stopped")
    if mac.pending and disk.token == mac.pending:
        return "in_step", ""
    if mac.size is None or mac.mtime_ns is None:
        return "conflict", "this Mac has never backed up to this disk"
    if disk.token != mac.token:
        if not disk.token:
            return "conflict", "the disk's copy was written by an older clipvault"
        return "conflict", "the disk's copy was written since this Mac's last backup"
    if (disk.size, disk.mtime_ns) != (mac.size, mac.mtime_ns):
        return "conflict", "the disk's copy changed since this Mac's last backup"
    return "in_step", ""
