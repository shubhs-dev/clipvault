# clipvault: web server, page and library lock

## `server.py`

A FastAPI app served by uvicorn on `127.0.0.1` only. The page is package data in `data/web/`
(`index.html`, `app.js`, `app.css`; no build step); live state goes over Server-Sent Events
(`/api/events`, throttled to `EVENT_INTERVAL`, 0.25 s). `/openapi.json` describes the API.

|Piece|How|Why|
|---|---|---|
|Handlers|plain `def`, run in FastAPI's thread pool|the manager's and library's locks work as they do; no async rewrite|
|uvicorn|its own thread (`ClipvaultServer.start`), `lifespan="off"`, `proxy_headers=False`|the pipeline keeps the main thread; forwarded headers are never trusted|
|Socket|bound by `ClipvaultServer.__init__` and handed to uvicorn|a busy port shows at construction, which is what `bind_server`'s fallback needs|
|Errors|`_Route` maps `LibraryError`/`ValueError` → 409, `KeyError` → 404, a bad body → 400, anything else → 500 plus one `warn` line|the page reads `{"error": ...}`; no traceback over the pipeline's display|
|Logging|uvicorn's loggers are silenced below ERROR, and errors are one `warn` line|the terminal belongs to the rich `Live` display|
|SSE|an async generator waiting in `EVENT_SLICE` (0.5 s) slices in the thread pool|⚠️ `stop()` must not hang on an open stream: it ends within a slice; `timeout_graceful_shutdown=2` is the backstop|

### ⚠️ Request checks: localhost isn't protection

Any open web page can send requests to localhost, so `RequestChecks` (ASGI middleware, before
any route, static files included):

|Check|Stops|
|---|---|
|Host header must be `127.0.0.1:<port>`/`localhost:<port>`, or a configured name (any port)|DNS rebinding|
|A request with an Origin must carry this server's own: `http://` + Host on the Mac, `https://` + Host under a configured name|Cross-site requests|
|Every POST takes a JSON body (`application/json`, ≤ `MAX_BODY`)|Cross-site form posts: a cross-site JSON POST needs a CORS preflight nothing answers|

Don't loosen any of them. Configured names come from `-E/--host` → `CLIPVAULT_HOSTS` →
`"hosts"` in `config.json` (`config.allowed_hosts`); `localhost` and `127.0.0.1` are always
allowed. The middleware also adds `Cache-Control: no-store`, `nosniff` and
`X-Frame-Options: DENY` to every answer.

## `config.py`: the config folder

`CLIPVAULT_CONFIG_DIR`, else `~/Library/Application Support/clipvault` on macOS. Not on the
library disk: the page must work while the disk is unplugged. `config.json` is written
atomically and `0600`, the folder `0700`. ⚠️ Tests never touch the real folder: an autouse
fixture in `conftest.py` points `CLIPVAULT_CONFIG_DIR` into the test's tmp dir.

### The page

- `app.js` holds no naming logic: it posts the title and roles (or hand-edited fields) to
  `/api/name` and renders the answer (`naming-and-parts.md`).
- ⚠️ Download rows are updated in place (`renderRow`, keyed by id; buttons rebuilt only on a
  status change), never rebuilt per event. State arrives every `EVENT_INTERVAL` while something
  downloads, and a button replaced between mousedown and mouseup gets no click.
- The page runs only in watch mode (`wants_web`): not with `-W`, `-n`, `-O`, `-s`, `-I`, reports
  or queries.

### Ports

A taken port isn't fatal: `bind_server` moves the page to the next free one (up to
`PORT_TRIES`, 20) with a warning, so clipvaults on different libraries run side by side.
`allow_reuse_address` is off on Windows, where `SO_REUSEADDR` would let a second server bind a
port that's already listening; a busy port is `EADDRINUSE`, or `WSAEADDRINUSE` on Windows.

### Tests

`tests/test_web.py` drives the API through FastAPI's `TestClient` (no socket) with a fake
`yt-dlp` (POSIX only); the event stream, shutdown and a garbled request use a real socket.
`tests/test_ui.py` is a Playwright smoke test that skips unless run with
`uv run --with playwright pytest tests/test_ui.py` (CI doesn't install it);
`CHROMIUM_PATH` picks the browser binary.

## `instance.py`: `LibraryLock`

Keeps two clipvaults off one library: two pipelines would encode, move and trash the same files,
and two download queues would share one table. The port can't be the guard, since a busy port
just moves the page.

- An OS lock (`flock`; Windows `msvcrt.locking` on byte 0) on `.clipvault.lock` in the root, so a
  crash releases it and the leftover file never blocks.
- ⚠️ It also takes `.vidlib.lock` (`OLD_LOCK_NAMES`), all or nothing. An old vidlib holds only
  its own file, so a clipvault holding only `.clipvault.lock` wouldn't see it and two pipelines
  would work the same files. Either lock being held refuses the run, and the refusal shows that
  holder's note.
- After byte 0 each file holds a note (pid, page URL) for the refusal message.
- Every run takes it, before the database is opened, except `read_only` runs: a dry run,
  reports and queries. `-A` takes it only to file what it adopted (`pipeline.md`).
