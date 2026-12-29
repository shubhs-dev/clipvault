"""The web page's view of the library: browsing and filtering what the database knows,
thumbnails, and the per-video actions (play, show in Finder, rename, move to Trash).

Every action takes a root-relative path the *database* knows; nothing outside the library is
ever read, opened or moved. It shares the download manager's database connection and lock
(the server's threads all go through them), next to the pipeline's own connection on the
main thread — WAL keeps the two consistent, and the pipeline's next sync sees what changed
here as already done. A rename moves the file and its row together (db.move), so its
history follows it, just as the pipeline's own sync would match a hand rename.
"""

from __future__ import annotations

import os
import subprocess
import sys
import threading
from collections import Counter
from collections.abc import Callable, Collection, Sequence
from dataclasses import dataclass, replace
from pathlib import Path, PurePosixPath
from typing import Any

from toolboxcli._common.tooling import detached_kwargs
from toolboxcli._common.trash import move_to_trash

from clipvault import core, index, naming, parts
from clipvault.db import (
    DUPLICATE_WHY,
    IGNORE_FILE,
    LibraryDB,
    PendingEdit,
    Target,
    Video,
    is_ignored,
)
from clipvault.media import MediaCache
from clipvault.pending import LibraryError, PendingEdits
from clipvault.status import PipelineStatus
from clipvault.store import LibraryStore

STRIP_FRAMES = index.STRIP_FRAMES
PAGE_SIZE = 60
SETS_PER_PAGE = 20
COMPARE_LIMIT = 12         # copies compared at once: each is an ffprobe run
SET_SORTS = ("space", "name")
VIEWS = ("all", "unnamed")
SUBTITLES = {"": None, "yes": True, "no": False}    # the subtitles filter → db.search's has_sub

# The Library tab's sort orders, each with the direction it starts in (True = descending).
# "added" is the file's mtime: when it was downloaded or last encoded into the library —
# clipvault doesn't know when a video was watched.
SORTS: dict[str, bool] = {
    "name": False, "added": True, "people": False, "collection": False, "size": True,
    "duration": True, "resolution": True,
}


def _sort_key(sort: str) -> Callable[[Video], Any]:
    match sort:
        case "added":
            return lambda v: v.mtime
        case "people":
            return lambda v: ", ".join(v.name.people).casefold()
        case "collection":
            return lambda v: v.name.collection.casefold()
        case "size":
            return lambda v: v.size
        case "duration":
            return lambda v: v.duration
        case "resolution":
            return lambda v: v.height
        case _:
            return lambda v: v.filename.casefold()


def sort_videos(videos: list[Video], sort: str = "name", desc: bool | None = None) -> list[Video]:
    """`videos` in the order asked for, ties broken by file name. Videos with nothing to
    sort by (no people, no collection, an unprobed size or length) go last either way."""
    if sort not in SORTS:
        raise LibraryError(f"sort is one of {', '.join(SORTS)}")
    if desc is None:
        desc = SORTS[sort]
    key = _sort_key(sort)
    by_name = sorted(videos, key=lambda v: v.filename.casefold())
    known = [v for v in by_name if key(v) not in ("", 0, 0.0)]
    unknown = [v for v in by_name if key(v) in ("", 0, 0.0)]
    return sorted(known, key=key, reverse=desc) + unknown


class DiskAway(LibraryError):
    """The library's disk isn't there (or isn't this library's), so what needs its files is
    refused. A 409 on every route. With the database on the Mac, edits wait in the pending
    list instead (pending.py)."""


def _video_json(v: Video, video_id: int | None) -> dict[str, Any]:
    name = v.name
    return {
        "id": video_id, "path": v.path, "filename": v.filename, "folder": str(PurePosixPath(v.path).parent),
        "people": list(name.people), "title": name.title, "collection": name.collection,
        "tags": list(name.tags), "complete": name.complete, "status": v.status,
        "resolution": v.resolution, "height": v.height, "bit_depth": v.bit_depth,
        "duration": v.duration, "size": v.size, "has_sub": v.has_sub,
        "reason": v.reason, "compared_with": v.compared_with, "updated_at": v.updated_at,
        "added": v.mtime,
    }


def _trash_result(video_id: int, path: str, error: str = "",
                  queued: bool = False) -> dict[str, Any]:
    return {"id": video_id, "path": path, "ok": not error, "error": error, "queued": queued}


def _copy(v: Video, media: dict[str, Any] | None = None) -> core.Copy:
    """A video's facts for core.judge, with what ffprobe read when it was asked."""
    facts = core.Copy(height=v.height, bit_depth=v.bit_depth, duration=v.duration, size=v.size,
                      has_sub=v.has_sub, named=v.name.complete)
    if media is None:
        return facts
    audio = media["audio"]
    return replace(
        facts, probed=True, video_codec=media["video_codec"], fps=media["fps"],
        video_bitrate=None if media["video_bitrate_estimated"] else media["video_bitrate"],
        audio_tracks=len(audio), audio_channels=max((t["channels"] or 0 for t in audio), default=0))


def _pictures_differ(videos: list[Video]) -> bool:
    """Whether the fingerprints say any two of them show different pictures."""
    return any(core.same_content(a.fingerprint, a.duration, b.fingerprint, b.duration) is False
               for n, a in enumerate(videos) for b in videos[n + 1:])


class LooseIndex:
    """The library's names by title, for finding ones like a new video's (`naming.alike`).
    Made per request, once for a whole listing page; the names themselves are cached."""

    def __init__(self, stems: list[tuple[str, str]]) -> None:
        self._by_title: dict[str, list[tuple[str, naming.LooseName]]] = {}
        for path, stem in stems:
            for name in (naming.loose_name(stem), *naming.two_part_names(stem)):
                self._by_title.setdefault(name.bare_title, []).append((path, name))

    def find(self, names: list[str]) -> tuple[list[str], list[str]]:
        """Paths of the videos with one of *names* but for punctuation and accents, and of
        those that could be the same video."""
        same: list[str] = []
        near: list[str] = []
        for name in map(naming.loose_name, names):
            for path, other in self._by_title.get(name.bare_title, []):
                how = naming.alike(name, other)
                if how is not None and path not in (found := same if how == "same" else near):
                    found.append(path)
        return same, [p for p in near if p not in same]


@dataclass
class Library:
    root: Path
    db: LibraryDB
    lock: threading.RLock
    pipeline: PipelineStatus | None = None
    prefer: str = core.PREFER_QUALITY    # which copy the page suggests (config.copy_preference)
    store: LibraryStore | None = None    # where the cache is; None: looked up for root

    def __post_init__(self) -> None:
        if self.store is None:
            self.store = LibraryStore.for_root(self.root)
        self._thumbs = threading.BoundedSemaphore(2)   # ffmpeg runs at once, at most
        self._media = MediaCache()
        self.pending = PendingEdits(self.db)
        self._applying = threading.Lock()              # one apply_pending at a time

    # ── on their way in ──

    def unsorted(self) -> list[dict[str, Any]]:
        """Videos in the library root the pipeline hasn't filed yet: each one's name (as it
        will be filed, without its extension), whether it's `encoding` now (renamed to
        `.processing` while it is) or `waiting`, and the encode's percent. The root isn't in
        the database until a video is filed, so nothing else shows these."""
        if self.pipeline is None:
            return []
        current = self.pipeline.snapshot()["current"]
        found: list[dict[str, Any]] = []
        if not self._store.disk_ready():
            return []
        try:
            entries = sorted(self.root.iterdir())
        except OSError:
            return []
        for f in entries:
            name = f.name.removesuffix(".processing")
            if f.name.startswith(".") or Path(name).suffix.lower() not in core.VIDEO_EXTS:
                continue
            if not f.is_file():
                continue
            encoding = f.name.endswith(".processing")
            percent = None
            if current is not None and current.get("file") == name:
                encoding = True
                percent = float(current.get("percent") or 0.0)
            found.append({"name": Path(name).stem, "download_id": None,
                          "stage": "encoding" if encoding else "waiting", "percent": percent})
        return found

    # ── browsing ──

    def query(self, view: str = "all", q: str = "", person: str = "", collection: str = "",
              resolution: str = "", tag: str = "", offset: int = 0,
              limit: int = PAGE_SIZE, sort: str = "name",
              desc: bool | None = None, person_has: str = "",
              collection_has: str = "", subtitles: str = "") -> dict[str, Any]:
        if view not in VIEWS:
            raise LibraryError(f"view is one of {', '.join(VIEWS)}")
        if subtitles not in SUBTITLES:
            raise LibraryError("subtitles is yes or no")
        with self.lock:
            # A person or collection picked from the page's lists is exactly that one, not
            # every name containing it ("Ali" mustn't show Alice); one typed and searched for
            # as it stands (`*_has`) matches part of a name. Several people narrow the list to
            # the videos with all of them (and with the typed one). A picked collection wins
            # over a typed one.
            any_collection = self.db.search(
                people=[p for p in (n.strip() for n in person.split(",")) if p],
                person=person_has or None, resolution=resolution or None, tag=tag or None,
                unnamed=view == "unnamed", has_sub=SUBTITLES[subtitles])
            in_collection = any_collection if not (collection or collection_has) else (
                self.db.search(collection=collection or collection_has,
                               exact_collection=bool(collection)))
            facets = self._facets()
        needle = naming.loose_key(q) if q.strip() else ""
        any_collection = [v for v in any_collection if v.status != "review"
                          and needle in naming.loose_key(v.filename)]
        kept = {v.path for v in in_collection}
        videos = [v for v in any_collection if v.path in kept]
        if (person or person_has or resolution or subtitles or tag or needle
                or view == "unnamed"):
            _count_matching(facets["collections"], Counter(
                core.normalize(v.name.collection) for v in any_collection))
        if len(videos) != facets["library"]["videos"]:
            _count_matching(facets["people"], Counter(
                key for v in videos for key in {core.normalize(p) for p in v.name.people}))
        if sort not in SORTS:
            raise LibraryError(f"sort is one of {', '.join(SORTS)}")
        if desc is None:
            desc = SORTS[sort]
        videos = sort_videos(videos, sort, desc)
        page = videos[offset:offset + limit]
        with self.lock:
            ids = self.db.all_video_ids()
        rows = [_video_json(v, ids.get(v.path)) for v in page]
        return {"total": len(videos), "offset": offset, "videos": rows, "sort": sort,
                "desc": desc, **facets}

    def _facets(self) -> dict[str, Any]:
        """People and collections with how many videos each has, for the filters. Files in
        Review aren't counted: the lists don't show them."""
        people = self.db.conn.execute(
            "SELECT p.name, count(*) FROM people p JOIN video_people vp ON vp.person_id = p.id "
            "JOIN videos v ON v.id = vp.video_id WHERE v.status NOT IN ('missing', 'review') "
            "GROUP BY p.id ORDER BY p.name COLLATE NOCASE").fetchall()
        collections = self.db.conn.execute(
            "SELECT min(collection), count(*) FROM videos WHERE collection != '' "
            "AND status NOT IN ('missing', 'review') GROUP BY collection_key "
            "ORDER BY min(collection) COLLATE NOCASE").fetchall()
        counts = self.db.conn.execute(
            "SELECT count(*), coalesce(sum(size), 0) FROM videos "
            "WHERE status NOT IN ('missing', 'review')").fetchone()
        return {
            "people": [{"name": n, "count": c} for n, c in people],
            "collections": [{"name": n, "count": c} for n, c in collections],
            "library": {"videos": counts[0], "size": counts[1]},
        }

    # ── one video ──

    def _id(self, path: str) -> int | None:
        with self.lock:
            return self.db.video_id(path)

    def resolve(self, path: str = "", video_id: int | None = None) -> str:
        """The root-relative path a request names, by the video's `id` (its identity, kept
        through renames) or by its `path`, as the old page sends."""
        if video_id is None:
            return path
        with self.lock:
            found = self.db.path_of(video_id)
        if found is None:
            raise LibraryError("the library doesn't know that video")
        return found

    @property
    def _store(self) -> LibraryStore:
        assert self.store is not None   # set by __post_init__
        return self.store

    def _disk(self) -> None:
        """LibraryError unless the library's files are there to work on: an unplugged disk,
        or (with the database on the Mac) a disk holding another library, is never touched."""
        problem = self._store.disk_problem()
        if problem:
            raise DiskAway(f"That needs the library's disk, which is away. {problem}")

    def _waits(self) -> bool:
        """Whether an edit goes to the pending list: the disk is away, and the database, being
        on the Mac, can hold it."""
        return self._store.mode == "mac" and not self._store.disk_ready()

    def _database(self) -> None:
        """DiskAway unless the database can be written: one on the Mac always can."""
        if self._store.mode != "mac":
            self._disk()

    def _row(self, path: str) -> Video:
        with self.lock:
            row = self.db.get(path)
        if row is None or row.status == "missing":
            raise LibraryError("the library doesn't know that file")
        return row

    def _target(self, row: Video) -> Target:
        video_id = self._id(row.path)
        assert video_id is not None   # the caller just read the row, under the lock
        return Target(video_id, row.path, row.size)

    def _known(self, path: str) -> tuple[Video, Path]:
        """The row and file for a root-relative path the database knows, or LibraryError."""
        self._disk()
        row = self._row(path)
        file = self.root / row.path
        if not file.is_file():
            raise LibraryError(f"{row.path} isn't there any more")
        return row, file

    def _not_busy(self, row: Video) -> None:
        current = self.pipeline.snapshot()["current"] if self.pipeline else None
        if current and current["file"] == row.filename and "/" not in row.path:
            raise LibraryError("the pipeline is working on that file right now")

    def prepare(self, video: Video, runner: index.Runner | None = None) -> bool:
        """Make whatever a video is missing — thumbnail, filmstrip, fingerprint — in one
        ffmpeg run (index.render), at most two runs at once across the page's requests and
        the background indexer. The fingerprint is stored only if the row still describes
        the file that was read. False if nothing could be read from it."""
        if not self._store.disk_ready():
            return False
        file = self.root / video.path
        try:
            st = file.stat()
        except OSError:
            return False
        thumb, strip = index.cache_paths(self._store.cache_dir, st.st_size, st.st_mtime)
        with self._thumbs:
            want_strip = video.duration > 0 and not strip.is_file()
            want_fp = video.duration > 0 and not video.fingerprint
            if thumb.is_file() and not want_strip and not want_fp:
                return True
            fingerprint = index.render(file, video.duration,
                                       None if thumb.is_file() else thumb,
                                       strip if want_strip else None, runner)
        if fingerprint and want_fp:
            with self.lock:
                self.db.set_fingerprint(video.path, st.st_size, st.st_mtime, fingerprint)
        return thumb.is_file()

    def _image(self, path: str, strip: bool) -> bytes:
        if not self._store.disk_ready():
            return self._cached_image(path, strip)
        row, file = self._known(path)
        st = file.stat()
        thumb_file, strip_file = index.cache_paths(self._store.cache_dir, st.st_size, st.st_mtime)
        wanted = strip_file if strip else thumb_file
        if strip and row.duration <= 0:
            raise LibraryError("no length known, so no preview")
        if not wanted.is_file():
            if strip:
                self.prepare(row)
            else:
                with self._thumbs:     # one quick frame; the indexer makes the rest
                    if not wanted.is_file():
                        index.make_thumbnail(file, row.duration, wanted)
        if not wanted.is_file():
            raise LibraryError("ffmpeg couldn't read a frame from it")
        return wanted.read_bytes()

    def _cached_image(self, path: str, strip: bool) -> bytes:
        """A thumbnail or filmstrip with the library's disk away: only what's already in the
        cache (on the Mac with the database in Mac mode), found by the size and modified time
        the row recorded, since the file can't be looked at. Nothing is made."""
        with self.lock:
            row = self.db.get(path)
        if row is None or row.status == "missing":
            raise LibraryError("the library doesn't know that file")
        thumb_file, strip_file = index.cache_paths(self._store.cache_dir, row.size, row.mtime)
        wanted = strip_file if strip else thumb_file
        if not wanted.is_file():
            raise LibraryError("no preview is saved for it, and the library's disk is away")
        return wanted.read_bytes()

    def file(self, path: str) -> tuple[Path, str]:
        """The file to send for Download, and its name. Only a path the database knows,
        and never one that climbs out of the library."""
        parts = PurePosixPath(path).parts
        if not parts or ".." in parts or PurePosixPath(path).is_absolute():
            raise LibraryError("the library doesn't know that file")
        row, file = self._known(path)
        return file, row.filename

    def thumbnail(self, path: str) -> bytes:
        """A JPEG frame from a tenth of the way in, made once and cached."""
        return self._image(path, strip=False)

    def filmstrip(self, path: str) -> bytes:
        """STRIP_FRAMES frames spread across the video, side by side in one JPEG, for the
        hover preview — the frames the fingerprint is made from."""
        return self._image(path, strip=True)

    def frame(self, path: str, at: float) -> bytes:
        """The frame *at* seconds in, at the file's own resolution, for comparing copies."""
        _, file = self._known(path)
        with self._thumbs:
            data = index.full_frame(file, at)
        if data is None:
            raise LibraryError("ffmpeg couldn't read a frame there")
        return data

    def open(self, path: str, reveal: bool = False) -> None:
        """Play the file in its default app, or show it in Finder."""
        _, file = self._known(path)
        if sys.platform == "darwin":
            cmd = ["open", "-R", str(file)] if reveal else ["open", str(file)]
        else:
            cmd = ["xdg-open", str(file.parent if reveal else file)]
        try:
            subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                             **detached_kwargs())
        except OSError as exc:
            raise LibraryError(f"couldn't open it: {exc}") from exc

    def rename(self, path: str, people: str, title: str, collection: str,
               drop: Collection[int] = ()) -> dict[str, Any]:
        """Rename a video, or with the disk away put the rename on the pending list (`queued`).
        *drop*: the pending edits the request agreed to drop (PendingEdits.claim)."""
        with self.lock:
            if self._waits():
                return self._queue_rename(self._row(path), people, title, collection, drop)
            row, _ = self._known(path)
            dropped = self.pending.claim([self._target(row).id], drop)
            answer = self._rename(path, people, title, collection)
            self.pending.remove(dropped)
        return answer | {"queued": False}

    def _queue_rename(self, row: Video, people: str, title: str, collection: str,
                      drop: Collection[int]) -> dict[str, Any]:
        people, title, collection = naming.fill_unknown(people, title, collection)
        draft = self._draft(people, title, collection)
        assert draft.collection is not None
        target = self._target(row)
        dropped = self.pending.claim([target.id], drop)
        name = self._stem(draft, row) + PurePosixPath(row.path).suffix
        stays = row.status == "review" or core.normalize(
            PurePosixPath(row.path).parent.name) == core.normalize(draft.collection.text)
        same = name == row.filename and stays       # back to the name it has: nothing to do
        edits = [] if same else [PendingEdit("rename", [target], {
            "people": people, "title": title, "collection": collection, "name": name})]
        self.pending.add(edits, dropped)
        return _video_json(row, target.id) | {"queued": not same}

    @staticmethod
    def _stem(draft: naming.Draft, row: Video) -> str:
        """A new name's stem, keeping the video's [tags]."""
        tags = row.name.tags
        return draft.stem + (f" [{' '.join(tags)}]" if tags else "")

    def _rename(self, path: str, people: str, title: str, collection: str) -> dict[str, Any]:
        """Give a video a new People - Title - Collection name, keeping its [tags], and move
        it into its collection's folder (an existing one, matched as the pipeline matches
        it, or a new one). Its row moves with it."""
        from clipvault.cli import find_folder  # cli imports the server, which imports this

        row, file = self._known(path)
        self._not_busy(row)
        draft = self._draft(*naming.fill_unknown(people, title, collection))
        assert draft.collection is not None
        stem = self._stem(draft, row)
        if row.status == "review":
            folder = file.parent                          # stays parked until decided
        else:
            folder = find_folder(self.root, draft.collection.text) or (
                self.root / draft.collection.text)
            if is_ignored(folder):
                raise LibraryError(f"{folder.name}/ is marked {IGNORE_FILE} — it isn't part "
                                   "of the library, so nothing is filed into it")
        dest = folder / f"{stem}{file.suffix}"
        if dest == file:
            return _video_json(row, self._id(row.path))
        if dest.exists() and not _same_file(dest, file):
            raise LibraryError(f"{dest.relative_to(self.root).as_posix()} already exists")
        folder.mkdir(exist_ok=True)   # only ever a folder directly under the library root
        os.rename(file, dest)
        new_path = dest.relative_to(self.root).as_posix()
        with self.lock:
            self.db.move(row.path, new_path)
            self.db.log_event(new_path, "renamed", f"from {row.path} (web page)")
            moved = self.db.get(new_path)
        assert moved is not None
        return _video_json(moved, self._id(new_path))

    def trash(self, path: str, drop: Collection[int] = ()) -> bool:
        """Move the file to the Trash (never deleted outright) and forget its row; with the
        disk away, put that on the pending list and return True. *drop*: as for `rename`."""
        with self.lock:
            waits = self._waits()
            row = self._row(path) if waits else self._known(path)[0]
            target = self._target(row)
            dropped = self.pending.claim([target.id], drop)
            if waits:
                self.pending.add([PendingEdit("trash", [target])], dropped)
            else:
                self._trash(path, "from the web page")
                self.pending.remove(dropped)
            return waits

    def _trash(self, path: str, note: str, *, review_ok: bool = True) -> str:
        """Trash one known file and forget its row, holding the library's lock from the check
        to the row's removal, so no rename or second trash of the same file runs in between.
        Returns the root-relative path it trashed."""
        with self.lock:
            row, file = self._known(path)
            self._not_busy(row)
            if not review_ok and row.status == "review":
                raise LibraryError(f"{row.path} is waiting in Review: decide it there")
            move_to_trash(str(file))   # raises when it can't: never a plain delete
            self.db.remove(row.path)
            self.db.log_event(row.path, "trashed", note)
            return row.path

    def trash_many(self, video_ids: list[int], keep: int | None = None,
                   drop: Collection[int] = ()) -> list[dict[str, Any]]:
        """Trash each video (by id) as `trash` does, one at a time, and say what became of
        each: one that can't go (unknown, gone, being encoded, in Review, the Trash refused
        it) is reported and the rest still go. Review items are left to Review's decide.

        *keep* is the copy these are being trashed in favour of: nothing goes unless its file
        is there, so a set can't lose its last copy to a row that's out of date.

        With the disk away each goes on the pending list (`queued`) and *keep* is checked when
        it's applied. *drop*: as for `rename`, for all of them at once."""
        if keep is not None and keep in video_ids:
            raise LibraryError("that's the copy to keep")
        with self.lock:
            if self._waits():
                return self._queue_trash_many(video_ids, keep, drop)
            self._disk()
            dropped = self.pending.claim(video_ids, drop, keep)
        if keep is not None:
            if not (self.root / self.resolve(video_id=keep)).is_file():
                raise LibraryError("the copy to keep isn't there any more, so nothing was moved "
                                   "to the Trash")
        results: list[dict[str, Any]] = []
        for video_id in dict.fromkeys(video_ids):   # each once, in the order asked
            path = ""
            try:
                path = self.resolve(video_id=video_id)
                path = self._trash(path, "from the web page (several at once)", review_ok=False)
            except LibraryError as exc:
                results.append(_trash_result(video_id, path, error=str(exc)))
                continue
            except Exception as exc:  # noqa: BLE001 — the Trash failed; it stays, the rest go on
                results.append(_trash_result(
                    video_id, path, error=f"couldn't move it to the Trash: {exc}"))
                continue
            with self.lock:
                self.pending.remove(e for e in dropped
                                    if video_id in {t.id for t in e.videos})
            results.append(_trash_result(video_id, path))
        return results

    def keep_only(self, video_ids: list[int], keep: int, fields: tuple[str, str, str],
                  drop: Collection[int] = ()) -> dict[str, Any]:
        """`trash_many` in favour of *keep*, then give *keep* the name in *fields* (what
        `_fills` offered). In that order, since a discarded copy may hold the name; and only
        when every one of them went. Answers their `results`, the new file name (`renamed`)
        and why there is none (`rename_error`): by then the copies are in the Trash."""
        if self._waits():
            raise DiskAway("The kept copy can't be renamed while the library's disk is away: "
                           "untick that, or wait for the disk.")
        self._draft(*fields)        # a name that can't be is refused before anything goes
        with self.lock:
            self.pending.claim([*video_ids, keep], drop)     # so is dropping an edit unasked
        results = self.trash_many(video_ids, keep, drop)
        renamed, error = None, ""
        if not all(r["ok"] for r in results):
            error = "not every other copy went to the Trash"
        else:
            try:
                renamed = self.rename(self.resolve(video_id=keep), *fields, drop)["filename"]
            except (LibraryError, OSError) as exc:
                error = str(exc)
        return {"results": results, "renamed": renamed, "rename_error": error}

    def _fills(self, videos: list[Video]) -> list[dict[str, Any] | None]:
        """For each of these copies, the name it could have if it's the one kept
        (`naming.filled_from` the rest) and the file name that makes, or None. None with the
        disk away too: an edit waiting to trash the others relies on the kept copy's name."""
        if not self._store.disk_ready():
            return [None] * len(videos)
        fills: list[dict[str, Any] | None] = []
        for n, v in enumerate(videos):
            fields = naming.filled_from(v.name, [o.name for o in videos[:n] + videos[n + 1:]])
            fill = None
            if fields is not None:
                try:
                    name = self._stem(self._draft(*fields), v) + PurePosixPath(v.path).suffix
                except LibraryError:        # a name that can't be used is no offer
                    name = v.filename
                if name != v.filename:
                    people, title, collection = fields
                    fill = {"people": people, "title": title, "collection": collection,
                            "filename": name}
            fills.append(fill)
        return fills

    def _queue_trash_many(self, video_ids: list[int], keep: int | None,
                          drop: Collection[int]) -> list[dict[str, Any]]:
        kept = None if keep is None else self._target(self._row(self.resolve(video_id=keep)))
        results: list[dict[str, Any]] = []
        targets: list[Target] = []
        for video_id in dict.fromkeys(video_ids):
            path = ""
            try:
                path = self.resolve(video_id=video_id)
                row = self._row(path)
                if row.status == "review":
                    raise LibraryError(f"{row.path} is waiting in Review: decide it there")
            except LibraryError as exc:
                results.append(_trash_result(video_id, path, error=str(exc)))
                continue
            targets.append(self._target(row))
            results.append(_trash_result(video_id, path, queued=True))
        dropped = self.pending.claim([t.id for t in targets], drop, keep)
        self.pending.add([PendingEdit("trash", [t], keep=kept) for t in targets], dropped)
        return results

    def same_as(self, stem: str, exclude_path: str | None = None) -> list[str]:
        """Paths of videos the library would take for the same video as *stem* — duplicate
        detection would then compare them, and replace or park the worse one."""
        if not stem:
            return []
        with self.lock:
            return [v.path for v in self.db.same_video(stem, exclude_path)]

    def loose_index(self) -> LooseIndex:
        with self.lock:
            return LooseIndex(self.db.stems())

    # ── parts of one video ──

    def part_groups(self) -> list[dict[str, Any]]:
        """Sets of library videos that look like parts of one (parts.find_groups), each part
        with its marker, and the name the merged video would get."""
        with self.lock:
            rows = self.db.videos_with_ids()
            dismissed = self.db.part_dismissals()
            known_people, _ = self.db.spellings()
        by_id = dict(rows)
        videos = [parts.Video(i, v.name.title, tuple(v.name.people), v.name.collection)
                  for i, v in rows]
        groups: list[dict[str, Any]] = []
        for g in parts.find_groups(videos, dismissed=dismissed, people=known_people):
            groups.append({
                "sure": g.sure, "gaps": g.gaps, "doubled": g.doubled,
                "ids": sorted(g.ids),
                "name": {"people": ", ".join(g.people), "title": g.title,
                         "collection": g.collection},
                "members": [_video_json(by_id[m.video.id], m.video.id) | {
                    "first": m.part.marker.first,
                    "last": m.part.marker.last, "total": m.part.marker.total,
                } for m in g.members],
            })
        return groups

    def duplicates(self, q: str = "", sort: str = "space", offset: int = 0,
                   limit: int = SETS_PER_PAGE) -> dict[str, Any]:
        """The Duplicates view: every set of files that look like one video, paged by whole
        sets, each with the copy worth keeping and the space that frees. Judged on what the
        database knows; `compare` adds ffprobe's facts for a set on screen. *q* finds a set
        by any of its files' names. Files waiting in Review aren't in it."""
        if sort not in SET_SORTS:
            raise LibraryError(f"sort is one of {', '.join(SET_SORTS)}")
        with self.lock:
            rows = self.db.duplicate_rows(review=False)
        found = self.db.duplicate_sets(rows)     # seconds the first time: not under the lock
        needle = naming.loose_key(q)
        sets: list[dict[str, Any]] = []
        for why, videos in found:
            if q.strip() and not any(needle in naming.loose_key(v.filename) for v in videos):
                continue
            ids = [rows.ids[v.path] for v in videos]
            differ = _pictures_differ(videos)
            judged = core.judge([_copy(v) for v in videos], self.prefer, differ)
            total = sum(v.size for v in videos)
            # With nothing suggested, what any choice frees at least; different videos
            # aren't copies, so there's nothing to free.
            kept = (total if differ else max(v.size for v in videos) if judged.suggested is None
                    else videos[judged.suggested].size)
            sets.append({
                "ids": ids, "why": why, "why_text": DUPLICATE_WHY[why],
                "videos": [_video_json(v, i) for v, i in zip(videos, ids, strict=True)],
                "judgement": self._judgement(judged, ids),
                "frees": total - kept,
            })
        if sort == "space":
            sets.sort(key=lambda s: -s["frees"])     # stable: by title within the same space
        page = sets[offset:offset + limit]
        by_id = {rows.ids[v.path]: v for _, videos in found for v in videos}
        for s in page:
            s["fills"] = self._fills([by_id[i] for i in s["ids"]])
        return {"total": len(sets), "frees": sum(s["frees"] for s in sets), "offset": offset,
                "sort": sort, "sets": page}

    @staticmethod
    def _judgement(judged: core.Judgement, ids: Sequence[int | None]) -> dict[str, Any]:
        return {"suggested": None if judged.suggested is None else ids[judged.suggested],
                "why": judged.why, "best": judged.best}

    def dismiss_duplicates(self, video_ids: list[int]) -> None:
        """"Keep all" for a duplicate set, whatever put it together: it stays out of the
        Duplicates view until another video joins it."""
        if len(set(video_ids)) < 2:
            raise LibraryError("pick at least two videos")
        self._database()
        with self.lock:
            self.db.dismiss_duplicates(video_ids)

    def restore_duplicates(self, video_ids: list[int]) -> None:
        """Take back a "Keep all": the set is listed again."""
        self._database()
        with self.lock:
            self.db.restore_duplicates(video_ids)

    def dismiss_parts(self, video_ids: list[int]) -> None:
        """Remember that these videos aren't parts of one, so the set isn't offered again."""
        if len(set(video_ids)) < 2:
            raise LibraryError("a set of parts has at least two videos")
        self._database()
        with self.lock:
            self.db.dismiss_parts(video_ids)

    def _merge_rows(self, ids: list[int]) -> list[tuple[int, Video]]:
        if len(ids) < 2 or len(set(ids)) != len(ids):
            raise LibraryError("pick at least two different videos to merge")
        with self.lock:
            by_id = dict(self.db.videos_with_ids())
        missing = [i for i in ids if i not in by_id]
        if missing:
            raise LibraryError("one of those videos isn't in the library any more")
        rows = [(i, by_id[i]) for i in ids]
        if self._waits():
            return rows
        self._disk()
        for _, row in rows:
            if not (self.root / row.path).is_file():
                raise LibraryError(f"{row.path} isn't there any more")
            self._not_busy(row)
        return rows

    def merge_plan(self, ids: list[int]) -> dict[str, Any]:
        """What merging these videos, in this order, would do: the proposed name, and what
        concatvid would have to re-encode (from the same checks it makes itself). With the
        disk away the files can't be read, so that waits until the merge is applied."""
        from toolboxcli.concatvid import cli as concat_cli, core as concat_core

        rows = self._merge_rows(ids)
        people, title, collection = parts.proposal(
            [parts.Video(i, v.name.title, tuple(v.name.people), v.name.collection)
             for i, v in rows])
        notes: list[dict[str, str]] = []
        blocking = False
        files = [self.root / v.path for _, v in rows]
        waits = self._waits()
        infos = None if waits else concat_cli.probe_group(files)
        if waits:
            notes.append({"level": "info", "text": "The library's disk is away, so whether the "
                          "parts can be joined, and what needs re-encoding, is checked when you "
                          "apply this."})
        elif infos is None:
            notes.append({"level": "warn", "text": "Couldn't read every part with ffprobe, so "
                          "what needs re-encoding isn't known until the merge runs."})
        else:
            streams = [infos[f] for f in files]
            if concat_core.audio_presence_mismatch(streams):
                blocking = True
                notes.append({"level": "block", "text": "Some parts have sound and others "
                              "don't, so they can't be joined."})
            else:
                target = concat_core.choose_target(streams)
                extras = any(i.has_extra_streams for i in streams)
                changed = False
                for n, (info, (_, row)) in enumerate(zip(streams, rows, strict=True), 1):
                    if not concat_core.video_matches(info, target):
                        changed = True
                        size = (f" (down from {info.height}p)"
                                if info.height > target.height else "")
                        notes.append({"level": "warn", "text": f"Part {n} ({row.filename}) "
                                      f"will be re-encoded to {target.height}p{size}."})
                    elif not concat_core.audio_matches(info, target):
                        changed = True
                        notes.append({"level": "info", "text": f"Part {n}'s sound will be "
                                      "re-encoded to match the others."})
                if changed and extras:
                    notes.append({"level": "warn", "text": "Extra audio and subtitle tracks "
                                  "will be dropped, so every part has the same tracks."})
                if not changed:
                    notes.append({"level": "ok", "text": "The parts match, so they're joined "
                                  "as they are — no re-encoding."})
        suffixes = {Path(v.path).suffix.lower() for _, v in rows}
        return {
            "ids": [i for i, _ in rows],
            "members": [_video_json(v, i) for i, v in rows],
            "name": {"people": ", ".join(people), "title": title, "collection": collection},
            "ext": suffixes.pop() if len(suffixes) == 1 else ".mkv",
            "notes": notes, "blocking": blocking, "waits": waits,
        }

    def queue_merge(self, ids: list[int], people: str, title: str,
                    collection: str, drop: Collection[int] = ()) -> dict[str, Any] | None:
        """Queue the merge on the pipeline, which runs it between encodes; with the disk away,
        put it on the pending list and return None. *drop*: as for `rename`."""
        plan = self._joinable(ids)
        people, title, collection = naming.fill_unknown(people, title, collection)
        draft = self._draft(people, title, collection)
        with self.lock:
            dropped = self.pending.claim(ids, drop)
            if plan["waits"]:
                self.pending.add([PendingEdit("merge", [
                    self._target(self._row(m["path"])) for m in plan["members"]], {
                    "people": people, "title": title, "collection": collection,
                    "name": draft.stem + plan["ext"]})], dropped)
                return None
            job = self._start_merge(plan, draft)
            self.pending.remove(dropped)
        return job

    def _joinable(self, ids: list[int]) -> dict[str, Any]:
        """The merge plan, or LibraryError when the parts can't be joined."""
        if self.pipeline is None:
            raise LibraryError("there is no pipeline to merge with")
        plan = self.merge_plan(ids)
        if plan["blocking"]:
            raise LibraryError(next(n["text"] for n in plan["notes"] if n["level"] == "block"))
        return plan

    def _start_merge(self, plan: dict[str, Any], draft: naming.Draft) -> dict[str, Any]:
        assert self.pipeline is not None   # _joinable
        try:
            job = self.pipeline.queue_merge([m["path"] for m in plan["members"]], draft.stem,
                                            plan["ext"])
        except ValueError as exc:
            raise LibraryError(str(exc)) from exc
        return job.to_json()

    def discard_merge(self, job_id: int) -> None:
        """Send an unverified join (its parts were kept) to the Trash."""
        if self.pipeline is None:
            raise LibraryError("there is no pipeline to merge with")
        try:
            job = self.pipeline.merge(job_id)
        except KeyError as exc:
            raise LibraryError("no such merge") from exc
        if job.state != "unverified" or not job.output:
            raise LibraryError("only a merge that couldn't be checked can be discarded")
        self._disk()
        out = self.root / job.output
        if out.is_file():
            move_to_trash(str(out))
        try:
            out.parent.rmdir()
        except OSError:
            pass
        self.pipeline.update_merge(job, state="discarded", detail="sent to the Trash")

    # ── the review queue ──

    def review_count(self) -> int:
        with self.lock:
            return self.db.conn.execute(
                "SELECT count(*) FROM videos WHERE status = 'review'").fetchone()[0]

    def review_items(self) -> list[dict[str, Any]]:
        """Everything parked in _review/, each with the library copy it was compared with
        (None when that copy has gone since)."""
        with self.lock:
            rows = [v for v in self.db.all() if v.status == "review"]
            copies = {v.path: self.db.get(v.compared_with) for v in rows if v.compared_with}
            ids = self.db.all_video_ids()
        # ffprobe runs outside the lock: the rows are already read.
        items: list[dict[str, Any]] = []
        for row in sorted(rows, key=lambda v: v.filename.casefold()):
            copy = copies.get(row.path)
            if copy is None or copy.status == "missing":
                items.append(self._with_media(row, ids.get(row.path))
                             | {"library_copy": None, "judgement": None})
                continue
            parked, kept = (self._with_media(v, ids.get(v.path)) for v in (row, copy))
            items.append(parked | {
                "library_copy": kept,
                "judgement": self._judge([row, copy], [parked, kept]),
            })
        return items

    def _with_media(self, v: Video, video_id: int | None) -> dict[str, Any]:
        """A video's answer plus what ffprobe reads from its file (cached; None when the file
        is gone or unreadable, or the library's disk is away: nothing on it is read then). The path
        is a database row's, so it's inside the library."""
        media = self._media.get(self.root / v.path) if self._store.disk_ready() else None
        return _video_json(v, video_id) | {"media": media}

    def _judge(self, rows: list[Video], answers: list[dict[str, Any]]) -> dict[str, Any]:
        """core.judge for copies already read by _with_media, *best* in the order given."""
        judged = core.judge([_copy(v, a["media"]) for v, a in zip(rows, answers, strict=True)],
                            self.prefer, _pictures_differ(rows))
        return self._judgement(judged, [a["id"] for a in answers])

    def decide(self, path: str, keep: str, people: str = "", title: str = "",
               collection: str = "", drop: Collection[int] = ()) -> bool:
        """Settle a parked file (`_decide`), or with the disk away put the decision on the
        pending list and return True. *drop*: as for `rename`."""
        with self.lock:
            waits = self._waits()
            row = self._row(path) if waits else self._known(path)[0]
            copy, stem = self._decision(row, keep, people, title, collection)
            videos = [self._target(row)]
            kept = None
            if copy is not None and keep == "new":
                videos.append(self._target(copy))     # it goes to the Trash
            elif copy is not None and keep == "old":
                kept = self._target(copy)
            dropped = self.pending.claim([t.id for t in videos], drop, kept.id if kept else None)
            if not waits:
                self._decide(path, keep, people, title, collection)
                self.pending.remove(dropped)
                return False
            if keep == "old" and kept is None:
                raise LibraryError("the library's copy isn't there any more, so this file can't "
                                   "go to the Trash")
            self.pending.add([PendingEdit("decide", videos, {
                "decision": keep, "people": people, "title": title, "collection": collection,
                "name": f"{stem}{PurePosixPath(row.path).suffix}",
                "copy_id": self._target(copy).id if copy else None}, kept)], dropped)
            return True

    def _decision(self, row: Video, keep: str, people: str, title: str,
                  collection: str) -> tuple[Video | None, str]:
        """Check a Review decision against the database: the library copy it's about (None
        when that's gone) and the stem the parked file would get."""
        if row.status != "review":
            raise LibraryError("that file isn't waiting in review")
        with self.lock:
            copy = self.db.get(row.compared_with) if row.compared_with else None
        if copy is not None and copy.status == "missing":
            copy = None
        if keep in ("new", "old"):
            return copy, PurePosixPath(row.path).stem
        if keep != "both":
            raise LibraryError("keep is new, old or both")
        draft = self._draft(people, title, collection)
        if copy is not None and copy.name.key == core.parse_name(draft.stem).key:
            raise LibraryError("that's still the same video as the library copy — change "
                               "the title (or people) to keep both")
        return copy, self._stem(draft, row)

    def _decide(self, path: str, keep: str, people: str, title: str, collection: str) -> None:
        """Settle a parked file against its library copy.

        new   the parked file replaces the library copy (which goes to the Trash)
        old   the library copy stays; the parked file goes to the Trash
        both  the parked file is renamed (people/title/collection) so it's no longer the
              same video, and kept as well

        A kept parked file goes back to the library root, where the pipeline files it — and,
        if it was parked before ever being encoded (a downgrade caught up front), encodes it
        first."""
        row, file = self._known(path)
        copy, stem = self._decision(row, keep, people, title, collection)
        if keep == "old":
            if copy is None or not (self.root / copy.path).is_file():
                raise LibraryError("the library's copy isn't there any more, so this file wasn't "
                                   "moved to the Trash")
            move_to_trash(str(file))
            with self.lock:
                self.db.remove(row.path)
                self.db.log_event(row.path, "trashed", "review: kept the library copy")
            return
        dest = self.root / f"{stem}{file.suffix}"
        if dest.exists():
            raise LibraryError(f"{dest.name} is already in the library root")
        if keep == "new" and copy is not None:
            old = self.root / copy.path
            if old.is_file():
                move_to_trash(str(old))
            with self.lock:
                self.db.remove(copy.path)
                self.db.log_event(copy.path, "replaced", f"by {row.filename} (review)")
        os.rename(file, dest)
        new_path = dest.name
        with self.lock:
            self.db.move(row.path, new_path)
            if row.reason == core.DOWNGRADE and not row.backend:
                # Parked before its encode: forget it, so the pipeline takes it as new input.
                self.db.remove(new_path)
            else:
                moved = self.db.get(new_path)
                assert moved is not None
                moved.status, moved.reason, moved.compared_with = "compressed", "", ""
                self.db.upsert(moved)
            self.db.log_event(new_path, "released", f"review: kept {keep}")

    # ── the pending list ──

    def pending_edits(self) -> list[dict[str, Any]]:
        with self.lock:
            return self.pending.all_json()

    def pending_state(self) -> dict[str, int]:
        with self.lock:
            return {"count": self.db.pending_count(), "revision": self.pending.revision}

    def remove_pending(self, edit_id: int) -> None:
        with self.lock:
            found = [e for e in self.db.pending_edits() if e.id == edit_id]
            if not found:
                raise LibraryError("that edit isn't in the pending list any more")
            self.pending.remove(found)

    def apply_pending(self) -> dict[str, int]:
        """Carry out the pending edits, in the order they were made. One that can't be done
        stays on the list with the reason, and the rest go on. The disk going away stops it
        with the rest untouched. Returns how many were `applied` and how many `failed`."""
        self._disk()
        if not self._applying.acquire(blocking=False):
            raise LibraryError("the pending edits are already being applied")
        applied = failed = 0
        try:
            with self.lock:
                waiting = [e.id for e in self.db.pending_edits()]
            for edit_id in waiting:
                with self.lock:     # per edit, so the page's other requests get in between
                    edit = self._still_pending(edit_id)
                    if edit is None:
                        continue    # removed meanwhile
                    self._disk()
                    if edit.kind != "merge":
                        done = self._try(edit, lambda edit=edit: self._apply(edit))
                if edit.kind == "merge":     # reads every part: not under the lock
                    done = self._try(edit, lambda edit=edit: self._apply_merge(edit))
                applied += done
                failed += not done
        finally:
            self._applying.release()
        return {"applied": applied, "failed": failed}

    def _still_pending(self, edit_id: int | None) -> PendingEdit | None:
        return next((e for e in self.db.pending_edits() if e.id == edit_id), None)

    def _try(self, edit: PendingEdit, run: Callable[[], None]) -> bool:
        """Run one pending edit and take it off the list, or note there why it failed."""
        try:
            run()
        except Exception as exc:  # noqa: BLE001 — it stays, the rest go on
            self._disk()          # not its fault when the disk has just gone
            with self.lock:
                self.pending.failed(edit, str(exc) or type(exc).__name__)
            return False
        with self.lock:
            self.pending.remove([edit])
        return True

    def _apply_merge(self, edit: PendingEdit) -> None:
        """Hand a pending merge to the pipeline's queue, once its parts are read and fit."""
        for target in edit.videos:
            self._unchanged(target)
        plan = self._joinable([t.id for t in edit.videos])
        self._disk()      # a plan made just as it went has read nothing
        args = edit.args
        draft = self._draft(args["people"], args["title"], args["collection"])
        with self.lock:
            if self._still_pending(edit.id) is not None:    # else removed while it was read
                self._start_merge(plan, draft)

    def _unchanged(self, target: Target) -> str:
        """Where a pending edit's video is today (it may have been moved by hand), once sure
        its file is still the one the edit was made for."""
        with self.lock:
            path = self.db.path_of(target.id)
        if path is None:
            raise LibraryError(f"{target.path} isn't in the library any more")
        _, file = self._known(path)
        if file.stat().st_size != target.size:
            raise LibraryError(f"{path} has changed since this edit was made")
        return path

    def _apply(self, edit: PendingEdit) -> None:
        paths = [self._unchanged(t) for t in edit.videos]
        if edit.keep is not None:
            self._unchanged(edit.keep)
        args = edit.args
        match edit.kind:
            case "rename":
                self._rename(paths[0], args["people"], args["title"], args["collection"])
            case "trash":
                self._trash(paths[0], "from the pending list")
            case "decide":
                row = self._row(paths[0])
                copy, _ = self._decision(row, args["decision"], args["people"], args["title"],
                                         args["collection"])
                if (self._target(copy).id if copy else None) != args["copy_id"]:
                    raise LibraryError("the library copy it was decided against isn't the same "
                                       "any more: decide it again in Review")
                self._decide(paths[0], args["decision"], args["people"], args["title"],
                             args["collection"])
            case _:
                raise LibraryError(f"this clipvault doesn't know how to apply a {edit.kind}")

    def _draft(self, people: str, title: str, collection: str) -> naming.Draft:
        with self.lock:
            people_list, collections = self.db.spellings()
            accepted = naming.accepted_rows(self.db.accepted_spellings())
        vocab = naming.Vocabulary.from_spellings(people_list, collections, accepted=accepted)
        draft = naming.from_fields(people, title, collection, vocab)
        if draft.problems():
            raise LibraryError(draft.problems()[0])
        return draft

    def compare(self, paths: list[str]) -> dict[str, Any]:
        """Two or more library videos side by side, as Review shows a parked file against its
        copy (ffprobe facts included): which to keep, and whether their pictures match
        (`core.same_content`: False when any two differ, None when it can't tell for some)."""
        if len(set(paths)) != len(paths) or len(paths) < 2:
            raise LibraryError("pick two or more different videos to compare")
        if len(paths) > COMPARE_LIMIT:
            raise LibraryError(f"at most {COMPARE_LIMIT} videos can be compared at once")
        rows = [self._known(path)[0] for path in paths]
        pairs = [core.same_content(a.fingerprint, a.duration, b.fingerprint, b.duration)
                 for n, a in enumerate(rows) for b in rows[n + 1:]]
        same = False if False in pairs else None if None in pairs else True
        answers = [self._with_media(row, self._id(row.path)) for row in rows]
        return {"videos": answers, "same_picture": same,
                "judgement": self._judge(rows, answers), "fills": self._fills(rows)}

    def video(self, path: str) -> dict[str, Any]:
        if self._store.disk_ready():
            row, _ = self._known(path)
        else:   # read-only: what the database says (a parked file's probe facts are None)
            with self.lock:
                found = self.db.get(path)
            if found is None or found.status == "missing":
                raise LibraryError("the library doesn't know that file")
            row = found
        with self.lock:
            link = {"link": self.db.link_of(row.path)}
        if row.status != "review":
            return _video_json(row, self._id(row.path)) | link
        # A parked video is shown against its library copy, so both get the ffprobe facts.
        info = self._with_media(row, self._id(row.path)) | link
        if row.compared_with:
            with self.lock:
                other = self.db.get(row.compared_with)
            info["library_copy"] = (self._with_media(other, self._id(other.path))
                                    if other else None)
        return info

    def media(self, path: str) -> dict[str, Any] | None:
        """What ffprobe reads from a video's file, None as in `_with_media`. Apart from `video`,
        so its answer never waits for the disk."""
        return self._with_media(self._row(path), None)["media"]


def _same_file(a: Path, b: Path) -> bool:
    """A case-only rename on a case-insensitive disk: dest "exists" because it *is* the file."""
    try:
        return os.path.samefile(a, b)
    except OSError:
        return False
def _count_matching(facets: list[dict[str, Any]], counts: Counter[str]) -> None:
    """Note on each person or collection how many of the filtered videos have it."""
    for facet in facets:
        facet["matching"] = counts[core.normalize(facet["name"])]


