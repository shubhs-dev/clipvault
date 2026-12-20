# Gotchas — read before touching the library disk, file moves, locks or subprocesses

Ordered roughly by blast radius: losing user files first. Sections are never renumbered (other
docs cite `§N`); add new ones at the end.

## 1. The library disk can be unplugged at any time

- Nothing may create a missing target's parents: a stray folder at the mount point makes macOS
  mount the real disk under another name ("Name 1"). Downloads and merges create only
  `_incoming/` and their own folder, never with `parents=True`, so a missing target fails the job.
  The one folder made with parents is a library's Mac download folder (inside the user's home,
  on the Mac's own disk, §21).
  ⚠️ `_finish` (`root / trip`) and the thumbnail cache (`.clipvault-cache/thumbs/` in disk
  mode) do use `parents=True` and rely on the root check below having just passed.
- The loop checks `store.disk_state()` before each poll and doesn't sync a missing root, which
  would otherwise mark every video `missing`. The indexer skips a pass while the disk is gone.
→ `pipeline.md`, `db.md`

## 2. A name match isn't always the same video

Duplicate detection by match key would let an "upgrade" trash an unrelated video with the same
name: `resolve_duplicate` parks it instead when the fingerprints say the pictures differ
(`core.DIFFERENT`). And `review` is in `DONE_STATUSES`: a `downgrade` kept from Review before any
encode must lose its row, or the pipeline files the raw source unencoded. → `library-review.md`

## 3. Every library walk must prune `_incoming/` and ignored folders

`sync_library` records any unknown file in a subfolder as already compressed, so a
half-downloaded file (or an unverified merge) walked into would never be encoded. Same for
folders holding `.clipvault-ignore` or the older `.vidlib-ignore`. → `db.md`

## 4. Hand renames are matched by size + mtime

Every pipeline write goes through `record()`, which re-reads both from disk, and a sync refreshes
them when a disk copy rounds mtimes (HFS+ whole seconds, exFAT 10 ms). A stale value breaks the
next rename match and the file is re-encoded as new. → `db.md`

## 5. Obsolete: the second lock file

Obsolete: the old vidlib's `.vidlib.lock` is no longer taken; `LibraryLock` holds `.clipvault.lock` only.

## 6. Obsolete: renaming old-named files on open

Obsolete: `.vidlib.db` and `.vidlib-cache/` are no longer renamed; `LibraryDB.open` uses `.clipvault.db` only.

## 7. ffmpeg's concat demuxer exits 0 on a bad part

Merges run toolbox's `concatvid`, which trashes the parts only after checking the output's
duration against the sum of the parts'. Never trust the exit code alone before removing inputs.
→ `naming-and-parts.md`

## 8. Detached children don't see Ctrl+C, and their children survive them

Children started with `detached_kwargs()` must be terminated by the caller on
`KeyboardInterrupt`. Terminating yt-dlp alone leaves aria2c (its child) downloading: use
`terminate_tree()`. A download thread (non-daemon) waiting on a slow child blocks interpreter exit, so shutdown
waits are bounded (`STOP_GRACE`). → `downloads.md`

## 9. VideoToolbox's quality scale is inverted

0–100, higher is better. clipvault remaps the presets' CQ 25; passed straight through it gives
near-worst quality. → `pipeline.md`

## 10. HandBrake presets live in toolbox, and `AudioBitrate: 0` is not "auto"

The bundled presets are toolbox package data (`toolboxcli/compressvid/data/handbrake-presets/`),
found through `_common/handbrake.py`; changing one means a toolbox change and a pin bump. In a
preset `AudioBitrate: 0` yields roughly 30 kbps AAC on real content, so the presets set an
explicit 160. Test audio changes with `anoisesrc`, never `sine`.

## 11. Toolbox is a pinned dependency

`shubhs-toolbox` comes from git at one commit (`pyproject.toml`, `uv.lock`). Its `_common`
modules and `concatvid` are an API clipvault relies on: a breaking change there needs the pin
bumped in the same sitting. → root `AGENTS.md`

## 12. `__file__` points into site-packages once installed

The built app (`data/app/*`) is package data: read it with `importlib.resources.files(...)` and keep
it in `[tool.setuptools.package-data]`.

## 13. Behind `tailscale serve`, every request comes from 127.0.0.1

`tailscale serve` forwards the tailnet's HTTPS to `127.0.0.1:8642`, so the peer address is
always the Mac and `X-Forwarded-*` is whatever the client (or anything local) wrote. Never skip
the login for "local" requests, never key anything on `request.client` or `X-Forwarded-For`,
and keep uvicorn's `proxy_headers=False`. ⚠️ Not even the Host says "on the Mac": `tailscale
serve` routes by the TLS name and passes on whatever Host the client wrote, `localhost:8642`
included. `is_local` (Open vs Download, behind the login) is a localhost Host **and** none of
the forwarding headers `tailscale serve` always sets (`X-Forwarded-Host`/`-For`): a client can
forge their presence, never their absence. → `web.md`

## 14. Tests never touch the real config folder

The password and sessions live in `~/Library/Application Support/clipvault`. An autouse
fixture points `CLIPVAULT_CONFIG_DIR` into each test's tmp dir; a subprocess run inherits it
through `sandbox_env`. Code that resolves the folder must go through `config.config_dir()`.
→ `web.md`

## 15. The wheel holds only what `pnpm run build` made

`data/app/` is git-ignored, so `uv build` or an editable install from a fresh checkout has no
app: the server answers 503 on `/` and warns. The release workflow builds the frontend first and
fails when the wheel lacks `clipvault/data/app/index.html`; keep `data/app/*` and
`data/app/assets/*` in `[tool.setuptools.package-data]`, or the wheel silently ships without it.
Tests never need the build (`built_app` fixture). → `web.md`

## 16. `uv tool install` from a wheel ignores `uv.lock`

A release install resolves dependencies from the wheel's metadata, not the lock, so the toolbox
commit is pinned in `pyproject.toml` (`shubhs-toolbox @ git+…@<sha>`) and the machine needs git.
`clipvault -u` is lowercase because `-U` is `--unnamed`. → root `AGENTS.md` ("Releases")

## 17. The engine's picker runs under the engine's lock

`fetcher.Engine` asks its `picker` (the download manager's `_pick`) which waiting job starts,
holding its own lock. The picker must never take `DownloadManager.lock`: the manager calls into
the engine while holding its lock, so that would deadlock. It reads `_plan`, a frozen
`lanes.Plan` the manager swaps whole after each change (`_replan`), and site keys from the
jobs' URLs. Anything new the picker needs goes into the plan. → `downloads.md`

## 18. With the database on the Mac, the disk at the root may not be this library's

In Mac mode the database stays put while disks come and go, so whatever is mounted at the root's
path could be another library (or a fresh disk with the same name). Syncing against it would
mark every video missing and record its files as this library's; a rename, trash or download
would change another library. So every read or write of the library's files waits for
`LibraryStore.disk_ready()`: the root there **and** its `.clipvault-id` equal to the configured
ID (the pipeline loop, the indexer, `Library` actions, downloads' `Job.blocked` and imports).
Never build a database, lock or cache path from `root / ...`: take it from the store.
→ `db.md`

## 19. A Mac-mode library's disk carries a second copy of its database

The disk's `.clipvault.db` is the Mac's backup only while nothing else writes it. Anything that
opens it to work on (disk mode, any Mac) must stamp a new `copy_token` (`LibraryDB.open` does),
and anything that copies a database onto the Mac must record what it copied
(`backup.copy_into_mac`), or the next reconcile can't tell "in step" from "changed elsewhere".
Whatever can't be vouched for is a conflict, never "in step": backing up over a copy changed
elsewhere would silently lose that work. When they disagree, one copy goes to the Trash on the
owner's pick; the two are never merged.

- ⚠️ Never rename a database over another while a `-wal` with frames sits beside the target:
  SQLite would replay it against the new file. Write the copy in rollback-journal mode, remove
  only empty sidecars, refuse the rest (`_clear_sidecars`).
- ⚠️ Reading the disk's copy read-only still makes `-wal`/`-shm` files for a WAL database:
  open it `immutable=1` unless a sidecar holds data (`backup._connect_ro`).
- ⚠️ Swapping the Mac's file under a running clipvault closes every connection first, under
  the download manager's lock, with the downloads stopped (`Keeper.reopen`); a connection
  reopened on a missing file must fail (`mode=rw`), never create an empty library.
→ `db.md`

## 20. A download id names one row in one copy of the database

Job folders are `_incoming/<id>/`, and a finished job's result is whatever non-partial file is
in its folder. Two copies of a Mac-mode library's database (§19) can each make a download
with the same id, so after one is kept an id can point at a folder holding the other's
partial or finished file: imported under the wrong name, or resumed into the wrong video.
Every job folder carries a `.clipvault-job` marker (url_key + the row's `token`), checked
before every start and resume: another download's folder goes to the Trash first, never
taken. Keeping the disk's copy trashes the dropped downloads' folders too. An unmarked folder
predates markers and is adopted. → `downloads.md`, `db.md`

## 21. A job's folder is chosen when it starts, and downloads from a Mac folder never move themselves

A download's `_incoming/<id>/` is under the library root only while the disk is `present` at
its start; away, it's under the library's Mac download folder (`DownloadManager._place`). A job
keeps its base for life: a root job whose disk then goes fails rather than starting over in the
Mac folder (its partial stays; the hold takes over, `downloads.md`), and a Mac-folder job
carries on there after the disk returns. Its finished file waits there (`downloaded`) until
"Move into library": moving it unasked would write to a disk that may be another library's
(§18) with no one watching. The download folder must stay clear of the library, the Mac data
folder and every other library's folder, because job folders and their markers (§20) are keyed
by download id alone. → `downloads.md`

## 22. Everything that holds a `LibraryStore` must follow a switch

A `LibraryStore` is frozen: where the database, lock and cache are. A running clipvault can
move its database between the disk and the Mac (`Keeper.request_switch`, `db.md`), so anything
that keeps one (the download manager, `Library`, the `Indexer`, the keeper, the run's
`LibraryLock`, the pipeline loop) must take the new one: web_ui's `on_store` hook does it under
the manager's lock before the queue is released, and `cli.run` reads `keeper.store` each poll.
A new holder that keeps its own copy goes on working on the old place: writing previews into a
trashed Mac folder, or judging the disk by the wrong mode (§18). Read it from a holder that
follows, or add it to the hook. → `db.md`

## 23. An encode on the Mac judges only what the database knows

While the disk is away the library's files aren't there to probe or compare, so a download
encoded in the Mac folder (`cli.encode_away`) is checked against the database's rows alone
(`away.likely_downgrade`): a clear downgrade is skipped, anything less certain is encoded.
Filing, the duplicate verdict and `_review/` stay with the pipeline, once the download is moved
in as `compressed` with the encode's facts (`_move_in_encoded`). Don't sort or park from the
Mac side: the verdict needs the real files, and a wrong one moves or trashes work with no one
watching. A download mid-encode is never moved in (`import_waiting` reports it), and an
encode's partial output is hidden beside its source so the folder never shows half a file.
→ `pipeline.md`
