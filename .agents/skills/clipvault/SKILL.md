---
name: clipvault
description: Design notes, conventions and gotchas for clipvault, the owner's video library app (download, encode, tag, sort, browse, review, merge). Load this when changing clipvault's pipeline, library database, downloads, web page, naming or parts logic, library or review screens, locks, or the `.vidlib-ignore` marker it still honours.
---

# clipvault

Repo-wide rules (commands, CI, types, tests, layout, the toolbox dependency, git workflow) are in
the root `AGENTS.md`. This skill holds the design decisions behind the code: read the reference
file for the area you're changing before you change it.

## Reference files — read on demand, not upfront

|File|Read it when|
|---|---|
|**`reference/gotchas.md`**|**Before touching the library disk, file moves, locks, subprocesses or file-name handling.** Numbered landmines|
|`reference/pipeline.md`|The shape (one process, localhost), the encode/sort loop, filename tags, encoder choice, bit depth, subtitles, `-A`, queries, `PipelineStatus`, encoding in the Mac download folder while the disk is away|
|`reference/db.md`|`.clipvault.db` and where it lives (disk or Mac, `store.py`), a Mac-mode library's backup on its disk and settling which copy to keep (`backup.py`, `reconcile.py`): match keys, schema versions and migrations, `sync_library`, `_incoming/`, ignore markers (including the old `.vidlib-ignore`)|
|`reference/naming-and-parts.md`|Turning a page title into `People - Title - Collection`; finding and merging parts|
|`reference/downloads.md`|`fetcher.py` (yt-dlp + aria2c), `downloads.py` (the queue, `move_file`, the Mac download folder while the disk is away) and `pacing.py` (how many at once, the speed cap)|
|`reference/web.md`|`server.py` (FastAPI, Host/Origin/JSON checks, SSE, port fallback), the login (`auth.py`, `config.py`), the built app and its routes, `LibraryLock`|
|`reference/library-review.md`|The Library and Review tabs, edits waiting for the disk (`pending.py`), thumbnails and filmstrips (`index.py`), content fingerprints|

## The 30-second model

```
clipvault <library>  ──► clipvault/cli.py:main()    argparse; docstring = --help
   main thread:   encode/sort pipeline (HandBrake via toolboxcli._common.handbrake)
   web thread:     uvicorn + FastAPI on 127.0.0.1 (server.py; serves data/app/, the built React app), behind a login
                   (auth.py); handlers in its thread pool; Server-Sent Events
   worker threads: yt-dlp (+ aria2c) downloads (fetcher.py, downloads.py)
   one SQLite file per library (db.py): .clipvault.db in the library root, or with lock and cache
                   in the library's folder on the Mac (store.py; config.json says which),
                   backed up to the disk from the main thread (backup.py)
   merges: python -m toolboxcli.concatvid.cli          (never imported)
```

clipvault began as `vidlib` inside the toolbox repo. Of the old names only `.vidlib-ignore`
remains (`reference/db.md`).

## Non-negotiables

- **Trash, never delete.** Removal goes through `toolboxcli._common.trash.move_to_trash`.
- **The library disk can vanish.** Never create a missing target's parents; don't sync a missing
  root (gotchas §1).
- **One lock per library.** `LibraryLock` holds the library's lock file (`.clipvault.lock`, or
  `clipvault.lock` in its Mac folder) for every run that writes (`reference/web.md`).
- **A Mac-mode library's disk is a full backup.** Its `.clipvault.db` is trusted only while its
  `copy_token` is the one this Mac wrote; anything else is a conflict the owner settles, one
  copy to the Trash, never merged (gotchas §19).
- **A Mac-mode library's downloads while its disk is away** go to its own download folder on the
  Mac (inside the user's home, set from the page), or wait (`HOLD_DISK_AWAY`): never to a
  disk that isn't `present`, and into the library only by the owner's "Move into library".
- **A pending edit is never dropped silently** (`pending.py`): whatever would drop one names it in
  the request, or is refused with it listed.
- **A Mac-mode library touches only its own disk.** Paths to the database, lock and cache come
  from its `LibraryStore`, never `root / ...`; its files only while `disk_ready()` (gotchas §18).
- **The page asks the server.** The app holds no naming logic; the Host/Origin/JSON checks in
  `server.py` stay (`reference/web.md`).
- **The login applies everywhere, localhost included.** Behind `tailscale serve` every request
  comes from 127.0.0.1; never trust the peer address (gotchas §13).
- **The module docstring of `cli.py` is `--help`.** Keep it accurate; every flag has a short and a
  long form.
- **Configurable paths follow flag → env var → default** (`CLIPVAULT_GPU`, `CLIPVAULT_LIBRARY`;
  the config and data folders, `CLIPVAULT_CONFIG_DIR` and `CLIPVAULT_DATA_DIR`, have no flag:
  every run on a library has to find the same ones; a Mac-mode library's download folder has
  neither: it's per library, written by the page into config.json, `reference/downloads.md`).
- **Package data through `importlib.resources`,** never `__file__`.
- **Toolbox changes need a pin bump** (root `AGENTS.md`).
