"""Encoding downloads in the Mac download folder while a Mac-mode library's disk is away.

The pipeline (cli.encode_away) encodes each download waiting in the folder, one at a time,
under the usual Pause / Stop now / -H / -L rules. What can't be judged without the library's
files waits for them: filing and the duplicate check run once the download is moved in, as
already compressed (DownloadManager._move_in_encoded). These are the decisions it makes on
the Mac side, without the disk.
"""

from __future__ import annotations

from pathlib import Path

from toolboxcli._common.trash import move_to_trash

from clipvault import core
from clipvault.db import LibraryDB, Video

# An encode's output while it runs, hidden beside its source: a restart finds and drops it
# (drop_partials), as recover_interrupted() does for the root's *.tmp.
PARTIAL_SUFFIX = ".clipvault-encoding"


def likely_downgrade(db: LibraryDB, stem: str, height: int, duration: float, fingerprint: str,
                     policy: str) -> Video | None:
    """The library video that the database says a download named *stem* is a clear downgrade
    of, or None. Only what the database knows: the files are on the away disk, so a copy it
    can't judge without its file (no height or length recorded) is left for the pipeline,
    which compares the real files once the download is moved in. *policy* is -O."""
    if policy == "ignore":
        return None
    copies = [c for c in db.same_video(stem) if c.status != "review"]
    if not copies:
        return None
    existing = min(copies, key=lambda c: (c.status != "sorted", c.path))
    old_height = existing.source_height or existing.height
    if not old_height or not existing.duration:
        return None
    if core.same_content(fingerprint, duration, existing.fingerprint, existing.duration) is False:
        return None   # only the name is shared: not the same video
    if core.duplicate_verdict(height, duration, old_height, existing.duration) == core.DOWNGRADE:
        return existing
    return None


def partial_path(src: Path) -> Path:
    """Where *src*'s encode is written while it runs."""
    return src.with_name(f".{src.stem}.mp4{PARTIAL_SUFFIX}")


def drop_partials(folder: Path) -> list[str]:
    """Delete the outputs of encodes a stop or crash left unfinished in *folder*: their
    sources are still there, and are encoded again from the start. Returns their names."""
    dropped = []
    for partial in sorted(folder.glob(f".*{PARTIAL_SUFFIX}")):
        try:
            partial.unlink()
            dropped.append(partial.name)
        except OSError:
            pass
    return dropped


def keep_smaller(src: Path, encoded: Path) -> tuple[Path, bool]:
    """Settle a finished encode beside its source: the encode, as `<stem>.mp4`, when it's
    smaller (the source goes to the Trash), else the source, unchanged (the encode is
    deleted) — the rule the root's encodes follow. Returns (the file kept, whether it's the
    encode)."""
    if encoded.stat().st_size >= src.stat().st_size:
        encoded.unlink()
        return src, False
    move_to_trash(str(src))
    final = src.with_suffix(".mp4")
    if final.exists():
        # Another file of that name waits in the folder: keep both rather than overwrite.
        n = 2
        while (candidate := src.with_name(f"{src.stem} ({n}).mp4")).exists():
            n += 1
        final = candidate
    encoded.rename(final)
    return final, True
