"""clipvault's library database: a single SQLite file, in the library root or on the Mac.

`.clipvault.db` (store.py says where) needs no server (Python's built-in sqlite3). It identifies a video by *what it
is* — its set of people, title and collection (core.parse_name) — rather than by its exact
filename, so
reordered people or a hand rename don't make a known video look new, and duplicates are
found across the whole library rather than in one folder.

Tables:
    videos        one row per file, keyed by its root-relative POSIX path
    people        each distinct person, by normalised name
    video_people  which people appear in which video
    video_tags    each [tag] on each video, for searching by tag
    events        what clipvault did (encoded, replaced, parked, migrated, ...)
    meta          which copy of the database this is (backup.py, reconcile.py)

The name-derived columns (people, title, collection, tags, the match key) are always
recomputed from the path on write, so they can never drift from the filename.
"""

from __future__ import annotations

import hashlib
import json
import socket
import sqlite3
import threading
import uuid
from collections.abc import Iterator, Sequence
from dataclasses import asdict, dataclass, field, fields
from datetime import datetime
from pathlib import Path, PurePosixPath
from typing import Any

from clipvault import core
from clipvault.store import LibraryStore, StoreError

REVIEW_DIR = "_review"
# Where downloads are written until they finish; the library scan never looks inside, so a
# half-downloaded file is never recorded (a file in any other subfolder counts as sorted).
INCOMING_DIR = "_incoming"
# An empty file of this name in a folder takes the folder (and everything under it) out of
# the library: never scanned, recorded, shown, matched as a duplicate or chosen to file into.
IGNORE_FILE = ".clipvault-ignore"
# The name from before clipvault is still honoured: these files were put in the library by hand.
OLD_IGNORE_FILE = ".vidlib-ignore"

# 1: initial. 2: names that don't follow People - Title - Collection are no longer split
# into fields (core.VideoName.complete); upgrading re-derives every row and drops the
# people that only those mis-split names had created. 3: the downloads table. 4: sets of
# videos the user said aren't parts of one (part_dismissals). 5: downloads.cleared, so a
# download cleared from the page stays on record ("you downloaded this link before").
# 6: skipped_segments. 7: videos.fingerprint (core's content fingerprint, '' until the
# indexer or the pipeline makes one) and duplicate_dismissals. 8: downloads.retries, the
# automatic retries a download has had (DownloadManager.auto_retry), kept across restarts.
# 9: accepted_spellings. 10: downloads.position. 11: site_speeds. 12: meta, which says which
# copy of the database this is (backup.py: the backup on a Mac-mode library's disk), and
# downloads.token, which tells a download's job folder from another copy's download with the
# same id (downloads.claim_folder). 13: a download's encode in the Mac download folder while
# the library's disk is away (encode, encode_note, and what it measured: source_height,
# original_size, backend, fingerprint). 14: pending_edits.
SCHEMA_VERSION = 14

# Statuses a row can have. "compressed" is a known, already-compressed file that hasn't been
# sorted yet; "missing" is a row whose file has disappeared.
STATUSES = ("sorted", "compressed", "awaiting_trip", "skipped", "review", "failed", "missing")

_SCHEMA = """
CREATE TABLE videos (
    id             INTEGER PRIMARY KEY,
    path           TEXT    NOT NULL UNIQUE,   -- root-relative, '/'-separated
    people_key     TEXT    NOT NULL,          -- core.people_key
    title          TEXT    NOT NULL,
    title_key      TEXT    NOT NULL,
    collection     TEXT    NOT NULL,
    collection_key TEXT    NOT NULL,
    status         TEXT    NOT NULL,
    height         INTEGER NOT NULL DEFAULT 0,
    resolution     TEXT    NOT NULL DEFAULT '',  -- core.resolution_label(height)
    bit_depth      INTEGER NOT NULL DEFAULT 8,
    has_sub        INTEGER NOT NULL DEFAULT 0,
    duration       REAL    NOT NULL DEFAULT 0,
    size           INTEGER NOT NULL DEFAULT 0,
    mtime          REAL    NOT NULL DEFAULT 0,
    source_height  INTEGER NOT NULL DEFAULT 0,  -- before encoding, for duplicate verdicts
    original_size  INTEGER NOT NULL DEFAULT 0,
    backend        TEXT    NOT NULL DEFAULT '',
    failures       INTEGER NOT NULL DEFAULT 0,
    reason         TEXT    NOT NULL DEFAULT '',
    compared_with  TEXT    NOT NULL DEFAULT '',
    replaced       TEXT    NOT NULL DEFAULT '',
    updated_at     TEXT    NOT NULL
);
CREATE INDEX videos_match ON videos (people_key, title_key, collection_key);
CREATE INDEX videos_file ON videos (size, mtime);

CREATE TABLE people (
    id   INTEGER PRIMARY KEY,
    name TEXT NOT NULL,          -- as first written
    key  TEXT NOT NULL UNIQUE    -- core.normalize(name)
);

CREATE TABLE video_people (
    video_id  INTEGER NOT NULL REFERENCES videos (id) ON DELETE CASCADE,
    person_id INTEGER NOT NULL REFERENCES people (id),
    PRIMARY KEY (video_id, person_id)
);

CREATE TABLE video_tags (
    video_id INTEGER NOT NULL REFERENCES videos (id) ON DELETE CASCADE,
    tag      TEXT NOT NULL,
    tag_key  TEXT NOT NULL,
    PRIMARY KEY (video_id, tag_key)
);

CREATE TABLE events (
    id     INTEGER PRIMARY KEY,
    at     TEXT NOT NULL,
    path   TEXT NOT NULL,
    action TEXT NOT NULL,
    detail TEXT NOT NULL DEFAULT ''
);
"""

# Added in schema 3. Kept apart from _SCHEMA (the v1 tables) because a new database is
# built by running every migration step in order, so it ends up exactly like an upgraded one.
_DOWNLOADS_SCHEMA = """
CREATE TABLE downloads (
    id           INTEGER PRIMARY KEY,
    url          TEXT NOT NULL,
    name         TEXT NOT NULL,              -- filename stem; '' = the video's own title
    page_title   TEXT NOT NULL DEFAULT '',   -- the pasted or fetched title it was named from
    status       TEXT NOT NULL,              -- DOWNLOAD_STATUSES
    error        TEXT NOT NULL DEFAULT '',
    file         TEXT NOT NULL DEFAULT '',   -- absolute path while it waits outside the library
    library_path TEXT NOT NULL DEFAULT '',   -- root-relative path it was imported at
    added_at     TEXT NOT NULL,
    updated_at   TEXT NOT NULL
);
"""

# Added in schema 4: a set of video ids the user said aren't parts of one video, so the
# Parts view stops offering it (until another video joins the set).
_DISMISSALS_SCHEMA = """
CREATE TABLE part_dismissals (
    id        INTEGER PRIMARY KEY,
    video_ids TEXT NOT NULL,             -- JSON list of videos.id, sorted
    at        TEXT NOT NULL
);
"""

# Added in schema 6: title segments the user skipped when naming a download ("Official
# Video", a channel name), so they're guessed skip next time. Keyed by naming.loose_key.
_SKIPPED_SCHEMA = """
CREATE TABLE skipped_segments (
    key   TEXT PRIMARY KEY,
    text  TEXT NOT NULL,                 -- as last skipped, for showing
    at    TEXT NOT NULL
);
"""

# Added in schema 9: "did you mean" suggestions the user accepted, so the same text is taken
# as the library's spelling next time (naming.Vocabulary). Keyed by core.normalize of the
# text as typed: only that spelling, not everything loosely like it.
_ACCEPTED_SCHEMA = """
CREATE TABLE IF NOT EXISTS accepted_spellings (
    kind     TEXT NOT NULL,              -- 'people' or 'collection'
    key      TEXT NOT NULL,
    text     TEXT NOT NULL,              -- as typed, for showing
    spelling TEXT NOT NULL,              -- the library's spelling it stands for
    at       TEXT NOT NULL,
    PRIMARY KEY (kind, key)
);
"""

# Added in schema 7: duplicate sets the user said to keep as they are, whatever put them
# together, so the Duplicates view stops listing them (until another video joins).
_DUPLICATE_DISMISSALS_SCHEMA = """
CREATE TABLE IF NOT EXISTS duplicate_dismissals (
    id        INTEGER PRIMARY KEY,
    video_ids TEXT NOT NULL,             -- JSON list of videos.id, sorted
    at        TEXT NOT NULL
);
"""

# Added in schema 11: what each site's downloads were learnt to do (lanes.py), so a run starts
# from it instead of from nothing. `site` '*' holds the line's best total speed.
_SITE_SPEEDS_SCHEMA = """
CREATE TABLE IF NOT EXISTS site_speeds (
    site       TEXT PRIMARY KEY,
    speed      REAL NOT NULL,            -- bytes/s per download ('*': the line's total)
    class      TEXT NOT NULL,            -- line | site | unknown
    updated_at TEXT NOT NULL
);
"""

# Added in schema 12: facts about this copy of the database, key → value. What tells a backup
# on the disk apart from a copy written since by something else (backup.py):
#   copy_token     a random token, new whenever the disk's copy is written: by a backup, or
#                  by any clipvault opening the disk's copy to work on (LibraryDB.open)
#   writer, writer_host, written_at   who gave it that token, for the page ("backup"/"disk")
#   backup_token, backup_size, backup_mtime_ns, backup_pending   (the Mac's copy) the backup
#                  it last wrote to the disk, and the one it was writing
_META_SCHEMA = """
CREATE TABLE IF NOT EXISTS meta (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
"""

# Added in schema 14: library edits made while the library's disk was away, waiting for the
# owner to apply them (pending.py). AUTOINCREMENT: the page confirms dropping one by its id, so
# an id is never given to another.
_PENDING_SCHEMA = """
CREATE TABLE IF NOT EXISTS pending_edits (
    id     INTEGER PRIMARY KEY AUTOINCREMENT,
    kind   TEXT NOT NULL,                -- PENDING_KINDS
    videos TEXT NOT NULL,                -- JSON list of Target: what it renames, moves or trashes
    args   TEXT NOT NULL,                -- JSON object: what was asked for (Library._apply)
    error  TEXT NOT NULL DEFAULT '',     -- why the last try to apply it failed
    at     TEXT NOT NULL
);
"""
PENDING_KINDS = ("rename", "trash", "decide", "merge")

# naming: waiting for a name (bulk paste); queued → downloading → downloaded, which in
# the Mac download folder (while the library's disk is away) waits there until it's moved into
# the library: imported.
DOWNLOAD_STATUSES = ("naming", "queued", "downloading", "downloaded", "imported", "failed",
                     "cancelled")

# A downloaded file's encode in the Mac download folder while the library's disk is away:
# '' not yet; encoding; encoded (moved in as already compressed, never encoded again);
# skipped (the database says it's likely a downgrade: the pipeline judges it once it's in);
# failed (left as it came; the pipeline encodes it once it's in).
ENCODE_STATES = ("", "encoding", "encoded", "skipped", "failed")


@dataclass
class Download:
    url: str
    name: str = ""
    page_title: str = ""
    status: str = "queued"
    error: str = ""
    file: str = ""
    library_path: str = ""
    added_at: str = ""
    updated_at: str = ""
    cleared: int = 0          # taken off the page's list, kept as history
    retries: int = 0          # automatic retries since it was added or last retried by hand
    position: int = 0         # its place in the download queue (lower starts sooner)
    # Random, set when it's first saved: with its url_key it names the download in its job
    # folder's marker, since two copies of the database can each have a download with one id.
    token: str = ""
    encode: str = ""          # ENCODE_STATES
    encode_note: str = ""     # why it was skipped or failed, or what the encode did
    # What an encode in the Mac folder measured, for the library's row once it's moved in.
    source_height: int = 0
    original_size: int = 0
    backend: str = ""
    fingerprint: str = ""
    id: int | None = None


_DOWNLOAD_COLUMNS = [f.name for f in fields(Download) if f.name != "id"]


@dataclass(frozen=True)
class Target:
    """A video a pending edit is about, as it was then: the size tells its file from another
    one that turned up under its name (or its row's id) since."""

    id: int
    path: str
    size: int


@dataclass
class PendingEdit:
    kind: str                                    # PENDING_KINDS
    videos: list[Target]
    args: dict[str, Any] = field(default_factory=dict)
    keep: Target | None = None                   # the copy that has to be there for it to run
    error: str = ""
    at: str = ""
    id: int | None = None

    @property
    def goes(self) -> set[int]:
        """The videos it sends to the Trash."""
        if self.kind in ("trash", "merge"):     # a merge's parts, once they're joined
            return {t.id for t in self.videos}
        if self.kind == "decide":
            # videos: the parked file, then (deciding "new") the library copy it replaces
            gone = {"old": self.videos[:1], "new": self.videos[1:]}
            return {t.id for t in gone.get(self.args.get("decision", ""), [])}
        return set()


def is_ignored(folder: Path) -> bool:
    """True if *folder* holds an ignore marker under either of its names."""
    return (folder / IGNORE_FILE).is_file() or (folder / OLD_IGNORE_FILE).is_file()


def _now() -> str:
    return datetime.now().isoformat(timespec="seconds")


def new_token() -> str:
    """A copy_token: random, so no two writers anywhere ever make the same one."""
    return uuid.uuid4().hex


def derived_token(download_id: int, url: str, added_at: str) -> str:
    """The token schema 12 gives a download saved before it: made from what the row is, so
    two copies of one database upgraded apart agree on it."""
    return hashlib.sha1(f"{download_id}\0{url}\0{added_at}".encode()).hexdigest()[:32]


def host_name() -> str:
    """This Mac's name, as a copy's writer_host: what the page shows as who wrote it."""
    return socket.gethostname().removesuffix(".local")


@dataclass
class Video:
    """One file the library knows about. Name-derived fields come from `path`."""

    path: str
    status: str = "sorted"
    height: int = 0
    bit_depth: int = 8
    has_sub: bool = False
    duration: float = 0.0
    size: int = 0
    mtime: float = 0.0
    source_height: int = 0
    original_size: int = 0
    backend: str = ""
    failures: int = 0
    reason: str = ""
    compared_with: str = ""
    replaced: str = ""
    updated_at: str = ""
    # core.format_fingerprint of the file at (size, mtime); '' until one is made.
    fingerprint: str = ""

    @property
    def name(self) -> core.VideoName:
        return core.parse_name(PurePosixPath(self.path).stem)

    @property
    def filename(self) -> str:
        return PurePosixPath(self.path).name

    @property
    def resolution(self) -> str:
        return core.resolution_label(self.height)


_VIDEO_COLUMNS = [f.name for f in fields(Video)]

# Why duplicate_sets() put files together, as the page and -D say it.
DUPLICATE_WHY = {
    "name": "same name",
    "picture": "same picture, different names",
    "name+picture": "same name and picture",
    "name, different picture": "same name, but the pictures differ",
}


@dataclass(frozen=True)
class DuplicateRows:
    """The rows duplicate_sets() works from, as they were at one moment."""

    names: list[list[Video]]             # sets with the same people, title and collection
    fingerprinted: dict[int, Video]      # every video with a content fingerprint, by id
    ids: dict[str, int]                  # the id of every path above
    dismissed: list[frozenset[int]]      # sets the user said to leave alone


def _matching(exact: bool) -> str:
    return "= ?" if exact else "LIKE ? ESCAPE '\\'"


def _pattern(value: str, exact: bool) -> str:
    key = core.normalize(value)
    return key if exact else f"%{_escape_like(key)}%"


def _escape_like(text: str) -> str:
    return text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def _resolution_query(text: str) -> str:
    """"720", "720p" and "720P" all mean the 720p rung."""
    text = text.strip().lower()
    return f"{text}p" if text.isdigit() else text


class LibraryDB:
    """An open `.clipvault.db`. Use as a context manager, or call close()."""

    def __init__(self, path: Path, in_memory: bool = False, shared: bool = False) -> None:
        """With *shared*, the connection may be used from any thread; the caller then
        serialises access itself (the web server's download manager holds a lock)."""
        self.path = path
        self.in_memory = in_memory
        self.shared = shared
        self._grouping = threading.Lock()
        self._grouped: tuple[list[tuple[int, str, float]], list[list[int]]] | None = None
        if in_memory:
            # A private copy for a dry run: everything it writes (a JSON import, a library
            # sync) happens in memory and vanishes, while reads see the real data.
            self.conn = sqlite3.connect(":memory:")
            if path.is_file():
                with sqlite3.connect(path, timeout=10) as source:
                    source.backup(self.conn)
                source.close()
        else:
            self.conn = sqlite3.connect(path, timeout=10, check_same_thread=not shared)
        self._set_up()

    def _set_up(self) -> None:
        self.conn.row_factory = sqlite3.Row
        self.conn.execute("PRAGMA foreign_keys = ON")
        # WAL lets a report or query read while the watcher writes. Fine on a local disk;
        # SQLite's locking isn't reliable on network shares, where the library never lives.
        self.conn.execute("PRAGMA journal_mode = WAL")
        try:
            self._migrate_schema()
        except BaseException:
            self.conn.close()  # don't leave the file open when refusing it
            raise

    @classmethod
    def open(cls, root: Path | LibraryStore, in_memory: bool = False,
             shared: bool = False) -> LibraryDB:
        """The library's database, wherever its store keeps it (a root is looked up in
        config.json); with in_memory, a throwaway copy of it (for -n).

        A Mac-mode database that isn't there is refused rather than created: an empty one
        would sync against the disk and lose the library's history (a changed
        CLIPVAULT_DATA_DIR, or a Mac folder moved away).

        Opening the disk's copy to work on (disk mode) gives it a new copy_token: whatever
        it changes from here on, a Mac that backed the library up to this disk sees it isn't
        that backup any more (backup.py)."""
        store = root if isinstance(root, LibraryStore) else LibraryStore.for_root(root)
        if store.mode == "mac" and not store.db_path.is_file():
            raise StoreError(f"this library keeps its database on the Mac, and "
                             f"{store.db_path} isn't there (is CLIPVAULT_DATA_DIR the "
                             "same as when it was set up?)")
        db = cls(store.db_path, in_memory=in_memory, shared=shared)
        if store.mode == "disk" and not in_memory:
            try:
                db.stamp("disk")
            except BaseException:
                db.close()
                raise
        return db

    def close(self) -> None:
        self.conn.close()

    def reopen(self, path: Path | None = None) -> None:
        """Close the connection and open the file again (*path*, else the same one), with the
        same flags: after the file was swapped underneath (backup.Keeper.reopen). A file
        that isn't there is refused, never created. The caller makes sure nothing uses the
        connection in between."""
        if self.in_memory:
            raise RuntimeError("an in-memory copy can't be reopened")
        self.conn.close()
        if path is not None:
            self.path = path
        with self._grouping:
            self._grouped = None
        # mode=rw: SQLite's own refusal of a missing file, so a swap that went wrong can't
        # leave an empty database where the library's was.
        self.conn = sqlite3.connect(f"{self.path.resolve().as_uri()}?mode=rw", uri=True,
                                    timeout=10, check_same_thread=not self.shared)
        self._set_up()

    def __enter__(self) -> LibraryDB:
        return self

    def __exit__(self, *exc: object) -> None:
        self.close()

    # ── which copy this is (schema 12, backup.py) ──

    def meta(self) -> dict[str, str]:
        return {r[0]: r[1] for r in self.conn.execute("SELECT key, value FROM meta")}

    def set_meta(self, values: dict[str, str]) -> None:
        with self.conn:
            self.conn.executemany(
                "INSERT INTO meta (key, value) VALUES (?, ?) "
                "ON CONFLICT (key) DO UPDATE SET value = excluded.value", list(values.items()))

    def stamp(self, writer: str) -> str:
        """Give this copy a new copy_token (see _META_SCHEMA), saying who wrote it."""
        token = new_token()
        self.set_meta({"copy_token": token, "writer": writer, "writer_host": host_name(),
                       "written_at": _now()})
        return token

    def _migrate_schema(self) -> None:
        version: int = self.conn.execute("PRAGMA user_version").fetchone()[0]
        if version == 0:
            with self.conn:
                self.conn.executescript(_SCHEMA)
                self.conn.execute("PRAGMA user_version = 2")
            version = 2
        if version < 2:
            # Same tables; only the name-derived columns change meaning. Re-writing each
            # row recomputes them from its path under the current rules — which read and
            # write today's columns, so a column added since has to exist first.
            self._add_fingerprint_column()
            for video in self.all(include_missing=True):
                self.upsert(video)
            self.prune_people()
            with self.conn:
                self.conn.execute("PRAGMA user_version = 2")
        if version < 3:
            with self.conn:
                self.conn.executescript(_DOWNLOADS_SCHEMA)
                self.conn.execute("PRAGMA user_version = 3")
        if version < 4:
            with self.conn:
                self.conn.executescript(_DISMISSALS_SCHEMA)
                self.conn.execute("PRAGMA user_version = 4")
        if version < 5:
            with self.conn:
                self.conn.execute("ALTER TABLE downloads ADD COLUMN cleared INTEGER NOT NULL "
                                  "DEFAULT 0")
                self.conn.execute("PRAGMA user_version = 5")
        if version < 6:
            with self.conn:
                self.conn.executescript(_SKIPPED_SCHEMA)
                self.conn.execute("PRAGMA user_version = 6")
        if version < 7:
            self._add_fingerprint_column()
            with self.conn:
                self.conn.executescript(_DUPLICATE_DISMISSALS_SCHEMA)
                self.conn.execute("PRAGMA user_version = 7")
        if version < 8:
            columns = {r[1] for r in self.conn.execute("PRAGMA table_info(downloads)")}
            with self.conn:
                if "retries" not in columns:
                    self.conn.execute("ALTER TABLE downloads ADD COLUMN retries INTEGER "
                                      "NOT NULL DEFAULT 0")
                self.conn.execute("PRAGMA user_version = 8")
        if version < 9:
            with self.conn:
                self.conn.executescript(_ACCEPTED_SCHEMA)
                self.conn.execute("PRAGMA user_version = 9")
        if version < 10:
            # The queue's order, which the page can change: until now it was the order added.
            columns = {r[1] for r in self.conn.execute("PRAGMA table_info(downloads)")}
            with self.conn:
                if "position" not in columns:
                    self.conn.execute("ALTER TABLE downloads ADD COLUMN position INTEGER "
                                      "NOT NULL DEFAULT 0")
                    self.conn.execute("UPDATE downloads SET position = id")
                self.conn.execute("PRAGMA user_version = 10")
        if version < 11:
            with self.conn:
                self.conn.executescript(_SITE_SPEEDS_SCHEMA)
                self.conn.execute("PRAGMA user_version = 11")
        if version < 12:
            columns = {r[1] for r in self.conn.execute("PRAGMA table_info(downloads)")}
            with self.conn:
                self.conn.executescript(_META_SCHEMA)
                if "token" not in columns:
                    self.conn.execute("ALTER TABLE downloads ADD COLUMN token TEXT NOT NULL "
                                      "DEFAULT ''")
                # Made from what the row already is, not at random: two copies of one database
                # upgraded apart give the same download the same token, so its folder stays its.
                rows = self.conn.execute(
                    "SELECT id, url, added_at FROM downloads WHERE token = ''").fetchall()
                self.conn.executemany("UPDATE downloads SET token = ? WHERE id = ?",
                                      [(derived_token(r[0], r[1], r[2]), r[0]) for r in rows])
                self.conn.execute("PRAGMA user_version = 12")
        if version < 13:
            columns = {r[1] for r in self.conn.execute("PRAGMA table_info(downloads)")}
            added = [("encode", "TEXT NOT NULL DEFAULT ''"),
                     ("encode_note", "TEXT NOT NULL DEFAULT ''"),
                     ("source_height", "INTEGER NOT NULL DEFAULT 0"),
                     ("original_size", "INTEGER NOT NULL DEFAULT 0"),
                     ("backend", "TEXT NOT NULL DEFAULT ''"),
                     ("fingerprint", "TEXT NOT NULL DEFAULT ''")]
            with self.conn:
                for name, kind in added:
                    if name not in columns:
                        self.conn.execute(f"ALTER TABLE downloads ADD COLUMN {name} {kind}")
                self.conn.execute("PRAGMA user_version = 13")
        if version < 14:
            with self.conn:
                self.conn.executescript(_PENDING_SCHEMA)
                self.conn.execute("PRAGMA user_version = 14")
        if version > SCHEMA_VERSION:
            raise RuntimeError(
                f"{self.path.name} was written by a newer clipvault (schema {version}); "
                "update clipvault before using it"
            )

    def _add_fingerprint_column(self) -> None:
        """Schema 7's column, once (the v2 step may have added it already)."""
        columns = {r[1] for r in self.conn.execute("PRAGMA table_info(videos)")}
        if "fingerprint" not in columns:
            with self.conn:
                self.conn.execute("ALTER TABLE videos ADD COLUMN fingerprint TEXT NOT NULL "
                                  "DEFAULT ''")

    # ── Writing ──────────────────────────────────────────────────────

    def upsert(self, video: Video) -> None:
        """Insert or replace the row for video.path, and its people and tags."""
        name = video.name
        people_key, title_key, collection_key = name.key or ("", "", "")
        values = {c: getattr(video, c) for c in _VIDEO_COLUMNS}
        values["has_sub"] = int(video.has_sub)
        values["updated_at"] = video.updated_at or _now()
        values.update(
            people_key=people_key, title=name.title, title_key=title_key,
            collection=name.collection, collection_key=collection_key,
            resolution=video.resolution,
        )
        columns = list(values)
        with self.conn:
            self.conn.execute(
                f"INSERT INTO videos ({', '.join(columns)}) "
                f"VALUES ({', '.join('?' for _ in columns)}) "
                f"ON CONFLICT (path) DO UPDATE SET "
                + ", ".join(f"{c} = excluded.{c}" for c in columns if c != "path"),
                [values[c] for c in columns],
            )
            video_id: int = self.conn.execute(
                "SELECT id FROM videos WHERE path = ?", (video.path,)
            ).fetchone()[0]
            self._set_people(video_id, name.people)
            self._set_tags(video_id, name.tags)

    def _set_people(self, video_id: int, people: tuple[str, ...]) -> None:
        self.conn.execute("DELETE FROM video_people WHERE video_id = ?", (video_id,))
        for person in people:
            key = core.normalize(person)
            self.conn.execute(
                "INSERT INTO people (name, key) VALUES (?, ?) ON CONFLICT (key) DO NOTHING",
                (person, key),
            )
            self.conn.execute(
                "INSERT OR IGNORE INTO video_people (video_id, person_id) "
                "SELECT ?, id FROM people WHERE key = ?",
                (video_id, key),
            )

    def _set_tags(self, video_id: int, tags: tuple[str, ...]) -> None:
        self.conn.execute("DELETE FROM video_tags WHERE video_id = ?", (video_id,))
        for tag in tags:
            self.conn.execute(
                "INSERT OR IGNORE INTO video_tags (video_id, tag, tag_key) VALUES (?, ?, ?)",
                (video_id, tag, core.normalize(tag)),
            )

    def move(self, old_path: str, new_path: str) -> None:
        """A file was renamed or moved: carry its row (and history) to the new path. The row
        keeps its id, the video's identity for the web API and the dismissed sets."""
        video = self.get(old_path)
        if video is None:
            return
        with self.conn:
            if new_path != old_path:
                self.conn.execute("DELETE FROM videos WHERE path = ?", (new_path,))
                self.conn.execute("UPDATE videos SET path = ? WHERE path = ?",
                                  (new_path, old_path))
            # What else points at the file: a parked copy's "compared with", and the
            # download it came from.
            self.conn.execute("UPDATE videos SET compared_with = ? WHERE compared_with = ?",
                              (new_path, old_path))
            self.conn.execute("UPDATE downloads SET library_path = ? WHERE library_path = ?",
                              (new_path, old_path))
        video.path = new_path
        video.updated_at = ""
        self.upsert(video)

    def remove(self, path: str) -> None:
        with self.conn:
            self.conn.execute("DELETE FROM videos WHERE path = ?", (path,))
        self.prune_people()

    def prune_people(self) -> None:
        """Drop people no video mentions any more (renamed away, removed)."""
        with self.conn:
            self.conn.execute(
                "DELETE FROM people WHERE id NOT IN (SELECT person_id FROM video_people)"
            )

    def log_event(self, path: str, action: str, detail: str = "") -> None:
        with self.conn:
            self.conn.execute(
                "INSERT INTO events (at, path, action, detail) VALUES (?, ?, ?, ?)",
                (_now(), path, action, detail),
            )

    # ── Reading ──────────────────────────────────────────────────────

    def _rows(self, where: str = "", params: tuple[object, ...] = ()) -> list[Video]:
        rows = self.conn.execute(
            f"SELECT {', '.join(_VIDEO_COLUMNS)} FROM videos {where} ORDER BY path COLLATE NOCASE",
            params,
        ).fetchall()
        return [Video(**{**dict(row), "has_sub": bool(row["has_sub"])}) for row in rows]

    def video_id(self, path: str) -> int | None:
        row = self.conn.execute("SELECT id FROM videos WHERE path = ?", (path,)).fetchone()
        return row[0] if row else None

    def path_of(self, video_id: int) -> str | None:
        row = self.conn.execute("SELECT path FROM videos WHERE id = ?", (video_id,)).fetchone()
        return row[0] if row else None

    def all_video_ids(self) -> dict[str, int]:
        """Every row's id by its path."""
        return {path: i for i, path in self.conn.execute("SELECT id, path FROM videos")}

    def get(self, path: str) -> Video | None:
        found = self._rows("WHERE path = ?", (path,))
        return found[0] if found else None

    def all(self, include_missing: bool = False) -> list[Video]:
        return self._rows("" if include_missing else "WHERE status != 'missing'")

    def same_video(self, stem: str, exclude_path: str | None = None) -> list[Video]:
        """Every known copy of the video a filename stem names (same people, title and
        collection, whatever the order, case or tags), wherever it is in the library."""
        key = core.parse_name(stem).key
        if key is None:
            return []
        people_key, title_key, collection_key = key
        return self._rows(
            "WHERE people_key = ? AND title_key = ? AND collection_key = ? "
            "AND status NOT IN ('missing', 'failed') AND path != ?",
            (people_key, title_key, collection_key, exclude_path or ""),
        )

    def stems(self) -> list[tuple[str, str]]:
        """(path, filename stem) of every video there is, for comparing names loosely."""
        rows = self.conn.execute("SELECT path FROM videos WHERE status NOT IN "
                                 "('missing', 'failed') ORDER BY path COLLATE NOCASE").fetchall()
        return [(row[0], PurePosixPath(row[0]).stem) for row in rows]

    def same_file(self, size: int, mtime: float) -> list[Video]:
        """Rows whose file had exactly this size and modification time: a rename or move
        keeps both, so this is how a file renamed by hand is recognised."""
        return self._rows("WHERE size = ? AND abs(mtime - ?) < 0.001", (size, mtime))

    def search(self, person: str | None = None, collection: str | None = None,
               resolution: str | None = None, tag: str | None = None,
               unnamed: bool = False, exact: bool = False,
               exact_collection: bool | None = None,
               people: Sequence[str] = (), has_sub: bool | None = None) -> list[Video]:
        """Videos matching every filter given. Text filters are case-insensitive and match
        part of a value ("ali" finds Alice) — or, with `exact`, a person or collection must
        be the whole value, as when it was picked from a list (`exact_collection` decides for
        the collection alone). *people* are whole names, and a video has to have every one of
        them; resolution matches the rung ("720" = "720p"); *has_sub* keeps the videos with
        a subtitle track, or those without."""
        collection_exact = exact if exact_collection is None else exact_collection
        clauses = ["status != 'missing'"]
        if unnamed:
            # Names that don't follow People - Title - Collection have an empty match key.
            clauses.append("title_key = ''")
        params: list[object] = []
        for text, whole in [(person, exact), *((p, True) for p in people)]:
            if not text:
                continue
            clauses.append(
                "EXISTS (SELECT 1 FROM video_people vp JOIN people p ON p.id = vp.person_id "
                "WHERE vp.video_id = videos.id AND p.key " + _matching(whole) + ")"
            )
            params.append(_pattern(text, whole))
        if collection:
            clauses.append("collection_key " + _matching(collection_exact))
            params.append(_pattern(collection, collection_exact))
        if resolution:
            clauses.append("resolution = ?")
            params.append(_resolution_query(resolution))
        if has_sub is not None:
            clauses.append("has_sub = ?")
            params.append(int(has_sub))
        if tag:
            clauses.append(
                "EXISTS (SELECT 1 FROM video_tags t WHERE t.video_id = videos.id "
                "AND t.tag_key LIKE ? ESCAPE '\\')"
            )
            params.append(f"%{_escape_like(core.normalize(tag))}%")
        return self._rows("WHERE " + " AND ".join(clauses), tuple(params))

    def duplicate_groups(self, review: bool = True) -> list[list[Video]]:
        """Sets of two or more files that are the same video, for reporting. Without
        *review*, files waiting in Review aren't among them."""
        left_out = "('missing', 'failed')" if review else "('missing', 'failed', 'review')"
        keys = self.conn.execute(
            "SELECT people_key, title_key, collection_key FROM videos "
            f"WHERE status NOT IN {left_out} AND title_key != '' "
            "GROUP BY people_key, title_key, collection_key HAVING count(*) > 1 "
            "ORDER BY title_key, collection_key"
        ).fetchall()
        return [
            self._rows(
                "WHERE people_key = ? AND title_key = ? AND collection_key = ? "
                f"AND status NOT IN {left_out}",
                tuple(k),
            )
            for k in keys
        ]

    # ── Downloads ────────────────────────────────────────────────────

    def save_download(self, dl: Download) -> Download:
        """Insert *dl* (id None, which is then set) or update its row."""
        dl.updated_at = _now()
        dl.added_at = dl.added_at or dl.updated_at
        dl.token = dl.token or new_token()
        values = [getattr(dl, c) for c in _DOWNLOAD_COLUMNS]
        with self.conn:
            if dl.id is None:
                cur = self.conn.execute(
                    f"INSERT INTO downloads ({', '.join(_DOWNLOAD_COLUMNS)}) "
                    f"VALUES ({', '.join('?' for _ in _DOWNLOAD_COLUMNS)})", values)
                dl.id = cur.lastrowid
            else:
                self.conn.execute(
                    f"UPDATE downloads SET {', '.join(f'{c} = ?' for c in _DOWNLOAD_COLUMNS)} "
                    "WHERE id = ?", [*values, dl.id])
        return dl

    def downloads(self, include_cleared: bool = False) -> list[Download]:
        """Every download on the page's list (with *include_cleared*, every one ever),
        oldest first."""
        where = "" if include_cleared else "WHERE cleared = 0 "
        rows = self.conn.execute(f"SELECT * FROM downloads {where}ORDER BY id").fetchall()
        return [Download(**{k: r[k] for k in r.keys()}) for r in rows]

    def clear_download(self, download_id: int) -> None:
        """Take a download off the list but keep it on record."""
        with self.conn:
            self.conn.execute("UPDATE downloads SET cleared = 1 WHERE id = ?", (download_id,))

    def follow_downloads(self, old_path: str, new_path: str) -> None:
        """Downloads imported at *old_path* follow their video to *new_path*, the ones taken
        off the list (cleared) included: their links still say where the video is."""
        with self.conn:
            self.conn.execute(
                "UPDATE downloads SET library_path = ? "
                "WHERE library_path = ? AND status = 'imported'", (new_path, old_path))

    def link_of(self, path: str) -> str:
        """The link the video at *path* was downloaded from, off the list (cleared) or not;
        the latest when it was downloaded again, '' when clipvault didn't download it."""
        row = self.conn.execute(
            "SELECT url FROM downloads WHERE library_path = ? AND status = 'imported' "
            "ORDER BY id DESC LIMIT 1", (path,)).fetchone()
        return row[0] if row else ""

    def merged_into(self, path: str) -> str:
        """The name of the file *path* was merged into, as a part; '' if it wasn't."""
        row = self.conn.execute(
            "SELECT detail FROM events WHERE path = ? AND action = 'merged' "
            "AND detail LIKE 'into %' ORDER BY id DESC LIMIT 1", (path,)).fetchone()
        return row[0].removeprefix("into ") if row else ""

    def delete_download(self, download_id: int) -> None:
        with self.conn:
            self.conn.execute("DELETE FROM downloads WHERE id = ?", (download_id,))

    # ── Parts ────────────────────────────────────────────────────────

    def videos_with_ids(self) -> list[tuple[int, Video]]:
        """Every video that could be a part: known, present, not waiting in review."""
        rows = self.conn.execute(
            "SELECT * FROM videos WHERE status NOT IN ('missing', 'review', 'failed') "
            "ORDER BY id").fetchall()
        return [(r["id"], Video(**{**{c: r[c] for c in _VIDEO_COLUMNS},
                                   "has_sub": bool(r["has_sub"])}))
                for r in rows]

    def set_fingerprint(self, path: str, size: int, mtime: float, fingerprint: str) -> bool:
        """Store a fingerprint made from the file at *path* when it had this size and mtime.
        Only if the row still describes that file: a file re-encoded or replaced while it
        was being read gets no stale fingerprint. True if it was stored."""
        with self.conn:
            cur = self.conn.execute(
                "UPDATE videos SET fingerprint = ? WHERE path = ? AND size = ? "
                "AND abs(mtime - ?) < 0.001", (fingerprint, path, size, mtime))
        return cur.rowcount > 0

    def duplicate_rows(self, review: bool = True) -> DuplicateRows:
        """What the database holds for working out the duplicate sets (duplicate_sets).
        Without *review*, files waiting in Review are left out: they're decided there."""
        # One read transaction: the pipeline writes through a connection of its own, and a
        # file it moved between two of these reads would have no id.
        self.conn.execute("BEGIN")
        try:
            rows = self.conn.execute(
                f"SELECT id, {', '.join(_VIDEO_COLUMNS)} FROM videos "
                "WHERE status NOT IN ('missing', 'failed') AND fingerprint != '' "
                "ORDER BY id").fetchall()
            names = self.duplicate_groups(review)
            ids = self.video_ids([v.path for g in names for v in g])
            dismissed = self.duplicate_dismissals()
        finally:
            self.conn.rollback()
        fingerprinted = {r["id"]: Video(**{**{c: r[c] for c in _VIDEO_COLUMNS},
                                           "has_sub": bool(r["has_sub"])})
                         for r in rows if review or r["status"] != "review"}
        ids.update({v.path: i for i, v in fingerprinted.items()})
        return DuplicateRows(names, fingerprinted, ids, dismissed)

    def _content_groups(self, by_id: dict[int, Video]) -> list[list[int]]:
        """core.content_groups, which compares every pair of about the same length (seconds
        on a library of thousands), kept until a fingerprint or a length changes or a video
        comes or goes. Only ids are kept: the files are always the rows given."""
        items = [(i, v.fingerprint, v.duration) for i, v in by_id.items()]
        with self._grouping:
            if self._grouped is None or self._grouped[0] != items:
                self._grouped = (items, core.content_groups(items))
            return self._grouped[1]

    def duplicate_sets(self, rows: DuplicateRows | None = None) -> list[tuple[str, list[Video]]]:
        """Every set of files that look like one video, each with why (DUPLICATE_WHY): the
        same name (duplicate_groups), the same picture (core.content_groups), or both
        — sets that share a file are one set. A name set whose fingerprints show different
        pictures says so: those are two videos that need telling apart, not a copy.

        Sets the user dismissed are left out until another video joins them. With *rows*
        (duplicate_rows) it doesn't read the database, so the server's lock can be let go."""
        if rows is None:
            rows = self.duplicate_rows()
        sets: list[tuple[dict[str, Video], bool, bool]] = [
            ({v.path: v for v in g}, True, False) for g in rows.names]
        for ids in self._content_groups(rows.fingerprinted):
            if any(set(ids) <= d for d in rows.dismissed):
                continue   # "not the same picture": its names may still match another's
            merged = {v.path: v for v in (rows.fingerprinted[i] for i in ids)}
            by_name = False
            for found in [x for x in sets if merged.keys() & x[0].keys()]:
                merged.update(found[0])
                by_name = by_name or found[1]
                sets.remove(found)
            sets.append((merged, by_name, True))
        result: list[tuple[str, list[Video]]] = []
        for members, by_name, by_picture in sets:
            if any({rows.ids[p] for p in members} <= d for d in rows.dismissed):
                continue
            videos = sorted(members.values(), key=lambda v: v.path.casefold())
            if by_name and by_picture:
                why = "name+picture"
            elif by_picture:
                why = "picture"
            elif any(core.same_content(a.fingerprint, a.duration, b.fingerprint, b.duration)
                     is False for n, a in enumerate(videos) for b in videos[n + 1:]):
                why = "name, different picture"
            else:
                why = "name"
            result.append((why, videos))
        return sorted(result, key=lambda r: (r[1][0].name.title.casefold(), r[1][0].path.casefold()))

    def video_ids(self, paths: list[str]) -> dict[str, int]:
        if not paths:
            return {}
        marks = ", ".join("?" for _ in paths)
        return {r[1]: r[0] for r in self.conn.execute(
            f"SELECT id, path FROM videos WHERE path IN ({marks})", paths)}

    def dismiss_duplicates(self, video_ids: list[int]) -> None:
        with self.conn:
            self.conn.execute("INSERT INTO duplicate_dismissals (video_ids, at) VALUES (?, ?)",
                              (json.dumps(sorted(set(video_ids))), _now()))

    def restore_duplicates(self, video_ids: list[int]) -> None:
        """Undo dismiss_duplicates for exactly this set."""
        with self.conn:
            self.conn.execute("DELETE FROM duplicate_dismissals WHERE video_ids = ?",
                              (json.dumps(sorted(set(video_ids))),))

    def duplicate_dismissals(self) -> list[frozenset[int]]:
        return [frozenset(json.loads(r[0]))
                for r in self.conn.execute("SELECT video_ids FROM duplicate_dismissals")]

    def dismiss_parts(self, video_ids: list[int]) -> None:
        with self.conn:
            self.conn.execute("INSERT INTO part_dismissals (video_ids, at) VALUES (?, ?)",
                              (json.dumps(sorted(set(video_ids))), _now()))

    def part_dismissals(self) -> list[frozenset[int]]:
        return [frozenset(json.loads(r[0]))
                for r in self.conn.execute("SELECT video_ids FROM part_dismissals")]

    # ── pending edits (schema 14, pending.py) ──

    def pending_edits(self) -> list[PendingEdit]:
        """In the order they were made, which is the order they're applied in."""
        edits: list[PendingEdit] = []
        for r in self.conn.execute("SELECT * FROM pending_edits ORDER BY id"):
            args = json.loads(r["args"])
            keep = args.pop("keep", None)
            edits.append(PendingEdit(
                r["kind"], [Target(**t) for t in json.loads(r["videos"])], args,
                Target(**keep) if keep else None, r["error"], r["at"], r["id"]))
        return edits

    def pending_count(self) -> int:
        return self.conn.execute("SELECT count(*) FROM pending_edits").fetchone()[0]

    def change_pending(self, add: Sequence[PendingEdit] = (),
                       remove: Sequence[int] = ()) -> None:
        """Take some off the list and put others on, all or nothing."""
        with self.conn:
            self.conn.executemany("DELETE FROM pending_edits WHERE id = ?",
                                  [(i,) for i in remove])
            self.conn.executemany(
                "INSERT INTO pending_edits (kind, videos, args, at) VALUES (?, ?, ?, ?)",
                [(e.kind, json.dumps([asdict(t) for t in e.videos]),
                  json.dumps(e.args | ({"keep": asdict(e.keep)} if e.keep else {})), _now())
                 for e in add])

    def pending_failed(self, edit_id: int, why: str) -> None:
        with self.conn:
            self.conn.execute("UPDATE pending_edits SET error = ? WHERE id = ?", (why, edit_id))

    def spellings(self) -> tuple[list[str], list[str]]:
        """People and collections as the library writes them, for name suggestions: the
        people table, every video's collection, and the names of earlier downloads."""
        people = [r[0] for r in self.conn.execute("SELECT name FROM people ORDER BY id")]
        collections = [r[0] for r in self.conn.execute(
            "SELECT collection FROM videos WHERE collection != '' "
            "GROUP BY collection_key ORDER BY MIN(id)")]
        for (stem,) in self.conn.execute("SELECT name FROM downloads WHERE name != ''"):
            name = core.parse_name(stem)
            if name.complete:
                people.extend(name.people)
                collections.append(name.collection)
        return people, collections

    def skipped_segments(self) -> list[str]:
        return [r[0] for r in self.conn.execute("SELECT text FROM skipped_segments ORDER BY at")]

    def site_speeds(self) -> list[tuple[str, float, str]]:
        """(site, speed, class) for each site learnt, '*' the line's best total."""
        return [(r[0], float(r[1]), r[2]) for r in
                self.conn.execute("SELECT site, speed, class FROM site_speeds ORDER BY site")]

    def save_site_speeds(self, rows: list[tuple[str, float, str]]) -> None:
        with self.conn:
            self.conn.executemany(
                "INSERT INTO site_speeds (site, speed, class, updated_at) VALUES (?, ?, ?, ?) "
                "ON CONFLICT(site) DO UPDATE SET speed = excluded.speed, class = excluded.class, "
                "updated_at = excluded.updated_at",
                [(site, speed, klass, _now()) for site, speed, klass in rows])

    def remember_skips(self, keyed: list[tuple[str, str]]) -> None:
        """(key, text) pairs to guess skip from now on; an existing key takes the new text."""
        with self.conn:
            self.conn.executemany(
                "INSERT INTO skipped_segments (key, text, at) VALUES (?, ?, ?) "
                "ON CONFLICT(key) DO UPDATE SET text = excluded.text, at = excluded.at",
                [(key, text, _now()) for key, text in keyed if key])

    def forget_skips(self, keys: list[str]) -> None:
        with self.conn:
            self.conn.executemany("DELETE FROM skipped_segments WHERE key = ?",
                                  [(k,) for k in keys])

    def accepted_spellings(self) -> list[tuple[str, str, str]]:
        """(kind, text as typed, spelling) for each accepted suggestion."""
        return [(r[0], r[1], r[2]) for r in self.conn.execute(
            "SELECT kind, text, spelling FROM accepted_spellings ORDER BY at")]

    def accept_spelling(self, kind: str, text: str, spelling: str) -> None:
        """Take *text* as *spelling* from now on; a key accepted before takes the new one."""
        with self.conn:
            self.conn.execute(
                "INSERT INTO accepted_spellings (kind, key, text, spelling, at) "
                "VALUES (?, ?, ?, ?, ?) ON CONFLICT(kind, key) DO UPDATE SET "
                "text = excluded.text, spelling = excluded.spelling, at = excluded.at",
                (kind, core.normalize(text), text, spelling, _now()))

    def forget_spelling(self, kind: str, text: str) -> None:
        with self.conn:
            self.conn.execute("DELETE FROM accepted_spellings WHERE kind = ? AND key = ?",
                              (kind, core.normalize(text)))

    def events(self, path: str | None = None) -> Iterator[sqlite3.Row]:
        if path is None:
            yield from self.conn.execute("SELECT * FROM events ORDER BY id")
        else:
            yield from self.conn.execute("SELECT * FROM events WHERE path = ? ORDER BY id", (path,))
