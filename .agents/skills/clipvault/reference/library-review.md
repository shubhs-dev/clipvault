# clipvault: Library and Review tabs, thumbnails, fingerprints

## Library tab (`library.py`)

- **⚠️ Path safety:** every action takes a root-relative path and first checks the *database*
  knows it (`_known`), so a crafted path (`../x`) can never reach a file outside the library.
  Download (`Library.file`) also refuses any path with `..` or an absolute one before that.
- **While the disk is away** (any `disk_state()` but `present`): lists, search, filters,
  duplicates, parts, the Review list and a video's details come from the database (a Review
  item's ffprobe facts are `None`: nothing on the disk is read, and never a *foreign* disk's
  file at the same path). Thumbnails and filmstrips (`_cached_image`) are looked up in the cache
  by the row's recorded `size` + `mtime`, since the file can't be stat'ed; a preview never made
  answers 404 (nothing is generated away). What needs a file (Play/Download, Show in Finder,
  frames, compare) raises `DiskAway` (a `LibraryError`, so 409; `/api/library/download`
  and `/api/frame` map it to 409 too, their other `LibraryError`s are 404). In Mac mode rename,
  trash, merges and Review decisions go on the pending list (below), and "Keep all"/dismiss/restore,
  which only write the database, work. In disk mode the database is on the missing disk, so all
  of them raise `DiskAway`.
- **Identity:** a video's `id` (the `videos` row id) is its identity across the API. Every video
  answer carries it and every route that takes a `path` also takes an `id` (`Library.resolve`;
  the old page sends paths). `db.move` updates the row in place, so a rename or a hand move
  keeps the id, and with it the dismissed duplicate and part sets.
- **Play / Download / Show in Finder:** Open and Reveal run `open` on the Mac, so the server
  refuses them unless the request is the Mac's own (`is_local`: a `localhost`/`127.0.0.1` Host
  and no proxy's forwarding headers — gotchas §13; a phone would start the video on the Mac's
  screen). Anywhere else Play becomes Download: `GET /api/library/download` streams the
  file with HTTP Range (`FileResponse`, `inline`), so a browser plays what it can and seeks;
  HEVC in MKV mostly won't play, and is saved instead. The page learns which from `/api/me`'s
  `local` and hides Show in Finder off the Mac. This only *chooses*; it's behind the login.
- **Video details** (`/api/library/video`) carry `link`, what the video was downloaded from: the
  latest imported `downloads` row at its path, cleared rows included (`db.link_of`); '' for a
  file clipvault didn't download, and for a merged one. ffprobe's facts are `/api/library/media`,
  asked for apart so the dialog never waits for the disk. In the dialog a person, the collection,
  the resolution and a tag set that filter and close it, as in the list.
- **Filters:** a person or collection picked from the page's lists matches *exactly*
  (`person`, `collection`; `db.search` with `people`/`exact_collection`): picking "Ali"
  mustn't show Alice. Typed and searched for as it stands (the combobox's first item, "Any
  containing …"), it's `person_has`/`collection_has`: every name containing it, for a partial
  name shared by several collections or one the list doesn't have. `person` may be
  several names separated by commas (a name can't hold one: `core.split_people`), and lists the
  videos with all of them, narrowed by `person_has` too; a picked collection wins over a typed
  one. While filters are set each `Facet` also has `matching`, shown as "3 (12)": for a
  collection, the videos every filter but the collection's leaves; for a person, those of the
  current list. Files in Review aren't counted, as the list doesn't show them. The search box (`q`) and the CLI's `-a`/`-c` are partial.
  `subtitles` (`yes`/`no`) reads `has_sub`: a subtitle track in the file as ffprobe saw it, so
  subtitles burned into the picture, and a file ffprobe couldn't read, count as `no`.
- **Sorting** (`SORTS`, `sort_videos`) is server-side, after filtering, before paging. Each order
  has its own starting direction (size, length, resolution, date added: largest/newest first;
  name, people, collection: A–Z), reported back so the page's direction button shows the truth.
  "Recently added" is the file's mtime: clipvault doesn't track watching. Videos with nothing to
  sort by go last either way; the Duplicates view keeps its grouping and ignores the sort.
- **Rename** builds the name with `naming.from_fields` (the library's spellings, the same checks
  as a download), keeps the `[tags]`, moves the file into its collection's folder as the pipeline
  would find it (`cli.find_folder`, imported lazily because cli imports the server) and moves its
  row with `db.move`. It refuses to overwrite, except a case-only rename of the same file.
- **Trash** goes through `move_to_trash`, holding the library's lock from the `_known` check to
  the row's removal, so no rename or second trash of the same file runs in between. Rename and
  trash both refuse the root file the pipeline is working on.
- **Trash many** (`POST /api/library/trash-many`, `Library.trash_many`, 1–500 ids): each id
  once, in order, trashed as above; one that can't go (unknown, gone, being encoded, in Review,
  or the Trash refused it) gets its own `{ok: false, error}` result and the rest still go.
  ⚠️ `move_to_trash` raises when no Trash works; that is caught per file and reported, never
  followed by a delete. Review items are refused: they go through Review's `decide`.
- **Views** (`VIEWS`): all, duplicates, unnamed. Review items are on the Review page only.
- It shares the download manager's connection and lock.

## Pending edits (`pending.py`, `Library.apply_pending`)

A Mac-mode library's rename, trash (one or many), merge or Review decision made with the disk away is a
`pending_edits` row (`db.PendingEdit`); its route answers `queued: true` and the video keeps its
name. Nothing runs by itself: `POST /api/library/pending/apply`, with the disk present, carries
them out in the order made, through the code a direct edit uses. Each is its own try: one that
fails stays with its reason in `error`, except when the disk went (`DiskAway` stops the run and
blames none).

- **⚠️ Never dropped silently.** A video has at most one pending edit, so another edit of it, made
  away or directly, drops the first (`PendingEdits.claim`). The request has to name every one it
  drops in `drop`; otherwise `WouldDrop` (409, with them in `pending`) and nothing happens.
  Exact ids (`AUTOINCREMENT`, so never reused), not a yes: an edit added since the page asked is
  asked about too. A new route that changes a library video must `claim` it. Deciding "new" also
  claims the library copy it trashes. A direct edit that fails drops nothing.
- **⚠️ The last copy.** A trash with `keep`, and deciding "old", record the copy that stays
  (`PendingEdit.keep`). Editing that copy is refused until the edit relying on it is removed, as is
  relying on a copy itself waiting for the Trash: together they could trash every copy.
- **The same file.** `_unchanged` finds the video by id, so an edit follows a file moved by hand,
  and compares the file's size with the one recorded: another file under the name (or a reused
  row id) is never touched. A decision also needs the same library copy as when it was made.
- **Merges.** `merge_plan` answers `waits: true` with the disk away, having read no file. Applying one
  reads the parts (`_joinable`, outside the library's lock), then hands it to the pipeline's queue,
  where it counts as applied: from there it's an ordinary merge, in memory until it runs. Editing a
  part of a pending merge is refused rather than offered as a drop.
- `state.pending` is `{count, revision}`; the page reads `GET /api/library/pending` again when
  either changes, so the list isn't in every event.
- During a database conflict nothing is applied. Keeping the disk's copy loses the Mac's list, so
  `POST /api/storage/keep` `{keep: "disk"}` needs them all in `drop`.

## Judging copies (`core.judge`)

Wherever copies of a video are shown together (Review, Compare, the duplicate sets), the server
says what each copy is best at, which to keep and why (`schemas.Judgement`); the page only words
it. ⚠️ Advice, never a decision: the pipeline goes by `duplicate_verdict` whatever the preference.

- **Preference** (`config.copy_preference`, `POST /api/settings/copies`, `copy_preference` in the
  live state): `quality` (the default) or `size`. Kept on the server so every device agrees.
- **Length first, either way.** A copy under 98% of the longest is cut short and never suggested;
  under `quality`, one with a higher resolution than every full-length copy leaves it open.
- **`quality`**: the highest resolution rung, then whichever is better on bit depth, frame rate,
  video bitrate, audio or subtitles without being worse on another. As good on all of them: the
  smaller file, but only with measured bitrates at the same codec (else the smaller size may be
  lost quality), then the one whose name is complete.
- **`size`**: the smallest file, nothing under 720p when a copy reaches it; within 2%, as `quality`.
- **Ticks** (`best`) are the facts that count under the preference, where a copy is beaten by none
  and beats one. Codec, container and overall bitrate never count (HEVC at half the bits can match
  H.264; overall bitrate is just size over length). Video bitrate counts only at the same codec
  and height, measured (not estimated), >10% higher; frame rate >1 fps higher; audio only when
  neither track count nor widest channel count is lower.
- Nothing is suggested for copies whose fingerprints differ, or when a length isn't known; `why`
  then says what stands in the way.

## Duplicate sets (`Library.duplicates`)

`GET /api/library/duplicates` (`q`, `sort` = `space` or `name`, `offset`) pages by whole set,
each with its judgement and the bytes keeping that copy frees (nothing suggested: what keeping
the largest frees; different pictures: 0). It judges on the database's facts; `/compare` with the
set's ids adds ffprobe's. Files in Review are left out (they're decided there), though `-D` lists
them. "Keep all" stores the set in `duplicate_dismissals`, whatever put it together
(`/duplicates/dismiss`; `/duplicates/restore` takes it back). "Keep only this" is
`/api/library/trash-many` with `keep`: ⚠️ nothing goes unless that copy's file is on the disk, so a
row that's out of date can't cost a set its last copy.

- **The kept copy's name.** Each copy in a set, and in `/compare`, comes with a fill
  (`naming.filled_from`): the name it could have if it's the one kept, with its Unknown or missing
  fields and the Clips collection taken from the others. "Keep only this" offers it, ticked, and
  sends it as trash-many's `rename` (`Library.keep_only`). ⚠️ The rename comes after the Trash,
  since a discarded copy may hold that name, and only when every other copy went; what would
  refuse it for sure (a bad name, a pending edit it would drop) is checked before anything goes.
  No fills with the disk away: a pending trash relies on the kept copy staying as it is. Review has
  none either: a parked file is there for having the same name.
- `core.content_groups` compares every pair of about the same length: seconds on thousands of
  videos. `LibraryDB` keeps its answer while the ids, fingerprints and lengths are the same, and
  `duplicate_rows` reads the rows in one transaction so the comparing runs outside the library's
  lock. Only ids are kept, so a renamed or trashed file never lingers in a set.

## Compare (`Library.compare`)

`GET /api/library/compare?id=ID&id=ID…`: two or more library videos side by side (at most
`COMPARE_LIMIT`), for a pair the pipeline didn't catch (Library's selection bar, Compare, with
exactly two ticked). Each gets the ffprobe facts as Review items do (`_with_media`), plus
`same_picture` from `core.same_content` over every pair (None when it can't tell for one). The page shows
them as Review does (`CopyCompare`) and offers keep one, trash the other through
`/api/library/trash-many` with `keep`, confirmed; nothing is parked or recorded.

## Review tab (`Library.decide`)

Settles a file parked in `_review/` against the library copy it was compared with:

|Choice|Effect|
|---|---|
|*new*|Trash the library copy|
|*old*|Trash the parked file, if the library copy is still on the disk|
|*both*|Rename the parked file; its match key must differ from the copy's|

A kept file goes back to the **root** for the pipeline to file. Its row becomes `compressed`
(sort only), except a `downgrade` parked before any encode (`backend` empty), whose row is
dropped so the pipeline encodes it as new input. ⚠️ `review` is in `DONE_STATUSES`, so keeping
that row would file a raw source unencoded.

**Facts beside each copy** (`frontend/src/components/copies/facts.ts`): the database's resolution,
bit depth, length, size and subtitles, plus what ffprobe reads from the file (`media.py`, the
`media` key on `/api/library/review` items, their `library_copy`, and a parked video's
`/api/library/video`): codec + profile, container, encoder tag, frame rate, overall and video
bitrate, audio tracks. Nothing is stored: `MediaCache` (one per `Library`) remembers each answer,
failures included, by (path, size, mtime), at most 256, and runs one ffprobe at a time outside
the library lock. A missing file (unplugged disk) or unreadable one is `media: null`, never an
error; Library browsing doesn't probe. MKV usually has no stream bitrate: the `BPS` tag, else
overall minus audio when every audio bitrate is known (labelled "est."), else none.

✓ on these comes from the server (`Judgement.best`) and is deliberately sparing (they hint, they don't prove): video bitrate only at
the same codec and height, both measured, >10% higher; frame rate >1 fps higher; audio only when
neither track count nor widest channel count is lower. Never codec, container or overall bitrate
(HEVC at half the bits can match H.264; overall bitrate is just size over length).

## Thumbnails and filmstrips (`index.py`)

- **One ffmpeg run** (`render`) makes a video's thumbnail, filmstrip and content fingerprint:
  12 input seeks at `core.fp_positions` (`STRIP_FRAMES = core.FP_FRAMES`) plus one at 10%. Each
  seeked frame is `split` into the filmstrip (`hstack`) and a 9×8 greyscale `vstack` piped out
  raw for `core.dhash`.
- ⚠️ A seek past a file's real end stops the whole graph, so a failed run falls back to a frame
  at a time (`_render_slowly`).
- The filmstrip is one JPEG stepped through by `background-position` on hover: no video is
  streamed, so any container or codec works and nothing autoplays.
- **Cache** in `thumbs/` of the library's cache folder (`LibraryStore.cache_dir`:
  `.clipvault-cache/` in the root, or `cache/` in its Mac folder) is keyed by size
  + mtime, **not path**, so a rename or the pipeline filing a video keeps its images. `prune_cache` deletes what no row has.
- `Library.prepare` runs renders with at most two ffmpeg runs at once across page requests and
  the background indexer. A page request for a missing thumbnail makes only that one frame
  (`make_thumbnail`), so a first browse isn't held up by whole renders.
- `GET /api/frame?id=ID&at=SECONDS` (`Library.frame`, `full_frame`) is one frame at the file's own
  resolution, for the page's Compare frames. It takes one of the same two ffmpeg turns and is
  never cached: big, and looked at once. The page asks every copy for the same second
  (`components/copies/frames.ts`), not the same share of its length, which would drift between
  copies a moment longer or shorter.
- **`Indexer`** is the page's background worker: a daemon thread with a killable `Runner`, low
  priority via `nice` (`preexec_fn` isn't thread-safe). It skips a pass while the disk is
  unplugged and doesn't retry an unreadable file in the same run. `clipvault -I` is the same pass in
  the terminal. Not for files in the root: those are pipeline
  input, fingerprinted when processed, and a file held open by the
  indexer shouldn't be renamed to `.processing`.

## Content fingerprints (`core.same_content`, `videos.fingerprint`)

A *second* identity beside the match key, deliberately weaker.

- Frames are taken at fractions of the length, so only videos within `lengths_close` (2 s or 2%)
  are compared. The answer is True / False / **None** ("can't tell"): an extra intro or a cut
  ending is None, not False.
- **They act in exactly one place:** `resolve_duplicate` returns `core.DIFFERENT` when a name
  match's picture is clearly different, which parks the file instead of letting an "upgrade"
  trash an unrelated video.
- A picture match under another name (`lookalikes`) is only reported, never parked: "keep both"
  from Review would send it straight back to be parked again. `db.duplicate_sets` lists them
  (Duplicates view, `-D`) with the reason; a dismissed set (`duplicate_dismissals`) is hidden
  until a new video joins it, like `part_dismissals`.
- The pipeline fingerprints each arrival before the encode and records it on the result (the
  picture doesn't change).
- `db.set_fingerprint` writes only if the row's size + mtime still match the file that was read.
  `sync_library` clears a fingerprint when a known file's size changes (`db.md`).
