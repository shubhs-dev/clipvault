# clipvault: downloads (`fetcher.py`, `downloads.py`)

## `fetcher.py`: yt-dlp (+ aria2c) jobs

Runs jobs on their own threads and reports only through callbacks (`on_start`, `on_line` with a
parsed `Progress`, `on_done`), never printing.

- Every job writes into its own folder, so the finished file is whatever non-partial file is
  left there: no guessing yt-dlp's extension or the title an unnamed download gets. The folder
  is checked before each start (`Job.claim`, `DownloadManager._claim` → `claim_folder`): its
  `.clipvault-job` marker names the download (`job_owner`: url_key + the row's `token`,
  schema 12). Another download's marker → the whole folder goes to the Trash as
  "`<id>` (another download's)", with a warning, and the job starts in a fresh one; a Trash
  that refuses fails the job untouched. No marker (a download from before markers) → adopted:
  a library then had one database, whose ids were never reused. `finished_files` skips the
  marker; the folder goes once nothing else is left in it (gotchas §20).
- aria2c gets `--summary-interval=1 --show-console-readout=false`, after yt-dlp's own options so
  they win. Its live readout is buffered until exit when writing into a pipe (0% then 100%);
  the per-second summary line is flushed and parsed, its banner lines dropped (`_SUMMARY_NOISE`).
- yt-dlp starts with `detached_kwargs()` and is cancelled with `tooling.terminate_tree()`.
  ⚠️ aria2c is yt-dlp's child and inherits the pipe: terminating yt-dlp alone leaves aria2c
  downloading and the job "running" until it finishes.
- **The owner's options per site** (`ytdlp_options.py`, `"ytdlp_options"` in `config.json`: site →
  the text as typed). They go first on the command line, so where yt-dlp takes the last of two,
  clipvault's own win. They also apply to title fetches, cover a site's subdomains (`for_site`), and
  are asked for at each start (`Job.options`), so a retry uses new ones and a running download
  isn't touched. ⚠️ `parse` turns each into `--name[=value]`, so nothing typed can become a link, and
  refuses options that run programs or load code (`--exec`, `--downloader-args`,
  `--config-locations`…), by any beginning of their names too, since yt-dlp takes those: the page is
  open to other devices, and a login mustn't be worth a shell. A new yt-dlp option that does
  either belongs in its lists. `fetcher.check_options` lets yt-dlp itself refuse unknown ones on
  saving, by running it without a link.
- **Slots, not a pool.** `Engine.slots` can change while it runs (a `ThreadPoolExecutor`'s size
  can't): waiting jobs sit in the engine's FIFO, and each gets a non-daemon thread when a slot is
  free. Raising `slots` starts waiting jobs at once; lowering it never stops a running one.
- A job cancelled before it starts still calls `on_done`, at once, without waiting for a slot.
- **Rate limits and restarts.** `Engine.limit` (bytes/s, None = none) is read each time a job's
  yt-dlp starts: aria2c's `--max-download-limit` and yt-dlp's `--limit-rate` (for what yt-dlp
  fetches itself, such as HLS). Neither can change a running download, so `restart_running()`
  terminates each one and starts it again on the same thread and slot (no `on_done`, a second
  `on_start`); it resumes from its `.part`/`.aria2` files. With `keep=N`, only the first N to
  have started (`Job.started`) restart in place; the rest give up their slots and go back to
  the front of the waiting line in start order (`on_requeue`, then a fresh `on_start` when a
  slot frees). A download that finished before the stop took effect is reported as done.
  Title fetches and `-u` stay uncapped.
- Leaving the `Engine` context on an exception cancels everything, so no yt-dlp outlives a
  Ctrl+C. Quitting goes through `Engine.stop()`: terminate, `STOP_GRACE` (3 s), then SIGKILL.
  aria2c's "graceful" shutdown can take long, and Python waits for every non-daemon thread (the
  pool's) before exiting: an unbounded wait hangs clipvault after "Stopped.", and a second Ctrl+C
  prints a traceback from the interpreter's shutdown.
- Title fetches run on daemon threads for the same reason, and every manager callback checks
  `_closing` first: after shutdown the database is closed.

## `downloads.py`: the queue (`DownloadManager`)

Rows in the `downloads` table (schema 3). Statuses:

```
naming ──► queued ──► downloading ──► downloaded ──► imported
 (bulk paste: waiting for a name ▲ │                 failed / cancelled
  while its title is fetched)    │ ▼
                                paused
```

- Jobs run in `<base>/_incoming/<id>/`; the base is chosen when the job starts (`_place`, the
  job's `blocked` hook, so again on each restart) and kept for the download's life:

  |When the job starts|Base|Finished file|
  |---|---|---|
  |its Mac folder already holds its files (marker names it, files inside)|the Mac download folder|`downloaded`, in the folder|
  |it started in the root this run|the root; fails as before if the disk is away (a retry fails again until it's back)|`imported`, in the root|
  |the disk is `present`|the root|`imported`|
  |the disk is away, the library has a Mac download folder|the folder (made with parents)|`downloaded`|
  |away, no folder|nothing: the job fails with `disk_problem`; normally never reached: `HOLD_DISK_AWAY`|—|

  `import_waiting()` ("Move into library", `POST /api/downloads/import`) moves `downloaded` files
  into the root with their sidecars (below), with the disk back (`ValueError`, so 409, while away). Nothing moves by itself
  when the disk returns. A restart finds a Mac-folder job by its marker; a download whose partial
  files are on an away disk starts afresh in the Mac folder (the root's `_incoming/<id>/` is left
  alone). The library root's `_incoming/` is `DownloadManager.staging`; `target` is where a
  download started now would be saved (the Mac folder while away and set, else the root).
  A download with `encode == "encoded"` (encoded in the Mac folder while away, schema 13) moves
  in through `_move_in_encoded`: its library row is written first as `compressed`, with the
  encode's `source_height`, `original_size`, `backend` and `fingerprint` (the rule `-A` follows,
  `cli.adopt`), so the pipeline files it without encoding it again; a failed move puts the row
  back. One still `encoding` (the disk came back during it) stays, reported in the problems.
  The pipeline finds what to encode with `to_encode()` and records each step with
  `set_encode()` (`pipeline.md`); a restart turns a row left `encoding` back to `""`.
- **Sidecars of a Mac-folder download** (subtitles, thumbnails yt-dlp left): `_deliver` moves
  only the video into the Mac folder and leaves the rest in the job folder
  `<folder>/_incoming/<id>/` with its marker, so the grouping needs no row field. `_import` takes
  them along when the marker names the download (`job_owner`), never overwriting (`move_file`):
  one that clashes stays, its reason is returned in `import_waiting`'s problems and noted in the
  row's `error`; the video's move alone decides `imported`. The folder goes when only its marker
  is left. A download with no sidecars has no job folder after delivery; one delivered before
  this had its sidecars moved into the Mac folder beside the video, and they stay there.
- **The Mac download folder** is `"downloads"` in the library's `"libraries"` entry in
  `config.json` (`store.set_download_folder`/`download_folder`; `DownloadManager.set_download_folder`
  also releases held downloads). It has no flag or environment variable: the page writes it
  per library (a flag or one variable can't name two libraries' folders), and a flag would
  fight the page's value. Validation (`check_download_folder`): absolute (`~/` allowed), inside
  the user's home and not the home itself, not inside or around the library root, the Mac data
  folder or the config folder, not overlapping another library's folder (two libraries'
  `_incoming/<id>/` would collide, and the marker would trash one's partials), not a file.
  Re-checked on every read (a hand-edited value is a `StoreError`). Only Mac-mode libraries
  have one (the value survives a switch back to disk mode, unused). A live switch calls
  `set_store`, which re-reads it (none in disk mode) and re-checks the hold. Files already
  waiting there stay importable: each row has its file's path.
- **Away without a folder** (`HOLD_DISK_AWAY`, `"disk_away"`): `disk_seen(state)`, called by the
  pipeline loop each poll (`cli.run`'s `on_disk`) and at `start()`, holds the queue (`hold`) when
  the library keeps its database on the Mac, its disk isn't `present` and there's no folder, and
  releases it when either changes. Disk-mode libraries never hold for this. A running root
  download is stopped by the hold (its partial stays in the root, resumed there when the disk is
  back). `State` carries `library_disk` (`store.DiskState`), `download_folder`, `target` and
  `hold`; waiting files are the `downloaded` rows.
- **`move_file` never overwrites:** a clash leaves the file where it is, `downloaded` with the
  reason in `error`. Across disks it copies to a hidden `.name.clipvault-partial`, checks the size,
  then renames and removes the source.
- It has its own `LibraryDB(shared=True)` connection, used only under its lock, alongside the
  pipeline's on the main thread (WAL).
- On shutdown the running rows keep `downloading` (`_closing` stops `_on_done` from marking them
  cancelled) and `start()` requeues them.
- **Clearing** or removing a download that got somewhere (`downloaded`/`imported`) only sets
  `cleared` (schema 5). It stays on record so `seen()` can say "already downloaded on …, now
  at …" when the same video's link is pasted again: a warning, never a block.
- **Links are compared by `url_key`:** YouTube by video id across hosts and parameters,
  anything else without its fragment and trailing slash. The in-queue duplicate check uses it
  too. `seen()` and `active()` are one link's slice of `known(urls)`, which answers many links
  in one pass over the downloads (the extension's listing-page check, `web.md`).
- An imported download follows its video: `video_settled` gets the final path from the
  pipeline (`pipeline.md`, `PipelineStatus`) and moves every row that pointed at the old one
  (`LibraryDB.follow_downloads`). ⚠️ That includes cleared rows: a download is often cleared
  before its encode is filed.
- `seen()` says where the video is by `_video_now`: the recorded path, else the video it was
  merged into (the `merged` event), else a copy with its match key (one that replaced it). With
  the disk away it takes the database's word. A file still in the root has a `stage` (`waiting`,
  `encoding`) and isn't `present`; only a video found nowhere reads as gone.
- **Retrying.** `retry` (one row, failed or cancelled) and `retry_failed` (every failed row,
  `POST /api/downloads/retry-failed`, the Failed tab's Retry all) put rows back at the end of the
  queue with `retries` reset to 0.
- **Pausing** (`pause`, `pause_all`; `POST /api/downloads/{id}/pause`, `/pause-all`, and the
  `resume` routes). A queued or running download leaves the engine and its partial files stay
  in its job folder: a waiting one (or one waiting out a retry delay) is `paused` at once; a
  running one is cancelled with its id in `pausing`, and `_on_done` makes it `paused` instead
  of `cancelled` (the row carries `pausing` until then). `paused` isn't in `ACTIVE`, so it
  holds no KeepAwake, and `start()` leaves it paused across restarts; quitting while one is
  `pausing` saves it `paused`. Resuming submits it with `keep_place` and reorders the engine's
  line by `position`: it rejoins its site's line where it was, and yt-dlp carries on from the
  `.part`. `PENDING` (`ACTIVE` + `paused`) is what still counts as in the queue: the add
  form's duplicate check, `known`/`active` (the extension) and On the way in. A paused row can
  be cancelled, not removed.
- **Holding the queue** (`hold(reason)`, `release(reason)`; reasons `backup.HOLD_CONFLICT`
  while the database's copies disagree, `HOLD_REOPEN` while its connection is reopened
  (`db.md`), and `HOLD_DISK_AWAY`, above). Like pausing everything, without touching the user's pauses: queued downloads
  leave the engine, running ones are cancelled with their ids in `holding` and `_on_done`
  makes them `queued` again, all of them in `held` (rows stay `queued`, so a quit during a
  hold resumes them next time). `_submit` holds anything queued meanwhile (added, resumed,
  retried). When the last reason goes, `release` submits exactly the held ones in `position`
  order. Held rows count as neither busy (KeepAwake) nor waiting; pausing or cancelling one
  works, removing it needs a cancel first. Rows carry `held`, `State.hold` the reasons.
  `settle()` waits for the stopped ones to end (killing them after `STOP_GRACE`); `reload()`
  reads the queue again from a reopened connection, and `_generation` drops title fetches
  started before it.
- **Auto retry** (`auto_retry`, the switch beside the speed limit on the Downloads page; `"download_auto_retry"` in
  `config.json`, written by `POST /api/downloads/auto-retry` and read by `ClipvaultServer` at
  start). A failure in `_on_done` (yt-dlp's exit code, or no video left) goes through
  `_schedule_retry`: the row stays `queued` with its error, outside the engine, in
  `retry_timers` for `retry_delay` (`RETRY_DELAY`, 30 s; tests pass a tiny one), then is
  submitted at the back of the queue. `retries` (schema 8, kept so a restart doesn't reset the
  count) counts these; after `MAX_RETRIES` (5) the row is `failed` for real. A cancel is never
  retried, and cancelling a row waiting out its delay makes it `cancelled`. Turning the switch
  off drops the waiting rows straight into `failed`. Rows carry `retries` and `retry_waiting`;
  `State.auto_retry` has `on`, `max_retries` and `delay`. On shutdown the waiting rows stay
  `queued`, so `start()` runs them at once.
- **The queue's order** is `position` (schema 10): `_submit` puts a download at the end
  (`1 + max`), and `start()` submits the queued rows by `(position, id)`. `move(id, to)`
  (`POST /api/downloads/{id}/move`, `to` one of `core.MOVES`: top, up, down, bottom) moves one
  among its own site's waiting downloads (`_waiting_line`: queued, in the engine, not waiting
  out a retry delay; anything else is a 409): the site's downloads take the same positions in
  the new order, other sites' keep theirs, and `Engine.reorder` follows, so the site's next
  free slot takes the new head (lanes, above). A running download has no place
  to move: an interrupted one resumes first after a restart, wherever its position.
  `POST /api/downloads` with `to_top` (the Add form's "Add to top of queue") is `add` then
  `move(id, "top")` under the same lock (the top of its site's line); one that gets a free
  slot at once just starts. A
  bulk-pasted link takes its place when it's named, at the end.

## Lanes: one per site (`lanes.py`)

A download's site is its URL's host (`lanes.site_key`: lower case, no `www.`/`m.`, YouTube's
hosts one), the same lane the page groups by (`DownloadRow.site`). The owner's choices: order
*within* each site (moves and Add to top act among the site's own waiting downloads), the
lanes decide *across* sites, so no site starves; each site's learnt speed is remembered; at
most 3 at once per site (`POST /api/downloads/site-max`, default and per-site exceptions,
`"download_site_max"`/`"download_site_maxes"` in `config.json`): the default in Settings, a
site's own beside its group on the Downloads page (Settings lists the exceptions too).

|Rule|Value (constants in `lanes.py`)|
|---|---|
|Per-download speed|each tick, the mean `rate` of the site's running downloads, smoothed (`ALPHA` 0.1)|
|The line's capacity|`peak`: the best total speed, fading by `PEAK_DECAY` (0.998) a second|
|Site-limited sample|the line's spare room (`peak` − total) ≥ one of the site's downloads' speed|
|Class|after `CLASSIFY_AFTER` (20) samples: `site` when the smoothed score > 0.7, `line` when < 0.3 (hysteresis); `unknown` before, treated as `line`|
|Slots|`line_slots` = the Pacer's count for line/unknown lanes; `site_slots` = `-j` more for site-limited lanes (0 under a cap), which may also take free line slots; at most the site's max each|
|Who starts|the lane with the fewest running, then the queue's order (a requeued download resumes first); inside a lane, `position`|

- `pace_tick` feeds `Lanes.tick` every running download's rate by site, and the Pacer only the
  line-limited ones (total, count and waiting): a throttled site's downloads hardly load the
  line and would blur its probes. Then `_replan` swaps the engine's `Plan` and wakes it.
- The engine asks `_pick` (its `picker`) instead of counting `slots` (gotchas §17).
- Learnt speeds are saved every `SAVE_SPEEDS_EVERY` (60) ticks and when a class changes, in
  `site_speeds` (schema 11, `*` = the line's peak); `__post_init__` loads them, so a known
  throttled site gets its extra slots from the start.
- ⚠️ A lone throttled site with no peak known yet looks line-limited (no spare room is
  measurable): the peak comes from a faster download, then is remembered.
- The page: `State.pace.sites` (`{site, running, waiting, speed, class, max}` for sites with
  downloads running or waiting), `site_max`, `site_maxes`. The In progress tab shows one
  collapsible group per site with that line, a "held back by the site" badge for `site`, and
  the site's at-once select.

## How many at once (`pacing.py`), and the speed cap

The owner chose this over a startup speed test: the count adapts from the downloads' own total
speed. `Pacer` holds no clock and does no I/O, so its tests run on a fake clock; a daemon thread
in `DownloadManager` (`pace_tick`, once a second) feeds it the summed `rate` of the
line-limited `downloading` rows (lanes, above) and its `count` becomes the plan's line slots.

|Rule|Value (constants in `pacing.py`)|
|---|---|
|Total speed|sum over running downloads, averaged over `WINDOW` (30 s)|
|Start|`START` (2), or `-j` if lower; `-j` (default 4) is the ceiling, 1 the floor|
|Probe up|line-limited downloads waiting, every line slot busy, below the ceiling, a full window at this count: +1|
|Keep|the next window's average ≥ the one before + `GAIN` (15%); else −1 and `HOLD` (5 min)|
|A download ends|history cleared, a probe in progress dropped (its slot given back, no hold)|
|Under a cap|count = floor(cap / `PER_DOWNLOAD` (2 MB/s)), within 1..ceiling; no probing; each download gets cap / count|

- The cap is MB/s, decimal (10⁶), the page's unit. `-m/--limit` sets it for the run (0 = none);
  otherwise it's `"download_limit_mbps"` in `config.json`, written by `POST /api/downloads/limit`.
  `State.pace` carries `count`, `ceiling`, `mode` (`auto`/`limited`), `speed` (bytes/s, the
  30 s average) and `limit_mbps`.
- `set_limit` restarts every running download (`restart_running`), clearing the cap included;
  clearing it adapts again from the current count. Setting the same cap again does nothing.
- ⚠️ A cap is the one thing that stops running downloads: restarting all of them under a cap
  whose count is lower would run them at count × share, over the cap. So the ones beyond the
  count, the last to start, go back to the front of the queue (rows `queued` again, partial
  files kept) and resume as slots free. The route answers `{restarted, requeued}`.
- Otherwise a lower count (a probe stepping back) never stops a download: the rows over it keep
  `downloading`, and waiting ones stay `queued` (so KeepAwake holds) until a slot frees.
- Lock order: `DownloadManager.lock` → the engine's lock. The engine never calls back while holding
  its own.
