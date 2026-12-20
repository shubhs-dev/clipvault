"""Encoding downloads in the Mac download folder while the library's disk is away (away.py,
cli.encode_away): encoded with the original trashed, a likely downgrade skipped, Pause and
Stop now, the disk returning mid-encode, and the whole trip into the library."""

from __future__ import annotations

import shutil
import subprocess
import threading
from datetime import datetime
from pathlib import Path

import pytest
from conftest import needs
from toolboxcli._common import handbrake

from clipvault import away, cli as clipvault, store
from clipvault.db import Download, LibraryDB, Video
from clipvault.downloads import DownloadManager
from clipvault.status import PipelineStatus
from clipvault.store import ID_FILE, LibraryStore

NAME = "Alice - Day 2 - Lakes"


@pytest.fixture
def home(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    monkeypatch.setattr(Path, "home", staticmethod(lambda: tmp_path))
    return tmp_path


def lossless(path: Path, size: str = "640x360", seconds: int = 2) -> Path:
    """A real video that any encode makes smaller."""
    path.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi",
                    "-i", f"testsrc2=s={size}:d={seconds}:r=25",
                    "-c:v", "libx264", "-qp", "0", "-preset", "ultrafast", str(path)],
                   check=True)
    return path


class Away:
    """A Mac-mode library with a download folder, its disk unplugged, and a download manager."""

    def __init__(self, home: Path) -> None:
        self.root = home / "Volumes" / "Lib"
        self.root.mkdir(parents=True)
        store.record_mode(self.root, "mac")
        self.found = LibraryStore.for_root(self.root)
        self.found.ensure_mac_folder()
        LibraryDB(self.found.db_path).close()     # made the way a switch to the Mac makes it
        self.folder = home / "Downloads" / "Lib"
        store.set_download_folder(self.root, self.folder)
        shutil.rmtree(self.root)
        self.db = LibraryDB.open(self.found, shared=True)
        self.manager: DownloadManager | None = None

    def waiting(self, name: str, **video) -> Download:
        """A download that finished into the Mac folder: its row, and a real video."""
        file = lossless(self.folder / f"{name}.mkv", **video)
        return self.db.save_download(Download(f"https://x/{name}", name, status="downloaded",
                                              file=str(file)))

    def start(self) -> DownloadManager:
        self.manager = DownloadManager(self.root, self.db, store=self.found, pace_interval=0,
                                       workers=1)
        self.manager.start()
        return self.manager

    def run(self, status: PipelineStatus | None = None, *flags: str) -> PipelineStatus:
        status = status or PipelineStatus()
        args = clipvault.build_parser().parse_args([str(self.root), "-O", "-S", "-t", "0",
                                                    "-g", "cpu", *flags])
        clipvault.run(self.root, self.db, args, status, store=self.found,
                      downloads=self.manager)
        return status

    def plug(self) -> None:
        self.root.mkdir(parents=True, exist_ok=True)
        (self.root / ID_FILE).write_text(f"{self.found.library_id}\n")

    def close(self) -> None:
        if self.manager is not None:
            self.manager.shutdown()
        self.db.close()


@pytest.fixture
def lib(home):
    made = Away(home)
    yield made
    made.close()


def item(lib: Away, dl: Download) -> Download:
    assert lib.manager is not None and dl.id is not None
    return lib.manager.items[dl.id]


@needs("ffmpeg", "ffprobe", "HandBrakeCLI")
def test_a_waiting_download_is_encoded_and_its_original_trashed(lib, own_trash):
    dl = lib.waiting(NAME)
    original = Path(dl.file).stat().st_size
    lib.start()
    status = lib.run()

    row = item(lib, dl)
    assert row.encode == "encoded" and row.status == "downloaded"
    assert row.file == str(lib.folder / f"{NAME}.mp4") and Path(row.file).is_file()
    assert Path(row.file).stat().st_size < original
    assert (row.source_height, row.original_size, row.backend) == (360, original, "cpu")
    assert row.fingerprint
    assert not (lib.folder / f"{NAME}.mkv").exists()
    assert any(own_trash.rglob(f"{NAME}.mkv"))
    assert not list(lib.folder.glob(f".*{away.PARTIAL_SUFFIX}"))
    snap = status.snapshot()
    assert snap["recent"][0]["status"] == "encoded" and snap["batch_done"] == 1
    assert not lib.root.exists()                    # the disk's mount point never recreated


@needs("ffmpeg", "ffprobe", "HandBrakeCLI")
def test_the_whole_trip_files_it_without_encoding_it_again(lib, monkeypatch):
    dl = lib.waiting(NAME)
    lib.start()
    lib.run()
    assert item(lib, dl).encode == "encoded"

    lib.plug()
    assert lib.manager is not None
    lib.manager.disk_seen("present")
    assert lib.manager.import_waiting() == (1, [])

    def no_second_encode(*_a, **_kw):
        raise AssertionError("encoded again")
    monkeypatch.setattr(clipvault, "transcode", no_second_encode)
    status = lib.run()
    assert status.snapshot()["recent"][0]["status"] == "sorted"
    filed = lib.db.get(f"Lakes/{NAME} [360p].mp4")
    assert filed is not None and filed.status == "sorted" and filed.backend == "cpu"
    assert filed.source_height == 360 and filed.original_size == item(lib, dl).original_size


@needs("ffmpeg", "ffprobe", "HandBrakeCLI")
def test_a_likely_downgrade_is_left_for_the_pipeline(lib):
    lib.db.upsert(Video(path=f"Lakes/{NAME} [1080p].mp4", height=1080, duration=2.0, size=10,
                        mtime=1.0))
    dl = lib.waiting(NAME)
    before = Path(dl.file).stat().st_size
    lib.start()
    lib.run()
    row = item(lib, dl)
    assert row.encode == "skipped" and "downgrade" in row.encode_note
    assert row.file == dl.file and Path(dl.file).stat().st_size == before
    # Its next poll doesn't take it up again.
    assert lib.manager is not None and lib.manager.to_encode() == []


@needs("ffmpeg", "ffprobe", "HandBrakeCLI")
def test_a_copy_whose_fingerprint_cant_be_compared_is_judged_by_name(lib):
    lib.db.upsert(Video(path=f"Lakes/{NAME} [1080p].mp4", height=1080, duration=2.0, size=10,
                        mtime=1.0, fingerprint="not the same picture"))
    dl = lib.waiting(NAME)
    lib.start()
    lib.run()
    # The fingerprints can't be compared, so the names alone decide: still a likely downgrade.
    assert item(lib, dl).encode == "skipped"


@needs("ffmpeg", "ffprobe", "HandBrakeCLI")
def test_paused_encodes_nothing(lib):
    dl = lib.waiting(NAME)
    lib.start()
    status = PipelineStatus()
    status.pause()
    lib.run(status)
    assert item(lib, dl).encode == "" and Path(dl.file).is_file()
    assert status.snapshot()["state"] == "paused"


@needs("ffmpeg", "ffprobe", "HandBrakeCLI")
def test_outside_the_hours_encodes_nothing(lib):
    dl = lib.waiting(NAME)
    lib.start()
    hour = datetime.now().hour
    window = f"{(hour + 2) % 24:02d}:00-{(hour + 3) % 24:02d}:00"
    status = PipelineStatus()

    def wake_once_waiting() -> None:      # the loop sleeps until the window opens
        for _ in range(500):
            if status.snapshot()["state"] == "outside_hours":
                status.wake()
                return
            threading.Event().wait(0.02)
    threading.Thread(target=wake_once_waiting, daemon=True).start()
    lib.run(status, "-H", window)
    assert item(lib, dl).encode == ""
    assert status.snapshot()["state"] == "outside_hours"


@needs("ffmpeg", "ffprobe", "HandBrakeCLI")
def test_stop_now_leaves_the_download_as_it_was(lib, monkeypatch):
    dl = lib.waiting(NAME, size="1280x720", seconds=10)
    before = Path(dl.file).stat().st_size
    lib.start()
    status = PipelineStatus()
    real = handbrake.transcode

    def stop_midway(*a, **kw):
        threading.Timer(0.5, status.stop_now).start()
        return real(*a, **kw)
    monkeypatch.setattr(clipvault, "transcode", stop_midway)
    lib.run(status)
    row = item(lib, dl)
    assert row.encode == "" and row.file == dl.file
    assert Path(dl.file).stat().st_size == before
    assert not list(lib.folder.glob(f".*{away.PARTIAL_SUFFIX}"))
    assert status.snapshot()["recent"][0]["status"] == "stopped"


@needs("ffmpeg", "ffprobe", "HandBrakeCLI")
def test_the_disk_returning_mid_encode_lets_it_finish_and_stops_the_batch(lib, monkeypatch):
    first = lib.waiting(NAME)
    second = lib.waiting("Alice - Day 3 - Lakes")
    lib.start()
    real = handbrake.transcode

    def plug_midway(*a, **kw):
        lib.plug()
        return real(*a, **kw)
    monkeypatch.setattr(clipvault, "transcode", plug_midway)
    lib.run()
    assert item(lib, first).encode == "encoded"
    assert item(lib, second).encode == "" and Path(second.file).is_file()


def test_a_download_being_encoded_isnt_moved_in(lib):
    dl = lib.db.save_download(Download("https://x/a", NAME, status="downloaded",
                                       file=str(_touch(lib.folder / f"{NAME}.mkv"))))
    manager = lib.start()
    assert dl.id is not None
    manager.set_encode(dl.id, "encoding")
    lib.plug()
    manager.disk_seen("present")
    moved, problems = manager.import_waiting()
    assert moved == 0 and "still being encoded" in problems[0]
    assert item(lib, dl).status == "downloaded" and Path(dl.file).is_file()


def test_an_encode_interrupted_by_a_restart_starts_again(lib):
    dl = lib.db.save_download(Download("https://x/a", NAME, status="downloaded",
                                       file=str(_touch(lib.folder / f"{NAME}.mkv")),
                                       encode="encoding"))
    partial = _touch(away.partial_path(Path(dl.file)))
    manager = lib.start()
    assert item(lib, dl).encode == "" and [d.id for d in manager.to_encode()] == [dl.id]
    assert away.drop_partials(lib.folder) == [partial.name] and not partial.exists()


def test_only_downloads_in_the_mac_folder_are_encoded(lib):
    lib.plug()
    in_root = lib.db.save_download(Download("https://x/r", "In root", status="downloaded",
                                            file=str(_touch(lib.root / "_incoming" / "1" / "r.mkv"))))
    mine = lib.db.save_download(Download("https://x/m", NAME, status="downloaded",
                                         file=str(_touch(lib.folder / f"{NAME}.mkv"))))
    gone = lib.db.save_download(Download("https://x/g", "Gone", status="downloaded",
                                         file=str(lib.folder / "Gone.mkv")))
    manager = lib.start()
    assert [d.id for d in manager.to_encode()] == [mine.id]
    assert in_root.id != gone.id


def test_a_smaller_original_is_kept(tmp_path):
    src = tmp_path / "A.mkv"
    src.write_bytes(b"x" * 10)
    out = away.partial_path(src)
    out.write_bytes(b"x" * 20)
    assert away.keep_smaller(src, out) == (src, False)
    assert src.is_file() and not out.exists()


def test_an_encode_never_overwrites_a_file_of_its_name(tmp_path, own_trash):
    src = tmp_path / "A.mkv"
    src.write_bytes(b"x" * 20)
    (tmp_path / "A.mp4").write_bytes(b"someone else's")
    out = away.partial_path(src)
    out.write_bytes(b"x" * 10)
    final, encoded = away.keep_smaller(src, out)
    assert encoded and final == tmp_path / "A (2).mp4" and final.read_bytes() == b"x" * 10
    assert (tmp_path / "A.mp4").read_bytes() == b"someone else's"


def _touch(path: Path) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(b"video")
    return path
