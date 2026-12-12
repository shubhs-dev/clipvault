# clipvault: downloads (`fetcher.py`, `downloads.py`)

## `fetcher.py`: yt-dlp (+ aria2c) jobs

Runs jobs on their own threads and reports only through callbacks (`on_start`, `on_line` with a
parsed `Progress`, `on_done`), never printing.

- Every job writes into its own folder, so the finished file is whatever non-partial file is
  left there: no guessing yt-dlp's extension or the title an unnamed download gets.
- aria2c gets `--summary-interval=1 --show-console-readout=false`, after yt-dlp's own options so
  they win. Its live readout is buffered until exit when writing into a pipe (0% then 100%);
  the per-second summary line is flushed and parsed, its banner lines dropped (`_SUMMARY_NOISE`).
- yt-dlp starts with `detached_kwargs()` and is cancelled with `tooling.terminate_tree()`.
  ⚠️ aria2c is yt-dlp's child and inherits the pipe: terminating yt-dlp alone leaves aria2c
  downloading and the job "running" until it finishes.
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
 (bulk paste: waiting for a name                     failed / cancelled
  while its title is fetched)
```

- Jobs run in `<target>/_incoming/<id>/`. In library mode a finished file moves straight into the
  root (`imported`); in download-only mode (`-X DIR`) into DIR (`downloaded`) until
  `import_waiting()` moves it.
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
  pipeline (`pipeline.md`, `PipelineStatus`).
- **Retrying.** `retry` (one row, failed or cancelled) and `retry_failed` (every failed row,
  `POST /api/downloads/retry-failed`, the Failed tab's Retry all) put rows back at the end of the
  queue with `retries` reset to 0.
- **Auto retry** (`auto_retry`, the In progress tab's switch; `"download_auto_retry"` in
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
  in the waiting line (`_waiting_line`: queued, in the engine, not waiting out a retry delay;
  anything else is a 409), renumbers that line from its lowest position and calls
  `Engine.reorder`, so the next free slot takes the new head. A running download has no place
  to move: an interrupted one resumes first after a restart, wherever its position.
  `POST /api/downloads` with `to_top` (the Add form's "Add to top of queue") is `add` then
  `move(id, "top")` under the same lock; one that gets a free slot at once just starts. A
  bulk-pasted link takes its place when it's named, at the end.

## How many at once (`pacing.py`), and the speed cap

The owner chose this over a startup speed test: the count adapts from the downloads' own total
speed. `Pacer` holds no clock and does no I/O, so its tests run on a fake clock; a daemon thread
in `DownloadManager` (`pace_tick`, once a second) feeds it the summed `rate` of the
`downloading` rows and sets `engine.slots` to its `count`.

|Rule|Value (constants in `pacing.py`)|
|---|---|
|Total speed|sum over running downloads, averaged over `WINDOW` (30 s)|
|Start|`START` (2), or `-j` if lower; `-j` (default 4) is the ceiling, 1 the floor|
|Probe up|downloads waiting, every slot busy, below the ceiling, a full window at this count: +1|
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
