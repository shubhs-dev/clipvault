# clipvault: the library database (`db.py`)

`.clipvault.db` in the library root (or `clipvault.db` on the Mac, below): stdlib `sqlite3`,
WAL. The library is always on a local disk, never a network share, where SQLite's locking is
unreliable.

## Where it lives (`store.py`)

`LibraryStore.for_root(root)` says where a library's database, lock and preview cache are, from
config.json's `"libraries"` (keyed by the root's resolved path; `store.record_mode` writes it, and
keeps the entry's `"downloads"`, a Mac-mode library's Mac download folder, `downloads.md`).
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

## The backup on the disk (`backup.py`, `reconcile.py`)

A Mac-mode library keeps a full backup on its disk, so the disk alone carries it to any Mac:
the database as `.clipvault.db` (the name disk mode opens) and a mirror of the Mac's `cache/` in
`.clipvault-cache/`. `backup.Keeper` writes it on the pipeline's thread (`cli.run` calls `poll`
before each poll): at the first poll that finds the disk (start, or plugged back in), at most
every `BACKUP_EVERY` (300 s) after that, and on a clean exit (`final`). Runs that don't loop
(`-l`, `-r`, `-D`, `-n`, `-s`, `-I`, `-A`) don't back up.

|Step|Why|
|---|---|
|SQLite's backup API from a fresh connection to the Mac's copy into `.clipvault.db.clipvault-partial`|a consistent copy while the pipeline and downloads write (WAL)|
|`journal_mode = DELETE` on the copy, then F_FULLFSYNC|self-contained: no `-wal` carries any of it, and reading it later makes none|
|`backup_pending` recorded on the Mac, the old file's empty sidecars removed, rename, directory fsync|the disk vanishing at any point leaves the previous backup whole; a `-wal` holding frames is refused, never discarded|
|`backup_token`, `backup_size`, `backup_mtime_ns` recorded on the Mac|what the next reconcile compares|
|`mirror(cache → .clipvault-cache/)`|new or changed files by name, size and mtime (2 s slack), each via a partial and a rename; files the Mac no longer has are removed (derived, like `index.prune_cache`)|

**Copy identity** (schema 12's `meta`): every write of the disk's copy gives it a new random
`copy_token`: each backup, and every `LibraryDB.open` in disk mode (`stamp("disk")`, not
in-memory), wherever it runs. The Mac remembers the token it last wrote, with the file's size
and mtime_ns. `reconcile.decide` (strict, no I/O):

|Disk's `.clipvault.db`|Mac's copy|Verdict|
|---|---|---|
|none|there|`first_backup`|
|token, size and mtime as last written, or the `backup_pending` token|there|`in_step`: refresh the backup|
|another token, none, moved size or mtime, unreadable, a `-wal` with frames or a `-journal` beside it|there|`conflict`|
|there|missing|`restore`|
|none|missing|`refuse` (`StoreError`, as `LibraryDB.open` says)|

- Why the holes close: a disk-mode clipvault anywhere stamps on open; an older clipvault
  (schema ≤ 11) refuses a schema-12 file ("written by a newer clipvault"); anything else that
  writes (the sqlite3 shell, a restored file) moves the size or mtime. A copy an older clipvault
  wrote has no token: a conflict, except right after restoring from it (both tokens empty, size
  and mtime as read).
- The disk's copy is read without writing beside it: `immutable=1` when no sidecar holds data
  (a plain read-only open of a WAL database creates `-wal`/`-shm` and leaves them), else
  `mode=ro` through the WAL. The losing or kept disk copy is never written to.
- **Conflict** (`Keeper.conflict`, `Conflict`: the reason and each copy's `CopyFacts`: schema,
  row counts, last change, writer, host, when): backups and the mirror stop, the pipeline waits
  (`db_conflict`) and the download queue is held (`HOLD_CONFLICT`, `downloads.md`) until the
  page's pick: `Keeper.resolve_conflict("mac" | "disk")` from a server thread queues it, wakes
  the loop (`PipelineStatus.wake`) and waits up to `RESOLVE_WAIT`; the pipeline's thread
  carries it out in `apply_decision`. `mac`: the disk's copy and sidecars go to the Trash in a
  folder ("clipvault database from the disk (date)"; dot names made visible), then a fresh
  backup. `disk`: `Keeper.reopen` with `copy_into_mac` as the swap. A failure leaves the
  conflict (and puts a refused Trash's files back).
- **Restore**: `restore_if_missing` in `main()`, before anything opens the database, under the
  library's lock: the disk's copy into a partial in the Mac folder, migrated, recorded as the
  backup the Mac has (in step), renamed into place, and the disk's cache mirrored in.
- `copy_into_mac` (restore and keep-disk) renames the Mac's old copy and sidecars into a folder
  and the new one into place before trashing that folder, so `clipvault.db` is never missing for
  longer than a rename. A newer-schema disk copy is refused before anything changes.
- Keeping the disk's copy also trashes the `_incoming/<id>/` folders of downloads only the
  Mac's copy had (`trash_dropped_jobs`), unless the folder's marker names the kept copy's
  download with that id (gotchas §20).
- **Switching** where the database lives, under a running clipvault (the Settings toggle):
  `Keeper.request_switch("mac" | "disk")` from a server thread, carried out by `apply_decision`
  on the pipeline's thread like a pick, refused (`ResolveError`) without the disk, the run's
  lock, or while in conflict. Every web run has a keeper (disk mode too, idle until a switch),
  holding the run's `LibraryLock`. Both ways take the new place's lock first, `reopen` at the
  new path, hand the new store out (`on_store`, under the locks, before anything resumes,
  gotchas §22), record the mode in config.json, then `take_over` the lock.

  |To|The swap|After|
  |---|---|---|
  |`mac`|`copy_into_mac`: the disk's copy (in step from the start) and cache into the Mac folder|the disk's copy stays as the first backup|
  |`disk`|a last `write_backup` and cache mirror; refused unless the copies are `in_step` or `first_backup` (it would overwrite the disk's changes)|the copy is stamped as disk mode's, and the Mac folder (copy, cache, lock file) goes to the Trash|

  A failed swap leaves the library where it was: connections reopened at the old path, the
  new lock let go, config.json unchanged. Disk → Mac → disk keeps one library ID.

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

`PRAGMA user_version`, `SCHEMA_VERSION = 14`. ⚠️ A schema change is a new step in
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
|12|`downloads.token` (random per row; rows from before get one derived from id, url and added_at, so two copies upgraded apart agree), naming a job folder's owner (`downloads.md`); `meta` (key → value): which copy this is (`copy_token`, `writer`, `writer_host`, `written_at`) and, on the Mac, the backup it last wrote (`backup_token`, `backup_size`, `backup_mtime_ns`, `backup_pending`): above|
|13|`downloads.encode`, `encode_note` and what the encode measured (`source_height`, `original_size`, `backend`, `fingerprint`): a download's encode in the Mac download folder while the disk is away (`downloads.md`)|
|14|`pending_edits`: library edits made while the disk was away (`library-review.md`)|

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

`Keeper.reopen(swap, path, after)` changes the file under a running clipvault: every registered
`Participant` pauses (the downloads: `hold(HOLD_REOPEN)` then `settle`, which waits for the
stopped ones to end and kills them after `STOP_GRACE`), then its lock is taken (the manager's;
the pipeline's connection needs none, being on the calling thread), every connection closes,
`swap()` runs, each `LibraryDB.reopen()`s at *path* (or where it was; `mode=rw`: a missing
file is refused, never created) and `reload`s (`DownloadManager.reload` reads the queue again),
`after()` runs (a switch hands out its store), the locks go, and each resumes. Lock order:
participants' locks in registration order, then what `reload` and `after` take under them; the
keeper's own lock is a leaf, never held while calling out. A failed swap reopens where the
connections were, skips `after`, then raises.
