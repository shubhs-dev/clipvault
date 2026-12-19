"""Where a library's database, lock and preview cache live: on its disk, or in a folder on the Mac.

Disk mode (every library unless config.json says otherwise) keeps them in the library root:
`.clipvault.db`, `.clipvault.lock` and `.clipvault-cache/`. The disk then carries everything
clipvault knows, and the library works wherever the disk is plugged in.

Mac mode keeps them in a folder of the library's own on the Mac, `<data dir>/<library id>/`:
`clipvault.db`, `clipvault.lock` and `cache/`. The Mac then has the database while the disk is
unplugged: queries, the page and the queue work, and the pipeline waits for the disk. The data
dir is `CLIPVAULT_DATA_DIR`, else `libraries/` in the config folder.

Which mode a library is in is recorded in config.json under "libraries", keyed by the library
root's resolved path: `{"/Volumes/Lib1": {"id": "<uuid>", "db": "mac"}}`; no entry is disk
mode. The library's ID is a UUID in `.clipvault-id` in its root. In Mac mode it is how
clipvault knows the disk at that path is this library's: a disk carrying another ID, or none,
is treated as away and never touched, since syncing the Mac's database against another
library's files would mark every video missing and take theirs for its own.

A Mac-mode library may also have a **download folder** on the Mac, `"downloads"` in the same
entry: where its downloads go while its disk is away (downloads.py). It has no flag or
environment variable: the page writes it per library, and `set_download_folder` is the one
place that validates it (inside the user's home, apart from the library, the Mac data folder
and every other library's download folder).

Resolving a store never writes anything; record_mode() and set_download_folder() write
config.json and, entering Mac mode, the ID file (never the root or its parents). Copying a
database between the two places is the caller's job.
"""

from __future__ import annotations

import os
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal, cast

from clipvault import config

DB_NAME = ".clipvault.db"
LOCK_NAME = ".clipvault.lock"
# The previews' cache folder (see index.py).
CACHE_DIR = ".clipvault-cache"
# The library's identity, a UUID: what tells clipvault a disk is this library's.
ID_FILE = ".clipvault-id"

DATA_DIR_ENV = "CLIPVAULT_DATA_DIR"
LIBRARIES_KEY = "libraries"
# Inside a library's Mac folder.
MAC_DB = "clipvault.db"
MAC_LOCK = "clipvault.lock"
MAC_CACHE = "cache"
# A library entry's download folder on the Mac (Mac mode only).
DOWNLOADS_KEY = "downloads"

Mode = Literal["disk", "mac"]
MODES: tuple[Mode, ...] = ("disk", "mac")
# What a run finds at the library root: its disk; nothing (unplugged); a disk carrying
# another library's ID; a disk carrying no ID (Mac mode only: it can't be told apart).
DiskState = Literal["present", "missing", "foreign", "unidentified"]


class StoreError(RuntimeError):
    """The library's storage can't be worked out or used safely; the message says why."""


def data_dir() -> Path:
    """Where Mac-mode libraries keep their folders: CLIPVAULT_DATA_DIR, else `libraries/`
    in the config folder. On the Mac's own disk, so creating its parents is safe."""
    override = os.environ.get(DATA_DIR_ENV)
    if override:
        return Path(override).expanduser()
    return config.config_dir() / "libraries"


def library_key(root: Path) -> str:
    """config.json's key for a library: its root's resolved path."""
    return str(root.expanduser().resolve())


def valid_id(text: str) -> bool:
    """A library ID: a UUID in its canonical form (it names a folder on the Mac)."""
    try:
        return str(uuid.UUID(text)) == text
    except ValueError:
        return False


def read_id(root: Path) -> str | None:
    """The ID in the root's `.clipvault-id`, stripped; None when there's none (or the root
    can't be read). A garbled file reads as its text, which matches no library."""
    try:
        return (root / ID_FILE).read_text(encoding="utf-8").strip()
    except (OSError, UnicodeDecodeError):
        return None


def ensure_id(root: Path) -> str:
    """The root's library ID, written first if it has none. Never creates the root or its
    parents: a missing root (an unplugged disk) raises StoreError."""
    if not root.is_dir():
        raise StoreError(f"{root} isn't there — is the library's disk connected?")
    existing = read_id(root)
    if existing is not None:
        if not valid_id(existing):
            raise StoreError(f"{root / ID_FILE} doesn't hold a library ID")
        return existing
    new = str(uuid.uuid4())
    try:
        # O_EXCL: two runs racing to name the library agree on whichever wrote first.
        fd = os.open(root / ID_FILE, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o644)
    except FileExistsError:
        return ensure_id(root)
    with os.fdopen(fd, "w", encoding="utf-8") as fh:
        fh.write(new + "\n")
    return new


def disk_state(mode: Mode, root_is_dir: bool, configured_id: str | None,
               disk_id: str | None) -> DiskState:
    """Whether the library's disk is there to work on (no I/O). In disk mode the database is
    on the disk itself, so any root is its own library; in Mac mode the disk's ID must be
    the configured one."""
    if not root_is_dir:
        return "missing"
    if mode == "disk":
        return "present"
    if disk_id is None:
        return "unidentified"
    return "present" if disk_id == configured_id else "foreign"


def _entries(data: dict[str, Any]) -> dict[str, Any]:
    entries: Any = data.get(LIBRARIES_KEY, {})
    if not isinstance(entries, dict):
        raise config.ConfigError(f'"{LIBRARIES_KEY}" in {config.CONFIG_FILE} must be an object')
    return cast(dict[str, Any], entries)


def _entry(entries: dict[str, Any], key: str) -> tuple[Mode, str | None]:
    """A library's (mode, id) from config.json's entries. A malformed entry is an error, not
    disk mode: guessing wrong would open the disk's stale database beside the Mac's."""
    entry: Any = entries.get(key)
    if entry is None:
        return "disk", None
    if not isinstance(entry, dict):
        raise config.ConfigError(f'"{LIBRARIES_KEY}" → "{key}" in {config.CONFIG_FILE} '
                                 "must be an object")
    fields = cast(dict[str, Any], entry)
    mode: Any = fields.get("db", "disk")
    library_id: Any = fields.get("id")
    if mode not in MODES:
        raise config.ConfigError(f'"{LIBRARIES_KEY}" → "{key}" → "db" in {config.CONFIG_FILE} '
                                 'is "disk" or "mac"')
    if library_id is not None and not (isinstance(library_id, str) and valid_id(library_id)):
        raise config.ConfigError(f'"{LIBRARIES_KEY}" → "{key}" → "id" in {config.CONFIG_FILE} '
                                 "isn't a library ID")
    if mode == "mac" and library_id is None:
        raise config.ConfigError(f'"{LIBRARIES_KEY}" → "{key}" in {config.CONFIG_FILE} keeps '
                                 'its database on the Mac but has no "id"')
    return ("mac" if mode == "mac" else "disk"), library_id


@dataclass(frozen=True)
class LibraryStore:
    """Where one library's database, lock and preview cache are."""

    root: Path
    mode: Mode
    db_path: Path
    lock_path: Path
    cache_dir: Path
    library_id: str | None      # the configured ID (Mac mode), or the disk's (disk mode)

    @classmethod
    def disk(cls, root: Path, library_id: str | None = None) -> LibraryStore:
        return cls(root, "disk", root / DB_NAME, root / LOCK_NAME, root / CACHE_DIR, library_id)

    @classmethod
    def mac(cls, root: Path, library_id: str, data: Path | None = None) -> LibraryStore:
        folder = (data or data_dir()) / library_id
        return cls(root, "mac", folder / MAC_DB, folder / MAC_LOCK, folder / MAC_CACHE,
                   library_id)

    @classmethod
    def for_root(cls, root: Path, data: Path | None = None,
                 folder: Path | None = None) -> LibraryStore:
        """The store config.json says *root* has (*folder*: the config folder). Reads only.

        Raises StoreError for a disk-mode root whose disk is a Mac-mode library recorded
        under another path (the disk mounted as "Name 1", or reached another way): working
        on it in disk mode would split its history between two databases."""
        entries = _entries(config.load(folder))
        key = library_key(root)
        mode, library_id = _entry(entries, key)
        if mode == "mac":
            assert library_id is not None   # _entry refuses Mac mode without one
            return cls.mac(root, library_id, data)
        disk_id = read_id(root) if root.is_dir() else None
        if disk_id is not None and valid_id(disk_id):
            for other, value in entries.items():
                if other == key or not isinstance(value, dict):
                    continue
                if _entry(entries, other) == ("mac", disk_id):
                    raise StoreError(
                        f"{root} is the library clipvault knows as {other}, which keeps its "
                        f"database on this Mac — start clipvault on {other} (unplug the disk "
                        "and plug it back in if macOS mounted it under another name)")
            return cls.disk(root, disk_id)
        return cls.disk(root, library_id)

    @property
    def mac_folder(self) -> Path | None:
        """The library's folder on the Mac (Mac mode), else None."""
        return self.db_path.parent if self.mode == "mac" else None

    def ensure_mac_folder(self) -> None:
        """Create the Mac folder (owner-only, with its parents: it's on the Mac). Nothing in
        disk mode, where the root is never created."""
        if self.mac_folder is not None:
            config.ensure_dir(self.mac_folder)

    def disk_state(self) -> DiskState:
        root_is_dir = self.root.is_dir()
        disk_id = read_id(self.root) if root_is_dir and self.mode == "mac" else None
        return disk_state(self.mode, root_is_dir, self.library_id, disk_id)

    def disk_ready(self) -> bool:
        """Whether the library's files are there to read and change."""
        return self.disk_state() == "present"

    def disk_problem(self, state: DiskState | None = None) -> str:
        """Why the files can't be worked on, for a person; '' when they can."""
        state = state or self.disk_state()
        if state == "missing":
            return f"{self.root} isn't there — is the library's disk connected?"
        if state == "foreign":
            return (f"{self.root} holds a different library (its {ID_FILE} isn't this one's), "
                    "so clipvault won't touch it — is the right disk connected?")
        if state == "unidentified":
            return (f"{self.root} has no {ID_FILE}, so clipvault can't tell it's this "
                    "library's disk and won't touch it")
        return ""


def record_mode(root: Path, mode: Mode, folder: Path | None = None) -> str:
    """Record in config.json where *root*'s database lives; returns the library's ID. Mac
    mode needs the disk: its ID is read from the root, or written there first. Disk mode
    keeps the entry's ID (so switching back and forth stays one library). Copies nothing:
    the caller moves the database first."""
    data = config.load(folder)
    entries = _entries(data)
    key = library_key(root)
    _, known = _entry(entries, key)
    if mode == "mac":
        library_id = ensure_id(root)
        if known is not None and known != library_id:
            raise StoreError(f"{root}'s {ID_FILE} ({library_id}) isn't the ID config.json "
                             f"has for it ({known})")
    else:
        on_disk = read_id(root) if root.is_dir() else None
        library_id = known or (on_disk if on_disk and valid_id(on_disk) else "")
    entry: dict[str, Any] = {"id": library_id, "db": mode} if library_id else {"db": mode}
    old: Any = entries.get(key)
    if isinstance(old, dict) and (kept := cast(dict[str, Any], old).get(DOWNLOADS_KEY)):
        entry[DOWNLOADS_KEY] = kept   # the folder outlives a switch back to disk mode
    entries[key] = entry
    data[LIBRARIES_KEY] = entries
    config.save(data, folder)
    return library_id


def _downloads(entries: dict[str, Any], key: str) -> Path | None:
    """The download folder written in *key*'s entry, as written (no checks), or None."""
    entry: Any = entries.get(key)
    if not isinstance(entry, dict):
        return None
    value: Any = cast(dict[str, Any], entry).get(DOWNLOADS_KEY)
    if value is None or value == "":
        return None
    if not isinstance(value, str):
        raise config.ConfigError(f'"{LIBRARIES_KEY}" → "{key}" → "{DOWNLOADS_KEY}" in '
                                 f"{config.CONFIG_FILE} must be a folder's path")
    return Path(value)


def _overlaps(a: Path, b: Path) -> bool:
    return a == b or a.is_relative_to(b) or b.is_relative_to(a)


def check_download_folder(path: str | Path, root: Path, *, entries: dict[str, Any] | None = None,
                          data: Path | None = None, home: Path | None = None,
                          folder: Path | None = None) -> Path:
    """*path* as a download folder for the library at *root*: absolute (a leading `~` is
    expanded), resolved, or StoreError saying why not. It must be inside the user's home
    folder (not the home itself), and clear of: the library root, the Mac data folder, the
    config folder, and every other library's download folder (two libraries in one folder would
    take each other's `_incoming/<id>/` job folders for their own). It needn't exist yet:
    it's created when first used (ensure_download_folder)."""
    home_dir = (home or Path.home()).resolve()
    text = str(path)
    given = home_dir / text[2:] if text.startswith("~/") else Path(text)
    if text == "~":
        given = home_dir
    if not given.is_absolute():
        raise StoreError(f"The download folder must be an absolute path, not {path}")
    found = given.resolve()
    if found == home_dir or not found.is_relative_to(home_dir):
        raise StoreError(f"The download folder must be a folder inside your home folder "
                         f"({home_dir}), not {found}")
    if _overlaps(found, root.expanduser().resolve()):
        raise StoreError(f"The download folder can't be the library's own folder or inside "
                         f"it (or hold it): {found}")
    for kept, label in ((data or data_dir(), "the folder clipvault keeps its databases in"),
                        (folder or config.config_dir(), "clipvault's settings folder")):
        if _overlaps(found, kept.expanduser().resolve()):
            raise StoreError(f"The download folder can't be inside {label} ({kept}), or hold it")
    if found.exists() and not found.is_dir():
        raise StoreError(f"{found} is a file, not a folder")
    mine = library_key(root)
    libraries = entries if entries is not None else _entries(config.load(folder))
    for other in libraries:
        theirs = None if other == mine else _downloads(libraries, other)
        if theirs is not None and _overlaps(found, theirs.expanduser().resolve()):
            raise StoreError(f"{other} already downloads into {theirs}: each library needs "
                             "a folder of its own")
    return found


def download_folder(root: Path, folder: Path | None = None, *, data: Path | None = None,
                    home: Path | None = None) -> Path | None:
    """The Mac download folder of the library at *root*, or None: none set, or the library
    keeps its database on its disk (it then has no such folder). Reads only; a value that no
    longer passes check_download_folder (config.json edited by hand) raises StoreError."""
    entries = _entries(config.load(folder))
    key = library_key(root)
    mode, _ = _entry(entries, key)
    written = _downloads(entries, key)
    if mode != "mac" or written is None:
        return None
    return check_download_folder(written, root, entries=entries, data=data, home=home,
                                 folder=folder)


def set_download_folder(root: Path, path: str | Path | None, folder: Path | None = None, *,
                        data: Path | None = None, home: Path | None = None) -> Path | None:
    """Make *path* the Mac download folder of the library at *root* (None or "" clears it) and
    write config.json. Returns the folder as stored. The library must already keep its
    database on the Mac (record_mode): disk-mode libraries have no download folder. Creates
    nothing; the folder is made when a download first goes there."""
    cfg = config.load(folder)
    entries = _entries(cfg)
    key = library_key(root)
    mode, _ = _entry(entries, key)
    if mode != "mac":
        raise StoreError("A download folder on this Mac is for libraries that keep their "
                         "database on this Mac: switch this library to it first")
    entry = cast(dict[str, Any], entries[key])
    if path is None or str(path) == "":
        entry.pop(DOWNLOADS_KEY, None)
        found = None
    else:
        found = check_download_folder(path, root, entries=entries, data=data, home=home,
                                      folder=folder)
        entry[DOWNLOADS_KEY] = str(found)
    cfg[LIBRARIES_KEY] = entries
    config.save(cfg, folder)
    return found


def ensure_download_folder(path: Path) -> None:
    """Create the Mac download folder, parents included (it's inside the user's home, on the
    Mac's own disk, so a stray folder can't shadow a mount point)."""
    path.mkdir(parents=True, exist_ok=True)
