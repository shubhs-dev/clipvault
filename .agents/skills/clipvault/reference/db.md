# clipvault: the library database (`db.py`)

`.clipvault.db` in the library root: stdlib `sqlite3`, WAL. The library is always on a local
disk, never a network share, where SQLite's locking is unreliable.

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

`PRAGMA user_version`, `SCHEMA_VERSION = 7`. ⚠️ A schema change is a new step in
`_migrate_schema`, never an edit to `_SCHEMA` (existing libraries only run the steps).

|Version|Adds|
|---|---|
|2|Name-derived columns under the complete-name rule: the step re-derives every row and prunes people|
|3|`downloads` table (`downloads.md`)|
|4|`part_dismissals`|
|5|`downloads.cleared`|
|6|`skipped_segments` (`naming-and-parts.md`)|
|7|`videos.fingerprint`, `duplicate_dismissals`|

The v2 step rewrites rows through today's columns, so it adds the fingerprint column first
(`_add_fingerprint_column`, idempotent).

One-off imports from earlier tools:

- `import_json_log` migrates a `.optimiselib.json` log once, renaming it `.migrated`.

## Old names (the rename from vidlib)

|Old|New|Handled by|
|---|---|---|
|`.vidlib.db` (+ `-wal`/`-shm`), `.optimiselib.db`|`.clipvault.db`|`adopt_legacy_db`, in `LibraryDB.open`|
|`.vidlib-cache/`|`.clipvault-cache/`|`adopt_legacy_cache`, in `LibraryDB.open`|
|`.vidlib-ignore`|`.clipvault-ignore`|Both honoured everywhere (`is_ignored`)|
|`.name.vidlib-partial`|`.name.clipvault-partial`|`downloads.remove_old_partials` (under the lock) and `move_file`|
|`.vidlib.lock`|`.clipvault.lock`|`LibraryLock` takes both (`web.md`)|
|`VIDLIB_GPU`, `VIDLIB_LIBRARY`|`CLIPVAULT_*`|`cli.env_setting`: the old name still works, with a warning|

- ⚠️ A rename happens only when the new name doesn't exist; with both present the old one is
  left alone (`legacy_db_conflict`, a warning from `_run_library`). Nothing is merged or
  overwritten.
- ⚠️ A dry run (`-n`, in-memory) reads an old-named database where it is and renames nothing.
- Ignore markers are put in the library by hand, so the old name never stops working; new
  documentation says `.clipvault-ignore`.

## Walking the library

`library_files`, `all_videos` and `find_folder` prune:

- **`_incoming/`** (`INCOMING_DIR`), where downloads and merges are written. ⚠️ `sync_library`
  records any unknown file in a subfolder as already sorted, so a half-downloaded file there
  would never be encoded.
- **Any folder holding `.clipvault-ignore` or `.vidlib-ignore`** (`IGNORE_FILE`, `OLD_IGNORE_FILE`, `is_ignored`): the user's way to keep files out of
  the library. `sync_library` drops rows inside such a folder, and rows whose file turns up in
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
