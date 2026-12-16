"""Nothing a test trashes may reach the real Trash."""

from __future__ import annotations

import subprocess
import sys
from pathlib import Path

from toolboxcli._common.trash import move_to_trash


def test_the_trash_is_the_tests_own(tmp_path: Path, own_trash: Path):
    here, there = tmp_path / "a" / "clip.mp4", tmp_path / "b" / "clip.mp4"
    for file in (here, there):
        file.parent.mkdir()
        file.write_text(file.parent.name)
    move_to_trash(here)
    # A process the test starts (clipvault, concatvid) uses it too.
    subprocess.run([sys.executable, "-c", "import sys; from toolboxcli._common.trash import "
                    "move_to_trash; move_to_trash(sys.argv[1])", str(there)], check=True)
    assert not here.exists() and not there.exists()
    assert {f.name: f.read_text() for f in own_trash.iterdir()} == {"clip.mp4": "a", "clip 2.mp4": "b"}
