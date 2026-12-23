# clipvault: web server, page and library lock

## `server.py`

A FastAPI app served by uvicorn on `127.0.0.1` only. The web app is the React build in
`data/app/` (package data, git-ignored; `pnpm run build` in `frontend/` writes it, the release
workflow builds it into the wheel); live state goes over Server-Sent Events
(`/api/events`, throttled to `EVENT_INTERVAL`, 0.25 s). `/openapi.json` describes the API.

|Piece|How|Why|
|---|---|---|
|Handlers|plain `def`, run in FastAPI's thread pool|the manager's and library's locks work as they do; no async rewrite|
|uvicorn|its own thread (`ClipvaultServer.start`), `lifespan="off"`, `proxy_headers=False`|the pipeline keeps the main thread; forwarded headers are never trusted|
|Socket|bound by `ClipvaultServer.__init__` and handed to uvicorn|a busy port shows at construction, which is what `bind_server`'s fallback needs|
|Answers|Pydantic models in `schemas.py` (`response_model=`), `extra="allow"` so an unnamed key still reaches the page; errors declared as `ErrorOut` (`{error}`); thumbnails/strips declared `image/jpeg`, Download `video/*` with 206|`/openapi.json` is the contract the React page's client is generated from. ⚠️ A dict that no longer fits its model is a 500: change the model with the dict. `/api/state`, `/api/library` and `/api/library/video` use `response_model_exclude_unset` so optional keys stay absent rather than `null`|
|Errors|`_Route` maps `LibraryError`/`ValueError` → 409, `KeyError` → 404, an id past SQLite's integer range → 404 `no such id` (`OverflowError` from a lookup, or `in_range` for id lists and merge job ids; an in-range unknown video id stays 409), a bad body → 400, anything else → 500 plus one `warn` line|the page reads `{"error": ...}`; no traceback over the pipeline's display|
|The app|a catch-all `GET /{path}` registered after every API route: a file that exists under `data/app/` is served, `assets/` misses and unknown `/api/...` paths are 404 `{error}`, anything else is `index.html` (the client-side routes `/add`, `/downloads`, `/encoding`, `/library?…`, `/review`, `/login`)|the router owns the URLs. ⚠️ `_app_file` resolves the path and refuses anything outside the folder. With no build, every app route is a 503 HTML page saying `pnpm run build`, and `clipvault` warns in the terminal; the API is unaffected. `server.app_dir()` is the one place that names the folder, so tests patch it|
|Logging|uvicorn's loggers are silenced below ERROR, and errors are one `warn` line|the terminal belongs to the rich `Live` display|
|SSE|an async generator waiting in `EVENT_SLICE` (0.5 s) slices in the thread pool|⚠️ `stop()` must not hang on an open stream: it ends within a slice; `timeout_graceful_shutdown=2` is the backstop|

### ⚠️ Request checks: localhost isn't protection

Any open web page can send requests to localhost, so `RequestChecks` (ASGI middleware, before
any route, static files included):

|Check|Stops|
|---|---|
|Host header must be `127.0.0.1:<port>`/`localhost:<port>`, or a configured name (any port)|DNS rebinding|
|A request with an Origin must carry this server's own: `http://` + Host on the Mac, `https://` + Host under a configured name; the exceptions are `GET /api/check` (`CHECK_PATH`) and `POST /api/check/batch` (`CHECK_BATCH_PATH`), which need the extension token instead (below)|Cross-site requests|
|Every POST takes a JSON body (`application/json`, ≤ `MAX_BODY`: the Content-Length here, a chunked body by FastAPI's `max_body_size`)|Cross-site form posts: a cross-site JSON POST needs a CORS preflight nothing answers; an unauthenticated memory hog|
|No `Tailscale-Funnel-Request` header (Funnel sets it; `tailscale serve` strips a client's own)|The page reaching the internet if Funnel is turned on by mistake|

Don't loosen any of them. ⚠️ The extension's exceptions are safe only while those two routes change nothing and answers only to `Authorization: Bearer <extension token>` (never
the session cookie, which a cross-site page's request would carry); give the extension nothing
else this way. ⚠️ Testing off-the-Mac behaviour with a plain-http stand-in name
(`mac.localhost`) works only for GETs: its POSTs carry an `http://` Origin and
are refused, as they should be. Configured names come from `-E/--host` → `CLIPVAULT_HOSTS` →
`"hosts"` in `config.json` (`config.allowed_hosts`); `localhost` and `127.0.0.1` are always
allowed. The middleware also adds `Cache-Control: no-store`, `nosniff` and
`X-Frame-Options: DENY` to every answer.

## The browser extension's check (`/api/check`)

Clipper asks what clipvault knows about the page it's on: `GET /api/check?url=&title=&people=&video_title=&collection=`
answers `library_name` (which library this is: Clipper names it in its tooltips, and its settings
page asks with no parameters to show what it's connected to), `name` (the page's title split, the fields laid over it as a send would be, blanks
filled as a download's: `with_named`, `fill_download`), `same_as` for that name, `seen` (earlier
downloads of the link) and `active` (downloads of it not in the library yet: see below). It runs on `app`, not
the session-guarded `api` router, behind the `extension` dependency: a random token
(`config.new_extension_token`, `secrets.token_urlsafe(32)`) whose SHA-256 is all `config.json`
keeps (`extension_token`; random, so no slow hash), compared with `hmac.compare_digest`. Settings
makes one (shown once), replaces it or revokes it (`/api/settings/extension*`, session-guarded,
so from the extension's origin they're refused like any other route). The token belongs to the
config folder, not the library: every library run with that folder takes the same one, and a new
one replaces it for them all.

`POST /api/check/batch` takes a listing page's links at once (`{"items": [{url, title}]}`, at
most `CHECK_BATCH_LIMIT` = 200; the extension sends bigger pages in pieces) and answers `library_name` and one
compact `state` per link, in order: `library` (`same_as` for the name the link's text makes,
or an earlier download still in it, wherever clipvault moved it), a download's status (`naming` … `encoding`)
when the link itself is on its way in, `on_the_way` (another video with that
name is), `similar` (one in the library or on its way in could be the same), `gone` (downloaded before, no
longer in the library, and nothing similar is) or `new`; the same precedence as the toolbar
badge. It is a POST only because 200 links don't fit a URL. Links match by `link_key` first
(`url_key` without http/https, tracking parameters and parameter order; ⚠️ `url_key` itself marks
partial downloads' folders, so loosening it would make those start over), then by name; `DownloadManager.known` does every link's `seen`/`active` in one pass over the
downloads, and the root is listed once per batch, not per link.

**Loose names.** Both checks and the Add form also compare names loosely (`naming.alike`, over
`Library.loose_index`): `same` differs only in punctuation, accents, spaces and
spellings of one thing ("&" and "and", "Pt 02" and "Part 2"), `near` has the
same title with a person or the collection missing or different, or a note about the
file ("(4K)", "Official Video"). A title that only numbers a video ("Day 2") needs a person to agree, and the collection too unless
either side has none ("Clips" fills a blank); nobody in common rules a match out ("Alice" and "Alice Smith" could be one person, "Alice Jones" not). A library name with
two parts is tried as People - Title and as Title - Collection (`two_part_names`). When the page gives
a title but no collection, one the split found that is new to the library is left out as well. The checks put `same` in `same_as` (state `library`) and
`near` in `similar`, and match videos on their way in the same way (`matcher`: a `near` one is in
`similar` as "<name> (on its way in)"). A name with nobody in it ("Unknown - Trailer - Clips") fits
any video called that, so in the checks even its exact match is only `similar`; the link still
settles it (`seen`). The Add form puts both in `similar`, since its `same_as` promises that
duplicate detection will pair the files. ⚠️ That still goes by the exact key
(`VideoName.key`): a loose match only warns, it never replaces or parks a file.

## Videos on their way in

A video is in the library database (and so the Library tab, `same_as` and duplicate
detection) only once the pipeline files it: a download runs in `_incoming/<id>/`, moves into
the root (`imported`), waits there, is encoded as `<name>.processing` → `<tagged>.mp4.tmp`,
then is filed (`video_settled` moves the download's `library_path` along). The server fills
that gap from what it can see: `/api/library/in-progress` lists the queue's named downloads
(`queued`, `downloading`, and `downloaded` ones waiting to be imported:
`DownloadManager.on_the_way`) and the root's videos (`waiting`, or `encoding` while
`.processing` or the pipeline's current file: `Library.unsorted`). Naming answers carry
`on_the_way` (those with the name's match key), and `/api/check`'s `active` counts an imported
download whose file is still in the root (`waiting`/`encoding`), with `on_the_way` for the same
name from another link. ⚠️ Nothing here is stored: it's worked out from the queue and the root
on each request, so it can't drift from the disk.

The app shows them behind a button in the Library's header ("3 on the way", a ring for the
overall percent, a queued or waiting video counting as 0; hidden when nothing is coming), in
every view and filter: a popover on desktop, a bottom drawer on phones, with the same
collapsible list and links to Downloads and Encoding (`routes/library/in-progress.tsx`). Never
inline above the videos: they always start at the top of the page.

## Where the database is (`State.storage`)

`State.storage` (`schemas.Storage`) is `backup.Keeper.snapshot()`, or `backup.storage_state` where
no keeper runs: `mode` (`disk`/`mac`), `database` (its path), `backed_up` and `backup_error`
(the last backup this run), `conflict` (the reason, and `mac`/`disk` `CopyFacts`: schema, row
counts, last change, which writer and Mac wrote it, when), `resolving` (a pick being
carried out) and `switching` (where the database is being moved: `Keeper.request_switch`,
`db.md`). `State.hold` lists why the download queue is held (`db_conflict`, `reopening`, `disk_away`).

While the disk is away the pipeline encodes downloads waiting in the Mac download folder
(`pipeline.md`): its state is `encoding` with detail `away` (the Encoding page says "encoding
on this Mac" and why, and the result is `encoded`), and each `DownloadRow` carries `encode`
(`db.ENCODE_STATES`) and `encode_note`. The Waiting tab badges them (`encodeBadge` in
`routes/downloads/state.ts`: "waiting to encode" only for a file in the Mac folder with the
disk away), shows the note, and disables Remove while one is encoding.

|Route|Calls|Answers|
|---|---|---|
|`POST /api/settings/storage` `{mode}`|`Keeper.request_switch`|`Storage`; 409 when it can't or failed|
|`POST /api/storage/keep` `{keep}`|`Keeper.resolve_conflict`|`Storage`; 409 likewise|
|`POST /api/settings/download-folder` `{path}`|`DownloadManager.set_download_folder` (null or "" clears)|`{download_folder}`; 400 with why a folder can't be used (`StoreError`)|

The first two block a server thread until the pipeline's thread has done it (up to
`RESOLVE_WAIT`; still going is a 409 saying so) and answer 409 where no keeper runs. `db.md` has
the rest.

## Free disk space

`State.disk` holds `disks` (`{label, path, total, used, free, level}`, bytes) and `warn`, the
limits. `status.DiskMeter` measures the library's folder and, when it has one, its Mac download
folder (`shutil.disk_usage`; `ClipvaultServer._disk_folders`, asked at each sample), one entry
per device (`st_dev`). With the library's disk away only the Mac folder shows. Setting the folder
re-measures (`DownloadManager.folder_changed` → `DiskMeter.refresh`). It samples at most every
`DISK_SAMPLE_EVERY` (30 s), however often the state is asked. A folder it can't read (an
unplugged disk) is left out: that's the pipeline's `disk_missing`, never "low".
`core.disk_level` (strict, no I/O) is `low` under `low_percent` or `low_gb` free, whichever comes
first, and `critical` likewise under the critical limits (10% / 50 GB and 5% / 20 GB, decimal GB
as Finder counts). The limits are `"disk_warn"` in `config.json`, set from Settings
(`POST /api/settings/disk`; critical must not exceed low); a stray value falls back to the
default. ⚠️ Warn only: nothing in clipvault waits or refuses for lack of space. The app shows a
bar under the library's name in the sidebar (amber `--warning` at low, `--destructive` at
critical), on phones the low or critical disks at the top of the Library page, the meter and the
limits in Settings, and one toast per browser session per disk as it gets worse
(`components/disk-meter.tsx`; sessionStorage).

## The login (`auth.py`)

Single user: one password, no accounts. Required **everywhere, the Mac included**.

|Piece|How|
|---|---|
|Password|`clipvault -k` asks twice; `config.json` holds `scrypt$N$r$p$salt$hash` (`hashlib.scrypt`, N=2¹⁵, r=8, p=1; the parameters travel with the hash)|
|No password yet|`clipvault` refuses to start the page (exit, "run `clipvault -k`"); `/api/login` answers 503 if the file loses it while running|
|Session|`secrets.token_urlsafe(32)` in cookie `clipvault_session`: `HttpOnly`, `SameSite=Strict`, `Path=/`, `Max-Age` 30 days|
|Stored|only the token's SHA-256 → expiry, in `sessions.json` (0600), re-read whenever its mtime/size changes|
|Sliding expiry|30 days from last use; a use renews it (and re-sends the cookie) at most once an hour (`RENEW_EVERY`)|
|New password|`Auth.set_password` empties `sessions.json`; a running clipvault sees the change and every device logs in again|
|Wrong passwords|`FREE_TRIES` (5) free, then each failure makes the next attempt wait 1, 2, 4 … s (cap `MAX_WAIT`, 300 s): 429 with `Retry-After`, the password not even checked. One check at a time (a lock), so the count is exact and scrypt's memory bounded|
|`Secure`|set when the request came over HTTPS: `X-Forwarded-Proto: https`, or a configured (ts.net) Host. Never on `http://localhost`, where some browsers would drop it|

Public routes: the app's own files and client-side routes (code only; no session needed, since
the app's `/login` route has to load), `/openapi.json` (a static description, no data),
`POST /api/login`, `POST /api/logout`, `GET /api/me` (`{"logged_in", "local"}`; an `EventSource`
can't see a 401, so the app asks this). Everything else sits on an `APIRouter` whose dependency
answers 401 `{"error": "log in first"}`. `tests/test_auth.py` walks the OpenAPI paths and checks
each one refuses without a session.

⚠️ Behind `tailscale serve` every request arrives from `127.0.0.1` (gotchas §13): no decision
may rest on the peer address or `X-Forwarded-For`. That's why the login applies to localhost,
why the wrong-password wait is global rather than per client, and why uvicorn runs with
`proxy_headers=False`. `X-Forwarded-Proto` is read for one thing only, the `Secure` flag,
because a forged one can only restrict the forger's own cookie.

Cookies aren't per port: clipvaults on different libraries share the `127.0.0.1` cookie, and
also the config folder, so a session from one works on the other.

The app: a layout route asks `/api/me` before every page and redirects to `/login`; a 401 from
any call, or a dropped event stream whose `/api/me` says logged out, ends the session; **Log
out** posts `/api/logout`. Its requests are same-origin, so they carry the server's own Origin
and pass `RequestChecks`; the Vite dev proxy has to fake both (`frontend/vite.config.ts`).

## `config.py`: the config folder

`CLIPVAULT_CONFIG_DIR`, else `~/Library/Application Support/clipvault` on macOS. Not on the
library disk: logging in must work while the disk is unplugged, and the library's files
shouldn't hold credentials. `config.json` holds `"password"`, `"hosts"` and
`"download_limit_mbps"` (the Downloads page's speed cap) and `"download_auto_retry"` (its Auto
retry switch; anything but `true` is off), both in `downloads.md`, `"disk_warn"` (when free
space warns, above), `"copy_preference"` (which of several copies to suggest,
`library-review.md`), `"sent_link"` (what the Add form does with a link sent while it holds
another: `ask`, `replace` or `keep`), `"keep_screen_on"` (`pipeline.md`, KeepAwake) and
`"libraries"` (where each library's database lives, `db.md`). `config.json` is written
atomically and `0600`, the folder `0700`. ⚠️ Tests never touch the real folder: an autouse
fixture in `conftest.py` points `CLIPVAULT_CONFIG_DIR` into the test's tmp dir. Tests that
start the page through `clipvault` take the `web_password` fixture; tests driving a
`ClipvaultServer` send `session_cookie(server)`.

### The app

- It holds no naming logic: it posts the title and roles (or hand-edited fields) to
  `/api/name` and renders the answer (`naming-and-parts.md`).
- ⚠️ Download rows update in place (each row reads its own Query cache entry; buttons keep their
  elements across updates), never rebuilt per event. State arrives every `EVENT_INTERVAL` while
  something downloads, and a button replaced between mousedown and mouseup gets no click.
- **The queue finishing** is told by the page, not the server: `DownloadNotifier` (in the shell)
  feeds each state's rows to `watchQueue` (`lib/queue-watch.ts`), which answers when a download
  ends and leaves none `queued` or `downloading`; a retry still waiting is `queued`, and a pause
  or cancel isn't an end. `lib/notify.ts` holds the rest: both switches in localStorage (each
  browser decides), on by default where the browser already allows notifications, so cleared
  site data doesn't turn them off; the chime from Web Audio, readied at the first click since a
  page can't play before one; one tab of several speaks (`navigator.locks`). Android's Chrome
  and an iPhone's tab can't show a page's notification: a toast stands in.
- ⚠️ `/add#send?url=…&title=…` is a contract with the `clipper` Firefox extension
  (`browser-extensions` repo), which opens it or loads it into an open clipvault tab
  (`frontend/src/lib/sent.ts`); older builds send `/downloads#send?…`, and any page takes it.
  A fragment, so a reused tab only changes its hash (no reload) and the values never reach the
  server. It's taken off the address before the router reads it, brings up `/add` from
  whichever page caught it, survives the login page, and fills an empty form; a form holding
  something not yet added asks before replacing it, unless an answer is remembered
  ("Remember my choice", or Settings: `lib/replace-choice.ts`, `sent_link` in the state and
  config.json, so it outlives the browser's site data; Keep drops the link with a toast). Changing the format needs the extension
  changed with it.
- The send link may also carry `people`, `video_title` and `collection` (the extension reads
  them off the page with per-site selectors; `title` stays the page title, as older builds
  send it). The form passes them to `/api/name` as `named`, and the server lays each non-empty
  one over the split's answer for its field (`naming.with_named`), less remembered skips: a
  skipped name is left out of the people, a skipped collection isn't taken. Picking a role or
  changing the page title drops them, since the owner then wants what the segments give.
- `/settings`, in tabs: General (theme and accent colour, and `/api/about`: version, library, config folder),
  Library (the copy preference, `/api/settings/copies`, also on Review and Duplicates; the disk
  meter and its warning limits), Downloads (speed cap and auto retry, also on Downloads; how many
  at once per site; yt-dlp options per site, `/api/settings/ytdlp`, `downloads.md`), Naming (accepted spellings, skipped segments; each forgettable:
  `/api/settings/naming*`) and Extension (its token, and the remembered Replace/Keep answer).
- The logo is the first letter (or digit) of the library's name as a folded film strip, drawn from
  the strokes in `lib/film-letter.ts` (V, clipvault's own mark, by hand; it also stands in for a
  name with nothing to draw). `lib/favicon.ts` puts the same on the browser tab in the accent
  colour. The `clipper` extension's icon is the C, made with `logoSvg`.
- The page runs only in watch mode (`wants_web`): not with `-W`, `-n`, `-O`, `-s`, `-I`, reports
  or queries.

### Ports

A taken port isn't fatal: `bind_server` moves the page to the next free one (up to
`PORT_TRIES`, 20) with a warning, so clipvaults on different libraries run side by side.
A busy port is `EADDRINUSE` (`port_busy`).

### Tests

`tests/test_web.py` drives the API through FastAPI's `TestClient` (no socket) with a fake
`yt-dlp` (POSIX only); the event stream, shutdown and a garbled request use a real socket.
`tests/test_auth.py` covers the login and the app's routes (the `built_app` fixture stands in
for the build). `tests/test_e2e.py` is the Playwright test: a real `clipvault` process on a dev
library (`scripts/dev-library`) with a throwaway config folder, a fake `yt-dlp` and a Trash of
its own, driven through the built app (login, add a download, rename, decide a Review item). It
skips without a build or Playwright; run it with `uv run --with playwright pytest
tests/test_e2e.py` (CI doesn't install it); `CHROMIUM_PATH` picks the browser binary.

## `instance.py`: `LibraryLock`

Keeps two clipvaults off one library: two pipelines would encode, move and trash the same files,
and two download queues would share one table. The port can't be the guard, since a busy port
just moves the page.

- An OS lock (`flock`) on the library's lock file (`LibraryStore.lock_path`: `.clipvault.lock`
  in the root, or `clipvault.lock` in its Mac folder, made as needed), so a crash releases it and
  the leftover file never blocks. In Mac mode it's taken without the disk. A switch between
  the two (`db.md`) takes the new file's lock before letting go of the old (`take_over`), so
  neither place is free while config.json may still name it.
- The file holds a note (pid, page URL) for the refusal message.
- Every run takes it, before the database is opened, except `read_only` runs: a dry run,
  reports and queries. `-A` takes it only to file what it adopted (`pipeline.md`).

## Clear (sidebar)

A secondary icon button beside Add in the sidebar (`components/clear-finished.tsx`; stacked under Add when the sidebar is collapsed to icons). It confirms with counts computed from live state (`Clear 4 downloads, 7 encoding results and 1 merge?`), then posts `POST /api/clear` → `{downloads, results, merges}`; disabled when all three are 0.

|Cleared|Kept|
|---|---|
|downloads `imported`/`cancelled` (`DownloadManager.clear_finished`)|failed downloads, everything active|
|encode results (`PipelineStatus.recent`) whose status isn't `failed`|failed results|
|merges `done`/`stopped`/`discarded` (`PipelineStatus.clear_finished`)|`failed`, `unverified` (its output needs a look), `queued`, `running`|

A server without a pipeline (tests only) clears only downloads. The page's counts mirror the server's rules (`CLEARABLE_MERGES` in both): change them together. The per-tab Clear buttons are separate (`/api/downloads/clear`, `/api/pipeline/clear-recent`).
