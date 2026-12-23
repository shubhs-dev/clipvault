"""Library edits waiting for the library's disk: the rules for the pending list.

With the database on the Mac and the disk away, a rename, a trash, a Review decision or a merge is
saved (db.PendingEdit, the `pending_edits` table) instead of done, and carried out by
Library.apply_pending once the owner asks for it with the disk back.

⚠️ A pending edit is never dropped silently. An edit that would take another's place, made
with the disk away or directly with it back, goes ahead only when the request names every
pending edit it drops (`claim`); otherwise WouldDrop says which they are, for the page to ask.
"""

from __future__ import annotations

import time
from collections.abc import Collection, Iterable
from pathlib import PurePosixPath
from typing import Any

from clipvault.db import LibraryDB, PendingEdit, Target


class LibraryError(Exception):
    """A request the library can't carry out; the message says why, for the page."""


class WouldDrop(LibraryError):
    """The edit would drop pending ones the request didn't name. Carries them, as the page
    shows them."""

    def __init__(self, edits: list[dict[str, Any]]) -> None:
        super().__init__("This would drop " + ("a pending edit" if len(edits) == 1 else
                                               f"{len(edits)} pending edits"))
        self.edits = edits


class PendingEdits:
    """The list, over the caller's connection. Every method runs under the caller's lock."""

    def __init__(self, db: LibraryDB) -> None:
        self.db = db
        # Grows with every change, so the page knows to read the list again. Starts from the
        # clock: a page kept open across a restart sees a new number too.
        self.revision = int(time.time() * 1000)

    def to_json(self, edit: PendingEdit) -> dict[str, Any]:
        """An edit for the page, its videos under the names they have today."""
        def path(target: Target) -> str:
            return self.db.path_of(target.id) or target.path

        return {
            "id": edit.id, "kind": edit.kind, "at": edit.at, "error": edit.error,
            "videos": [{"id": t.id, "path": path(t), "filename": PurePosixPath(path(t)).name}
                       for t in edit.videos],
            "name": edit.args.get("name", ""), "decision": edit.args.get("decision"),
            "keep": PurePosixPath(path(edit.keep)).name if edit.keep else None,
        }

    def all_json(self) -> list[dict[str, Any]]:
        return [self.to_json(e) for e in self.db.pending_edits()]

    def claim(self, video_ids: Iterable[int], confirmed: Collection[int],
              keep: int | None = None) -> list[PendingEdit]:
        """The pending edits an edit of these videos drops, every one *confirmed* by the
        request; WouldDrop when one isn't. *keep* is a copy the edit relies on staying.

        Refused outright: touching a part of a pending merge, touching the copy another pending edit relies on, and relying on a
        copy that is itself to go. The last two together could trash every copy of a video."""
        touched = set(video_ids)
        dropped: list[PendingEdit] = []
        for edit in self.db.pending_edits():
            if edit.keep is not None and edit.keep.id in touched:
                raise LibraryError(f"{self._name(edit.keep)} is the copy a pending edit keeps: "
                                   "remove that from the pending list first")
            if keep is not None and keep in edit.goes:
                raise LibraryError("the copy to keep is itself waiting to go to the Trash: "
                                   "remove that from the pending list first")
            both = [t for t in edit.videos if t.id in touched]
            if both and edit.kind == "merge":
                # A whole merge set up by hand isn't the price of one part's rename.
                raise LibraryError(f"{self._name(both[0])} is part of a pending merge: remove "
                                   "that from the pending list first")
            if both:
                dropped.append(edit)
        self.confirm(dropped, confirmed)
        return dropped

    def confirm(self, dropped: list[PendingEdit], confirmed: Collection[int]) -> None:
        if any(e.id not in confirmed for e in dropped):
            raise WouldDrop([self.to_json(e) for e in dropped])

    def add(self, edits: list[PendingEdit], dropped: Iterable[PendingEdit] = ()) -> None:
        self.db.change_pending(add=edits, remove=[e.id for e in dropped if e.id is not None])
        self.revision += 1

    def remove(self, edits: Iterable[PendingEdit]) -> None:
        ids = [e.id for e in edits if e.id is not None]
        if ids:
            self.db.change_pending(remove=ids)
            self.revision += 1

    def failed(self, edit: PendingEdit, why: str) -> None:
        assert edit.id is not None
        self.db.pending_failed(edit.id, why)
        self.revision += 1

    def _name(self, target: Target) -> str:
        return PurePosixPath(self.db.path_of(target.id) or target.path).name
