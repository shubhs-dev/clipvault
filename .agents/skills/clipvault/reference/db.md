# clipvault: the library database (`db.py`)

`.clipvault.db` in the library root (or `clipvault.db` on the Mac, below): stdlib `sqlite3`,
WAL. The library is always on a local disk, never a network share, where SQLite's locking is
unreliable.

## Where it lives (`store.py`)

`LibraryStore.for_root(root)` says where a library's database, lock and preview cache are, from
config.json's `"libraries"` (keyed by the root's resolved path; `store.record_mode` writes it).
`LibraryDB.open`, `LibraryLock`, `Library`, `DownloadManager` and the `Indexer` take a store, or
look one up from a root.

|Mode|Database, lock, cache|When|
|---|---|---|
|`disk`|`.clipvault.db`, `.clipvault.lock`, `.clipvault-cache/` in the root|no entry (every library unless switched)|
|`mac`|`clipvault.db`, `clipvault.lock`, `cache/` in `<data dir>/<library id>/`|`{"id": "<uuid>", "db": "mac"}`|

- The data dir is `CLIPVAULT_DATA_DIR`, else `libraries/` in the config folder. Env only, like
  the config folder: a run that looked elsewhere wouldn't find the library's database.
- The library ID is a UUID in `.clipvault-id` in the root, written by `record_mode(root, "mac")`
  (only when the root exists; never its parents). Resolving a store writes nothing.
- `disk_state()`: `present`, `missing` (no root), and in Mac mode `foreign` (another ID) or
  `unidentified` (no ID file). Only `present` lets anything read or change the library's files
  (gotchas §18). A missing ID file is never written back on its own: clipvault can't tell this
  library's disk from another one mounted at the same path.
- ⚠️ A Mac-mode database that isn't there is refused (`StoreError`), never created: an empty one
  would sync against the disk and lose the history. A malformed `"libraries"` entry is a
  `ConfigError`, never disk mode, and a disk-mode root whose ID is a Mac-mode library's under
  another path (macOS mounted the disk as "Name 1") is refused: either would split the
  library's history between two databases.
- `record_mode` only records the mode: copying the database between the two places is its caller's job.

## Identity: the match key

A video is identified by `core.parse_name(...).key`: the *set* of people (split on commas, `&`
and the whole word `and`, any case), the title and the collection, all case- and
spacing-insensitive, tags ignored. Reordered people or a different tag group don't make a known
video look new.

- Only a *complete* name (all three fields, none empty) is split into fields. Anything else gets
  no people, no collection, its whole base name as the title and `key is None`, so it never
  creates a person, matches a duplicate or shows up in a person/collection search (`-l -U` lists
  them).
- Name-derived columns are recomputed from the path on every write; never set them directly.
- `prune_people` drops people no video mentions; it runs at the end of each sync.
- A second, weaker identity, the content fingerprint, is in `library-review.md`.

## Schema and migrations

`PRAGMA user_version`, `SCHEMA_VERSION = 10`. ⚠️ A schema change is a new step in
`_migrate_schema`, never an edit to `_SCHEMA` (existing libraries only run the steps).

|Version|Adds|
|---|---|
|2|Name-derived columns under the complete-name rule: the step re-derives every row and prunes people|
|3|`downloads` table (`downloads.md`)|
|4|`part_dismissals`|
|5|`downloads.cleared`|
|6|`skipped_segments` (`naming-and-parts.md`)|
|7|`videos.fingerprint`, `duplicate_dismissals`|
|8|`downloads.retries` (auto retry, `downloads.md`)|
|9|`accepted_spellings` (`naming-and-parts.md`)|
|10|`downloads.position`, the queue's order (`downloads.md`); the step numbers existing rows by `id`|
|11|`site_speeds`: each site's learnt per-download speed and class, `*` the line's best total (`downloads.md`, lanes)|

The v2 step rewrites rows through today's columns, so it adds the fingerprint column first
(`_add_fingerprint_column`, idempotent).

## The `.vidlib-ignore` marker

Ignore markers are put in the library by hand, so the pre-clipvault name `.vidlib-ignore` keeps
working beside `.clipvault-ignore`: `is_ignored` checks both, everywhere. New documentation says
`.clipvault-ignore`. No other old name is read: the database is `.clipvault.db`, the cache
`.clipvault-cache/`, the lock `.clipvault.lock`, the partial copies `.name.clipvault-partial`
and the settings `CLIPVAULT_*`.

## Walking the library

`library_files`, `all_videos` and `find_folder` prune:

- **`_incoming/`** (`INCOMING_DIR`), where downloads and merges are written. ⚠️ `sync_library`
  records any unknown file in a subfolder as already sorted, so a half-downloaded file there
  would never be encoded.
- **Any folder holding `.clipvault-ignore` or `.vidlib-ignore`** (`IGNORE_FILE`, `OLD_IGNORE_FILE`, `is_ignored`): the
  user's way to keep files out of the library. `sync_library` drops rows inside such a folder, and rows whose file turns up in
  one (by size + mtime), instead of marking them missing. `_finish` won't file into a marked
  collection folder (the file waits in the root, `skipped` with reason `IGNORED_DESTINATION`,
  not retried), and neither will a rename.

## `sync_library()` (before each poll)

|On disk|Database|Result|
|---|---|---|
|File at a new path, exact size + mtime of a vanished row|Row gone from its path|Renamed or moved by hand: the row follows it|
|Unknown file in a folder or `_review/`|—|Recorded as already compressed: the pipeline never touches subfolders|
|Unknown file in the root|—|Left alone: pipeline input|
|—|Row whose file is gone|Marked `missing`|
|Known file, size or mtime differ|Row|Refreshed: copying the library to another filesystem rounds mtimes (HFS+ whole seconds, exFAT 10 ms), and stale ones break every later rename match|
|Known file, *size* changed|Row with a fingerprint|Fingerprint cleared (a disk copy only moves the mtime)|

Duplicate lookup (`resolve_duplicate`) is library-wide by match key, ignoring `_review/` copies
(a decision still waiting on the user).

## Connections

The pipeline's connection lives on the main thread. The download manager opens its own
`LibraryDB(shared=True)` connection, used only under its lock, and the Library tab shares it.
