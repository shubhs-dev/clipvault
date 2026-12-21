# clipvault: shape and the encode/sort pipeline

## Shape (decided; don't re-litigate)

One long-running process on the owner's Mac, started in a terminal (no launchd service), next to a library on an external disk: the
encode pipeline on the main thread, a web page on `127.0.0.1` (FastAPI, uvicorn in a thread) with
Downloads, Library and Review tabs, and yt-dlp worker threads.

|Decision|Why|
|---|---|
|One process|The page reads pipeline state in memory: no IPC, no second daemon|
|Listens on `127.0.0.1` only, behind a login|Other devices reach it through `tailscale serve` (HTTPS, the Mac's ts.net name); there's no plain-HTTP LAN address. The login applies on the Mac too, and the Host/Origin/JSON checks in `server.py` keep other websites out; don't loosen them (`web.md`)|
|Few dependencies|FastAPI + uvicorn with Server-Sent Events, a React app built by Vite into `data/app/` (no Node at run time: releases carry the build); the Python dependencies are `rich`, `fastapi`, `uvicorn` and `shubhs-toolbox`. The page holds no naming logic; it asks the server|
|Downloads staged in `_incoming/`|Every library walk prunes it (`db.md`). A Mac-mode library's downloads made while its disk is away wait in its Mac download folder, imported later from the page (`downloads.md`)|
|The disk can be unplugged any time|⚠️ Nothing may create a missing target's parents, and the loop doesn't sync a missing root (gotchas §1)|
|No `urls.txt` batch download, no TUI|Bulk paste on the page covers both|

## clipvault, not toolbox's compressvid + sortmedia

clipvault does what those two toolbox commands do but doesn't compose them: compressvid takes one preset per run
and writes to a `compressed/` subfolder, while clipvault needs a per-file preset (`-p`/`-q`, 1080p
and 720p) and an in-place result; and sortmedia's last-whitespace-token rule breaks once a
` [1080p]` suffix exists (every file would sort into `[1080p]`). clipvault splits on `" - "` and
files by the last **field**, so multi-word trip names work. Both scripts stay the right tools by
hand; don't "unify" them.

## Filename tags (`core.apply_tags`)

clipvault owns the resolution and bit-depth tokens in a name's trailing `[...]` group: it
*replaces* a `^\d{3,4}[pi]$` or `^(8|10|12)bit$` token rather than appending a second, and every
other token survives in order (`[Restored HDR 720p]` → `[Restored HDR 1080p 10bit]`), so an
externally upscaled file retags itself on the way back through.

- 8-bit carries no token: it's the norm, and tagging every file would be noise.
- The tag describes the *finished* file, re-derived from a probe after the encode: when a
  transcode is discarded for being larger, the tag reverts to the original's real depth.
- A final `" - Sub"` field is `addsub -u`'s marker, not a trip name; without that guard those
  files sort into a folder called `Sub`.

## Subtitles (`core.match_subtitles`)

Per subtitle (`core._subtitle_candidates`, public as `subtitle_candidates` for the CLI warning),
the first rule that finds any video wins: (1) the duplicate-detection match key; (2) the same
base name; (3) the video's title appears in the subtitle's name as whole words, ignoring case
and punctuation, the longer of two nested titles winning; (4) the video's first `" - "` field
appears in the subtitle's name. Rule 4 is last because in a People - Title - Collection library
the first field is the people, shared by many videos. `subtitle_base` strips language/flag
suffixes (`.en`, `.pt-BR`, `.forced`) first. Strictly 1:1: never guess; the skip warning names
the candidates.

## "Already done" (`cli.already_done`)

A file is done when the database knows *this exact file* (by path) with a status in
`DONE_STATUSES` (`sorted`, `compressed`, `awaiting_trip`, `skipped`, `review`), never from the
filename's tags. `sync_library()` keeps paths true across hand renames (`db.md`). The one
exception is a forced `-B`: `-B 8` re-encodes a done file above 8-bit, `-B 10` an 8-bit one.
Every pipeline write goes through `record()`, which re-reads size + mtime from disk; skip it and
the next hand rename can't be matched. A dry run opens an in-memory copy of the database, so
its imports and syncs vanish.

## Encoder choice (`core.BACKENDS`)

HandBrake's encoder is picked at runtime, overriding only `-e`/`-q` on the command line so the
bundled presets are never edited. If the preset's own encoder (`vce_h265`) is available it's
used with **no** override.

|Backend|8-bit|10-bit|
|---|---|---|
|`amd`|`vce_h265`|`vce_h265_10bit`|
|`nvidia`|`nvenc_h265`|`nvenc_h265_10bit`|
|`intel`|`qsv_h265`|`qsv_h265_10bit`|
|`apple`|`vt_h265`|`vt_h265_10bit`|
|`cpu`|`x265`|`x265_10bit`|

- Intel QSV is here though `_common/encoders.py` omits it: HandBrake supports it first-class.
- `HandBrakeCLI --help` omits hardware encoders it can't use, so parsing it is a real
  availability signal and no probe encode is needed (unlike `ffmpeg -encoders`).
- ⚠️ VideoToolbox's quality scale is inverted (0–100, higher better) and is remapped: passing the
  presets' CQ 25 straight through would produce near-worst quality.
- An *auto*-selected backend that fails mid-encode retries once on CPU; an explicit `-g` doesn't.

## Bit depth (`-B/--bit-depth`)

On `auto`, a source above 8-bit gets the backend's 10-bit encoder. 8-bit sources are not
upconverted: an 8-bit source through a 10-bit encoder is a Main 10 file with no more real
information. 12-bit sources encode as 10-bit (only `x265_12bit` goes higher, and no hardware
encoder). When the chosen backend has no 10-bit encoder in this HandBrake build, it stays 8-bit
and warns rather than switching hardware.

## Progress display (`BatchDisplay`)

Two `Progress` instances in one `Live`: per-file bars on top, the overall bar beneath. A single
`Progress` lists tasks in creation order, and per-file tasks come and go, so the overall bar
could only sit on top. `transcode()` only calls `progress.update(task_id, completed=pct)`;
`_EncodeProgress` stands in for the Progress it's given and also feeds the overall bar, which
moves the ETA *during* a long encode. ⚠️ Only one `Live` can be active, so `process()` never opens
its own progress display.

## `-A/--adopt FILE...`

Adds videos without encoding them, built on `already_done()` rather than a new status: each file
moves into the root (`move_file`, never overwriting) with a `compressed` row, so the sort-only
path tags, deduplicates and files it. The row is written *before* the move, so a running
clipvault's poll can't take the file as new input (at worst it marks the row missing and finds it
again as compressed). A known file keeps its row via `db.move`. `-A` takes no lock (it only
drops files into the root, like a finished download) and files them itself (`process()` with no
encoder plan, `-F`/`-B` neutralised) only when the lock is free.

## Queries and reports

`-l` (narrowed by `-a/-c/-R/-T/-U`) and `-D` read the database after a `sync_library()`, never
the filesystem, so they see people/collection/tags parsed and matched by the duplicate-detection
rules. A filter alone implies `-l`. `-D` is a report only: it never moves or trashes.

## `PipelineStatus` (`status.py`)

How the pipeline loop (main thread) and the page (server threads) see each other: the loop
reports states, the batch, the current file and each result; the page pauses, stops or resumes,
and clears the recent results (`recent`, the last `RECENT` = 30, in memory only).

- The batch's order is `waiting`: the loop takes `next_file()` each time, not the scan's list,
  so `move(name, to)` (`POST /api/pipeline/move`, `core.MOVES`; a file not waiting is a 409)
  changes which file is encoded next. It lives in memory only: the next scan starts in name
  order again.
- The loop waits between polls with `status.sleep()`, which a resume cuts short.
- Stop now sets `status.cancel`, the Event passed to `transcode(cancel=...)`. A stopped file is
  renamed back from `.processing` and returns `status: "stopped"`, not a failure; the CPU retry
  never follows a stop.
- ⚠️ `on_change` is called *outside* the status lock: it takes the download manager's lock, and
  the manager's `after_change` (KeepAwake) reads the status, so holding both invites a lock-order
  deadlock.
- Before each poll the loop checks `store.disk_state()`: an unplugged disk would otherwise sync
  as "every video missing", and in Mac mode a disk holding another library (or no ID) is waited
  out the same way (`disk_missing`). `recover_interrupted` runs once, at the first poll that
  finds the disk.
- **Encoding while the disk is away** (`cli.encode_away`, `away.py`): with the database on the
  Mac, a disk-away poll with downloads waiting in the Mac download folder
  (`DownloadManager.to_encode`: `downloaded`, `encode == ""`, outside the root, file there)
  runs a batch of them instead of `disk_missing`, after the same gates (`_may_encode`: Pause,
  `-H`, `-L`) and never during a `db_conflict`. The batch is `encoding` with detail `"away"`,
  in queue order (`move` works). Per download (`encode_download`): ffprobe, the fingerprint,
  then `away.likely_downgrade` from the database alone (a copy with no height or length
  recorded, or a fingerprint that says the pictures differ, isn't judged) → `skipped`; else
  `cli.encode` (the step `process` uses: preset, 10-bit, the CPU retry, Stop now) into a hidden
  `.<stem>.mp4.clipvault-encoding` beside it, and `away.keep_smaller`: the smaller encode
  becomes `<stem>.mp4` (never overwriting) and the original goes to the Trash, else the
  original stays. The row (`set_encode`) gets `encoded` and what was measured, for the move in
  (`downloads.md`). A failed encode is `failed` and left as it came; a stopped one goes back to
  `""`. Between files the batch ends if the disk is back; the encode under way finishes first.
- With the database on the Mac, each poll that finds the disk first gives `backup.Keeper` its
  turn (`db.md`): the page's pick between the database's copies (`apply_decision`), then the
  backup when due (`poll`). While the copies disagree the loop waits in `db_conflict` (the
  reason as its detail) and touches nothing; the page's pick wakes it (`status.wake()`, which
  doesn't resume a user's pause).
- With the database on the Mac, `clipvault ROOT` starts without the disk: the page and the
  pipeline (waiting) come up, and `-l` (and filters), `-D` and `-r` answer from the database
  without a sync. `-n`, `-O`, `-A`, `-s` and `-I` stop (`_need_disk`). In disk mode a missing
  root stops every run.
- `_finish` results carry the file's final root-relative `path`; `on_settled` hands it to
  `DownloadManager.video_settled` so an imported download follows its video.
- KeepAwake runs `caffeinate -i -w <pid>` while there's work, on macOS only; `-di` while
  something downloads with `keep_screen_on` set (Settings → Downloads, config.json), which keeps
  the display on too. It's the Mac's own screen, whichever device shows the page.
