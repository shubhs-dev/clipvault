"""A stand-in for the send2trash package: "trashes" into $CLIPVAULT_TEST_TRASH.

Pointing HOME elsewhere isn't enough to keep a test's files out of the real Trash: on macOS the
system call behind send2trash ignores it. With this folder first on PYTHONPATH, a clipvault
process imports this module instead (the test suite and scripts/dev-library both do that).
"""

from __future__ import annotations

import os
import shutil
import tempfile
from pathlib import Path


def send2trash(paths: str | Path | list[str | Path]) -> None:
    # Never fails for want of the variable: the caller would fall back to asking Finder.
    trash = Path(os.environ.get("CLIPVAULT_TEST_TRASH")
                 or Path(tempfile.gettempdir()) / "clipvault-test-trash")
    trash.mkdir(parents=True, exist_ok=True)
    for path in paths if isinstance(paths, list) else [paths]:
        source, n = Path(path), 1
        target = trash / source.name
        while target.exists():
            n += 1
            target = trash / f"{source.stem} {n}{source.suffix}"
        shutil.move(source, target)
