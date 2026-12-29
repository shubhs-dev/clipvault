"""clipvault's web server: the web app, a small JSON API, and a live event stream.

A FastAPI app served by uvicorn in a background thread (the pipeline keeps the main thread),
listening on 127.0.0.1 only. Route handlers are plain `def`s, run in a thread pool, so the
download manager's and library's locks work as they do for the pipeline.

Being local isn't protection on its own — any web page open in the browser can send requests
to localhost — so every request passes `RequestChecks` first:

- the Host header must name this server: 127.0.0.1 or localhost on this port, or one of the
  configured names (the Mac's Tailscale name), which defeats DNS rebinding;
- a request carrying an Origin must come from this server's own pages;
- every POST takes a JSON body, and a cross-site JSON POST needs a CORS preflight this
  server never answers;
- a request Tailscale Funnel forwarded from the internet is refused outright: the page is for
  the tailnet only.

Every route needs a session (auth.py) except the web app's own files (its pages and assets
hold nothing but code; the app checks /api/me and shows its /login), /api/login, /api/logout
and /api/me; that includes localhost, because behind `tailscale serve` every request arrives
from 127.0.0.1.

Live updates are Server-Sent Events on /api/events: the manager's state, sent whenever its
version changes (at most every EVENT_INTERVAL seconds, since progress lines arrive far
faster than anyone reads them), with a comment every few seconds to keep the line open.
"""

from __future__ import annotations

import email.message
import errno
import json
import logging
import shlex
import socket
import threading
import time
from collections.abc import AsyncIterator, Awaitable, Callable, Iterable
from dataclasses import asdict
from http import HTTPStatus
from importlib.resources import files
from pathlib import Path
from typing import Annotated, Any, Literal
from urllib.parse import urlsplit

import anyio
import uvicorn
from fastapi import APIRouter, Depends, FastAPI, Header, Query, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from fastapi.routing import APIRoute
from fastapi.security import APIKeyCookie
from pydantic import BaseModel, ConfigDict, Field, ValidationInfo, field_validator
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import Headers
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.types import ASGIApp, Message, Receive, Scope, Send
from toolboxcli._common.console import warn

from clipvault import config, core, fetcher, lanes, naming, schemas, ytdlp_options
from clipvault.auth import COOKIE, SESSION_TTL, Auth, LoginRefused
from clipvault.backup import Keeper, storage_state
from clipvault.config import LOCAL_HOSTS
from clipvault.downloads import DownloadManager, check_limit, link_key
from clipvault.index import Indexer
from clipvault.library import DiskAway, Library, LibraryError, LooseIndex
from clipvault.pending import WouldDrop
from clipvault.status import DiskMeter, PipelineStatus
from clipvault.store import StoreError
from clipvault.update import current_version

DEFAULT_PORT = 8642
# The browser extension's read-only check (`Authorization: Bearer <extension token>`).
CHECK_PATH = "/api/check"
CHECK_BATCH_PATH = "/api/check/batch"
CHECK_BATCH_LIMIT = 200   # links per batch: a listing page asks in pieces this size
# How many ports from the requested one bind_server tries before giving up: enough for every
# library on the Mac to have a clipvault running at once.
PORT_TRIES = 20
EVENT_INTERVAL = 0.25
KEEPALIVE = 10.0
# The event stream waits for changes in slices this long, so it notices a shutdown promptly.
EVENT_SLICE = 0.5
MAX_BODY = 1_000_000
# Headers only a proxy adds. `tailscale serve` sets X-Forwarded-Host and X-Forwarded-For on
# every request it forwards (replacing whatever the client sent), so a request carrying one
# came through it, whatever its Host says.
_FORWARDED = ("x-forwarded-host", "x-forwarded-for", "forwarded")
# What Tailscale Funnel (the public internet) adds; `tailscale serve` strips a client's own.
_FUNNEL = "tailscale-funnel-request"

_HTML = "text/html; charset=utf-8"

_SECURITY_HEADERS = [
    (b"cache-control", b"no-store"),
    (b"x-content-type-options", b"nosniff"),
    (b"x-frame-options", b"DENY"),
]


_cookie_scheme = APIKeyCookie(name=COOKIE, auto_error=False,
                              description="The session token POST /api/login sets.")
Token = Annotated[str | None, Depends(_cookie_scheme)]
VideoId = Annotated[int | None, Query(alias="id", description="The video's id; or give its path")]


def _errors(*codes: int) -> dict[int | str, dict[str, Any]]:
    return {code: {"model": schemas.ErrorOut, "description": HTTPStatus(code).phrase}
            for code in codes}


_JPEG: dict[int | str, dict[str, Any]] = {
    200: {"content": {"image/jpeg": {}}, "description": "A JPEG"}}


class ApiError(Exception):
    def __init__(self, status: HTTPStatus, message: str) -> None:
        super().__init__(message)
        self.status = status


ID_LIMIT = 2**63
# Videos one trash-many request may name: a whole selection, not the whole library by mistake.
TRASH_MANY_LIMIT = 500


def error(status: int, message: str, headers: dict[str, str] | None = None) -> JSONResponse:
    return JSONResponse({"error": message}, status_code=status, headers=headers)


# ── naming, as the API returns it ────────────────────────────────────


def _part_json(part: naming.NamedPart) -> dict[str, str]:
    return {"text": part.text, "match": part.match, "suggestion": part.suggestion}


def draft_json(draft: naming.Draft) -> dict[str, Any]:
    return {
        "people": [_part_json(p) for p in draft.people],
        "title": draft.title,
        "collection": _part_json(draft.collection) if draft.collection else None,
        "stem": draft.stem,
        "problems": draft.problems(),
        "complete": draft.complete,
    }


def name_from_title(title: str, roles: list[str] | None, vocab: naming.Vocabulary,
                    page: naming.PageFields | None = None) -> dict[str, Any]:
    """Segments, their roles (guessed, with the page's own fields as hints, or as given) and
    the name they make."""
    segments = naming.split_segments(title)
    if roles is not None and len(roles) == len(segments) and all(r in naming.ROLES
                                                                  for r in roles):
        chosen: list[naming.Role] = [next(r for r in naming.ROLES if r == given)
                                     for given in roles]
    else:
        chosen = naming.guess_roles(segments, vocab, page)
    draft = naming.compose(segments, chosen, vocab)
    return {
        "segments": [{"text": s.text, "site": s.site, "role": r}
                     for s, r in zip(segments, chosen, strict=True)],
        **draft_json(draft),
    }


def page_fields(title: str, roles: list[str] | None, page: naming.PageFields,
                vocab: naming.Vocabulary) -> tuple[dict[str, Any], tuple[str, str, str]]:
    """The split's answer and the fields it gives once the page's own fields are laid over
    it (`with_named`), the collection no longer repeated in the title."""
    data = name_from_title(title, roles, vocab, page)
    people, split_title, collection = (
        ", ".join(p["text"] for p in data["people"]), data["title"],
        data["collection"]["text"] if data["collection"] else "")
    people, split_title, collection = naming.with_named(
        people, split_title, collection, page.people, page.title, page.collection, vocab)
    return data, (people, naming.without_repeated_collection(split_title, collection), collection)


def _found(title: str, vocab: naming.Vocabulary, people: list[str],
           collection: str) -> list[dict[str, str]]:
    """Known people and collections sitting in a title, for the forms' pills."""
    return [{"kind": f.kind, "name": f.name, "title_without": f.title_without}
            for f in naming.find_in_title(title, vocab, people, collection)]


# ── request bodies ───────────────────────────────────────────────────


class Body(BaseModel):
    """A JSON object. Unknown fields are ignored and a null text field reads as empty, as
    the page has always been allowed to send."""

    model_config = ConfigDict(extra="ignore")

    @field_validator("*", mode="before")
    @classmethod
    def _null_is_empty(cls, value: Any, info: ValidationInfo) -> Any:
        field = cls.model_fields.get(info.field_name or "")
        if value is None and field is not None and field.annotation is str:
            return ""
        return value


class Empty(Body):
    pass


class LoginIn(Body):
    password: str = ""


class Named(Body):
    """Fields read off the page on their own (Clipper), to lay over the title's split."""
    people: str = ""
    title: str = ""
    collection: str = ""


class NameIn(Body):
    title: str = ""
    roles: list[str] | None = None
    named: Named | None = None
    # The add form: a new download's blanks filled (Unknown, Clips) in the name answered.
    fill_download: bool = False


class SkipIn(Body):
    text: str = ""
    title: str | None = None


class MoveIn(Body):
    """Where a waiting download or file goes in its line."""
    to: Literal["top", "up", "down", "bottom"]


class MoveFileIn(MoveIn):
    file: str


class ForgetIn(Body):
    kind: str = ""
    text: str = ""


class FieldsIn(Body):
    people: str = ""
    title: str = ""
    collection: str = ""
    fill_unknown: bool = False
    # The add form: a new download's blanks (no people → Unknown, no collection → Clips).
    fill_download: bool = False
    path: str | None = None


class AcceptIn(Body):
    kind: str = ""
    text: str = ""
    spelling: str = ""


class DownloadIn(Body):
    url: str = ""
    name: str = ""
    page_title: str = ""
    roles: list[str] | None = None
    to_top: bool = False        # at the head of the waiting line: it starts next


class BulkIn(Body):
    urls: list[str]


class CheckItemIn(Body):
    url: str = ""
    title: str = ""        # the link's text on the listing: what the video would be named from


class CheckBatchIn(Body):
    items: list[CheckItemIn] = Field(max_length=CHECK_BATCH_LIMIT)


class LimitIn(Body):
    limit_mbps: float | None = None   # MB/s; null or 0 clears the cap


class SiteMaxIn(Body):
    site: str = ""              # '' sets the default for every site
    max: int | None = Field(default=None, ge=1, le=lanes.SITE_MAX_CEILING)   # None: the default


class YtdlpOptionsIn(Body):
    site: str = Field(max_length=300)
    options: str = Field(default="", max_length=2000)   # '' drops the site's


class DiskWarnIn(Body):
    low_percent: float = Field(ge=0, le=100)
    low_gb: float = Field(ge=0)
    critical_percent: float = Field(ge=0, le=100)
    critical_gb: float = Field(ge=0)


class CopyPreferenceIn(Body):
    prefer: Literal["quality", "size"]


class KeepScreenOnIn(Body):
    on: bool


class SentLinkIn(Body):
    choice: Literal["ask", "replace", "keep"]


class AutoRetryIn(Body):
    on: bool


class StorageIn(Body):
    mode: Literal["disk", "mac"]   # where the library's database goes


class Dropping(Body):
    """An edit that may drop pending ones: refused with them listed unless they're all here."""
    drop: list[int] = []


class KeepIn(Dropping):
    keep: Literal["mac", "disk"]   # which copy of the database to keep


class DownloadFolderIn(Body):
    path: str | None = Field(None, max_length=1024)   # None or "": no folder


class NameItemIn(Body):
    name: str = ""
    page_title: str | None = None
    roles: list[str] | None = None


class IdsIn(Body):
    ids: list[int]


class KeptName(Body):
    people: str
    title: str
    collection: str


class TrashManyIn(Dropping):
    ids: list[int] = Field(min_length=1, max_length=TRASH_MANY_LIMIT)
    keep: int | None = None      # the copy these lose to: nothing goes unless it's there
    rename: KeptName | None = None      # what to call that copy once they've gone


class MergeIn(IdsIn, Dropping):
    people: str = ""
    title: str = ""
    collection: str = ""


class PathIn(Body):
    """A library video, by `id` (preferred: it survives renames) or by `path`."""

    path: str = ""
    id: int | None = None


class TrashIn(PathIn, Dropping):
    pass


class RenameIn(TrashIn):
    people: str = ""
    title: str = ""
    collection: str = ""


class DecideIn(RenameIn):
    keep: str = ""


def in_range(*ids: int) -> None:
    """404 for an id past SQLite's integer range: no row can have it."""
    if any(not -ID_LIMIT <= i < ID_LIMIT for i in ids):
        raise ApiError(HTTPStatus.NOT_FOUND, "no such id")


# ── the request checks ───────────────────────────────────────────────


def split_host(host: str) -> tuple[str, int | None]:
    """`Name:8642` → ("name", 8642); a port that isn't a number makes the host unusable."""
    host = host.strip().lower()
    name, sep, port = host.rpartition(":")
    if not sep:
        return host.rstrip("."), None
    if not port.isdigit():
        return "", None
    return name.rstrip("."), int(port)


class RequestChecks:
    """ASGI middleware: refuse a foreign Host, a foreign Origin and a POST without a JSON body
    before any route runs, and add the security headers to every answer."""

    def __init__(self, app: ASGIApp, server: ClipvaultServer) -> None:
        self.app = app
        self.server = server

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        async def send_with_headers(message: Message) -> None:
            if message["type"] == "http.response.start":
                headers = list(message.get("headers", []))
                present = {k.lower() for k, _ in headers}
                headers += [(k, v) for k, v in _SECURITY_HEADERS if k not in present]
                message = {**message, "headers": headers}
            await send(message)

        refusal = self.refusal(scope)
        if refusal is not None:
            await refusal(scope, receive, send_with_headers)
            return
        await self.app(scope, receive, send_with_headers)

    def refusal(self, scope: Scope) -> JSONResponse | None:
        headers = Headers(scope=scope)
        if _FUNNEL in headers:
            return error(HTTPStatus.FORBIDDEN, "clipvault isn't for the internet: publish it "
                         "with `tailscale serve`, not `tailscale funnel`")
        host = headers.get("host", "")
        if not self.server.host_allowed(host):
            return error(HTTPStatus.FORBIDDEN, "unexpected Host header")
        origin = headers.get("origin")
        # The extension's check comes from its own origin (moz-extension://…): read-only, and
        # it needs the extension token, never the page's cookie.
        extension = ((scope["method"] == "GET" and scope["path"] == CHECK_PATH)
                     or (scope["method"] == "POST" and scope["path"] == CHECK_BATCH_PATH))
        if origin is not None and not extension and not self.server.origin_allowed(origin, headers):
            return error(HTTPStatus.FORBIDDEN, "cross-origin requests are not allowed")
        if scope["method"] == "POST":
            message = email.message.Message()
            message["content-type"] = headers.get("content-type", "")
            if message.get_content_type() != "application/json":
                return error(HTTPStatus.UNSUPPORTED_MEDIA_TYPE, "send JSON")
            try:
                length = int(headers.get("content-length") or 0)
            except ValueError:
                return error(HTTPStatus.BAD_REQUEST, "bad Content-Length")
            # A chunked body has no Content-Length: FastAPI's max_body_size stops that one.
            if length > MAX_BODY:
                return error(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, "request too large")
        return None


def _validation_message(exc: RequestValidationError) -> str:
    problems: list[str] = []
    for err in exc.errors():
        where = ".".join(str(p) for p in err.get("loc", ()) if p != "body")
        msg = str(err.get("msg", "invalid"))
        problems.append(f"{where}: {msg}" if where else msg)
    return "; ".join(problems) or "bad request"


class _Route(APIRoute):
    """Turns the library's and the manager's exceptions into `{"error": ...}` answers, the
    way the page reads them; anything unexpected gets one line in the terminal, not a
    traceback over the pipeline's display."""

    def get_route_handler(self) -> Callable[[Request], Awaitable[Response]]:
        handler = super().get_route_handler()

        async def run(request: Request) -> Response:
            try:
                return await handler(request)
            except StarletteHTTPException:
                raise
            except RequestValidationError as exc:
                return error(HTTPStatus.BAD_REQUEST, _validation_message(exc))
            except ApiError as exc:
                return error(exc.status, str(exc))
            except WouldDrop as exc:
                return JSONResponse({"error": str(exc), "pending": exc.edits},
                                    status_code=HTTPStatus.CONFLICT)
            except LibraryError as exc:
                return error(HTTPStatus.CONFLICT, str(exc))
            except KeyError:
                return error(HTTPStatus.NOT_FOUND, "no such download")
            except OverflowError:   # an id past SQLite's integer range names nothing
                return error(HTTPStatus.NOT_FOUND, "no such id")
            except ValueError as exc:
                return error(HTTPStatus.CONFLICT, str(exc))
            except Exception as exc:  # noqa: BLE001 — the page gets an answer, the loop goes on
                warn(f"Web page: {request.method} {request.url.path}: "
                     f"{type(exc).__name__}: {exc}")
                return error(HTTPStatus.INTERNAL_SERVER_ERROR, f"{type(exc).__name__}: {exc}")

        return run


# ── the app ──────────────────────────────────────────────────────────


def app_dir() -> Path:
    """Where the built web app lives (package data, made by `pnpm run build` in frontend/)."""
    return Path(str(files("clipvault").joinpath("data", "app")))


MISSING_APP = """<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>clipvault: web app not built</title>
<body style="font-family: system-ui, sans-serif; max-width: 40rem; margin: 3rem auto; padding: 0 1rem">
<h1>The web app isn't built</h1>
<p>This clipvault was installed from a checkout without the web app. The API works; the page
needs a build:</p>
<pre>cd frontend &amp;&amp; pnpm install &amp;&amp; pnpm run build</pre>
<p>then reload. A release (<code>clipvault -u</code>) already includes the app.</p>
</body></html>
"""


def _app_file(root: Path, rel: str) -> Path | None:
    """The built file for a URL path, or None: never anything outside *root*."""
    if not rel:
        return None
    try:
        candidate = (root / rel).resolve()
        candidate.relative_to(root.resolve())
    except (ValueError, OSError):
        return None
    return candidate if candidate.is_file() else None


def create_app(srv: ClipvaultServer) -> FastAPI:
    app = FastAPI(title="clipvault", docs_url=None, redoc_url=None, max_body_size=MAX_BODY)
    app.router.route_class = _Route
    app.add_middleware(RequestChecks, server=srv)

    async def http_error(_request: Request, exc: Exception) -> Response:
        assert isinstance(exc, StarletteHTTPException)
        if exc.status_code in (404, 405):
            return error(HTTPStatus.NOT_FOUND, "no such endpoint")
        return error(exc.status_code, str(exc.detail))

    async def bad_request(_request: Request, exc: Exception) -> Response:
        assert isinstance(exc, RequestValidationError)
        return error(HTTPStatus.BAD_REQUEST, _validation_message(exc))

    app.add_exception_handler(StarletteHTTPException, http_error)
    app.add_exception_handler(RequestValidationError, bad_request)

    mgr = srv.manager
    lib = srv.library

    # ── the login ──

    def set_session_cookie(response: Response, request: Request, token: str) -> None:
        response.set_cookie(COOKIE, token, max_age=SESSION_TTL, path="/", httponly=True,
                            samesite="strict", secure=srv.over_https(request))

    def logged_in(request: Request, response: Response, token: str | None) -> bool:
        """Whether *token* is a live session; a use that renews it sends the cookie again."""
        valid, renewed = srv.auth.sessions.check(token)
        if renewed:
            assert token is not None
            set_session_cookie(response, request, token)
        return valid

    def session(request: Request, response: Response, token: Token) -> None:
        if not logged_in(request, response, token):
            raise ApiError(HTTPStatus.UNAUTHORIZED, "log in first")

    def extension(authorization: Annotated[str | None, Header()] = None) -> None:
        scheme, _, token = (authorization or "").partition(" ")
        if scheme.lower() != "bearer" or not config.extension_token_valid(token.strip(),
                                                                          srv.auth.folder):
            raise ApiError(HTTPStatus.UNAUTHORIZED, "the extension's token is missing or revoked")

    def in_progress() -> list[dict[str, Any]]:
        """Videos on their way into the library: the queue's, then the root's."""
        return [*mgr.on_the_way(), *lib.unsorted()]

    def on_the_way_as(*stems: str) -> list[dict[str, Any]]:
        """Those that are the same video as any of *stems* (its match key, as duplicate
        detection will judge once both are in the library)."""
        keys = {k for k in (core.parse_name(s).key for s in stems if s) if k is not None}
        if not keys:
            return []
        return [i for i in in_progress() if core.parse_name(i["name"]).key in keys]

    def stems(fields: tuple[str, str, str], vocab: naming.Vocabulary,
              fill: Callable[[str, str, str], tuple[str, str, str]] | None = None) -> list[str]:
        """The name *fields* make, and the one they'd make tidied (`naming.tidied`: people
        and collection out of the title, skips and dates gone), when that differs: a library
        video is usually named the tidied way, so both are checked for duplicates."""
        def stem(f: tuple[str, str, str]) -> str:
            return naming.from_fields(*(fill(*f) if fill else f), vocab).stem
        names = [stem(fields), stem(naming.tidied(*fields, vocab))]
        return [n for i, n in enumerate(names) if n and n not in names[:i]]

    def same_as_any(names: list[str], exclude: str | None = None) -> list[str]:
        found: list[str] = []
        for n in names:
            found += [p for p in lib.same_as(n, exclude) if p not in found]
        return found

    def similar_to(names: list[str], same_as: list[str]) -> list[str]:
        """Library videos that could be the one *names* are for, beyond the ones duplicate
        detection takes for the same (*same_as*): only ever warned about."""
        same, near = lib.loose_index().find(names)
        return [p for p in (*same, *near) if p not in same_as]

    def matcher() -> Callable[[list[str]], tuple[list[str], list[str], list[dict[str, Any]]]]:
        """For the extension's checks: a function from a video's possible names to what they
        match, `(same_as, similar, on_the_way)`. Made once per request, for all its links.
        Library videos and those on their way in are matched alike, exactly and loosely. A name
        with nobody in it ("Unknown - Trailer - Clips") says too little to be sure of, so what it
        matches is only `similar`; so is a look-alike on its way in, which says so."""
        index = lib.loose_index()
        coming = in_progress()
        coming_keys = [core.parse_name(i["name"]).key for i in coming]
        coming_index = LooseIndex([(str(n), i["name"]) for n, i in enumerate(coming)])

        def match(names: list[str]) -> tuple[list[str], list[str], list[dict[str, Any]]]:
            named = [n for n in names if naming.loose_name(n).people]
            unnamed = [n for n in names if n not in named]
            same, near = index.find(names)
            same_as = list(dict.fromkeys([*same_as_any(named), *same]))
            similar = [p for p in dict.fromkeys([*same_as_any(unnamed), *near])
                       if p not in same_as]

            def with_key(stems: list[str]) -> set[int]:
                keys = {k for k in (core.parse_name(s).key for s in stems) if k is not None}
                return {n for n, k in enumerate(coming_keys) if k in keys}

            same_coming, near_coming = coming_index.find(names)
            sure = with_key(named) | {int(n) for n in same_coming}
            maybe = (with_key(unnamed) | {int(n) for n in near_coming}) - sure
            similar += [f"{coming[n]['name']} (on its way in)" for n in sorted(maybe)]
            return same_as, similar, [coming[n] for n in sorted(sure)]
        return match

    @app.get(CHECK_PATH, response_model=schemas.CheckOut, dependencies=[Depends(extension)],
             responses=_errors(401))
    def check(url: str = "", title: str = "", people: str = "", video_title: str = "",
              collection: str = "") -> dict[str, Any]:
        """What clipvault knows about a page: the name its title (and the fields read off it)
        would make, and what in the library, the downloads and the queue matches."""
        name = ""
        names: list[str]
        if title.strip() or people.strip() or video_title.strip() or collection.strip():
            vocab = mgr.vocabulary()
            _, fields = page_fields(title, None, naming.PageFields(people, video_title, collection),
                                    vocab)
            names = stems(fields, vocab, naming.fill_download)
            name = names[0] if names else ""
            # The site gave the title but no collection, and the split's is new to the library:
            # likelier the site's own name than a collection, so it mustn't rule a match out.
            if (video_title.strip() and not collection.strip()
                    and vocab.collection(fields[2]).kind == "new"):
                names += [n for n in stems((*fields[:2], ""), vocab, naming.fill_download)
                          if n not in names]
        else:
            names = []
        same_as, similar, on_the_way = matcher()(names)
        return {"library_name": mgr.library_name, "name": name, "same_as": same_as,
                "similar": similar, "on_the_way": on_the_way, "seen": mgr.seen(url),
                "active": mgr.active(url)}

    @app.post(CHECK_BATCH_PATH, response_model=schemas.CheckBatchOut,
              dependencies=[Depends(extension)], responses=_errors(401))
    def check_batch(body: CheckBatchIn) -> dict[str, Any]:
        """The links of a listing page (a channel, search results) at once, one compact state
        each: matched by link first, then by the name the link's text would make."""
        vocab = mgr.vocabulary()
        known = mgr.known([i.url for i in body.items])
        match = matcher()
        answers: list[dict[str, Any]] = []
        for item in body.items:
            seen, active = known.get(link_key(item.url), ([], [])) if item.url.strip() else ([], [])
            names: list[str] = []
            if item.title.strip():
                _, fields = page_fields(item.title, None, naming.PageFields("", "", ""), vocab)
                names = stems(fields, vocab, naming.fill_download)
            name = names[0] if names else ""
            same_as, similar, on_the_way = match(names)
            present = next((s for s in seen if s["present"]), None)
            if same_as:
                state, detail = "library", same_as[0]
            elif present:
                state, detail = "library", present["where"]
            elif active:
                state, detail = active[0]["status"], active[0]["name"]
            elif on_the_way:
                state, detail = "on_the_way", on_the_way[0]["name"]
            elif similar:   # before `gone`: a likely copy says more than the one that left
                state, detail = "similar", similar[0]
            elif seen:
                state, detail = "gone", seen[0]["name"] or seen[0]["where"]
            else:
                state, detail = "new", ""
            answers.append({"url": item.url, "state": state, "detail": detail, "name": name})
        return {"library_name": mgr.library_name, "items": answers}

    @app.post("/api/login", response_model=schemas.OkOut, responses=_errors(401, 429, 503))
    def login(body: LoginIn, request: Request) -> Response:
        try:
            token = srv.auth.login(body.password)
        except LoginRefused as exc:
            return error(exc.status, str(exc),
                         {"Retry-After": str(exc.retry_after)} if exc.retry_after else None)
        response = JSONResponse({"ok": True})
        set_session_cookie(response, request, token)
        return response

    @app.post("/api/logout", response_model=schemas.OkOut)
    def logout(_: Empty, request: Request, token: Token) -> Response:
        srv.auth.sessions.drop(token)
        response = JSONResponse({"ok": True})
        response.delete_cookie(COOKIE, path="/", httponly=True, samesite="strict",
                               secure=srv.over_https(request))
        return response

    @app.get("/api/me", response_model=schemas.Me)
    def me(request: Request, response: Response, token: Token) -> dict[str, Any]:
        """Whether this browser is logged in (an EventSource can't see a 401), and whether
        it's on the Mac itself (Open and Reveal work only there)."""
        return {"logged_in": logged_in(request, response, token),
                "local": srv.is_local(request.headers)}

    # Everything else needs a session.
    api = APIRouter(route_class=_Route, dependencies=[Depends(session)],
                    responses=_errors(400, 401, 403, 404, 409, 415, 500))

    # ── state ──

    @api.get("/api/state", response_model=schemas.State, response_model_exclude_unset=True)
    def state() -> dict[str, Any]:
        return srv.state()

    @api.get("/api/events", response_class=StreamingResponse, responses={
        200: {"content": {"text/event-stream": {}},
              "description": "`data:` messages, each a State, whenever it changes"}})
    def events() -> StreamingResponse:
        return StreamingResponse(srv.event_stream(), media_type="text/event-stream",
                                 headers={"X-Accel-Buffering": "no"})

    # ── naming ──

    @api.get("/api/suggest", response_model=schemas.Suggestions)
    def suggest(kind: str = "people", q: str = "") -> dict[str, Any]:
        if kind not in ("people", "collections"):
            raise ApiError(HTTPStatus.BAD_REQUEST, "kind is people or collections")
        return {"suggestions": mgr.vocabulary().suggest(
            "people" if kind == "people" else "collections", q)}

    @api.post("/api/name", response_model=schemas.NameOut)
    def name(body: NameIn) -> dict[str, Any]:
        vocab = mgr.vocabulary()
        n = body.named or Named()
        data, fields = page_fields(body.title, body.roles,
                                   naming.PageFields(n.people, n.title, n.collection), vocab)
        data["fields"] = dict(zip(("people", "title", "collection"), fields, strict=True))
        # One answer for the whole form: what it shows (fields) and the name it saves.
        filled = naming.fill_download(*fields) if body.fill_download else fields
        data.update(draft_json(naming.from_fields(*filled, vocab)))
        # A download is also checked tidied (`stems`): there a match only warns.
        names = (stems(fields, vocab, naming.fill_download) if body.fill_download
                 else [data["stem"]])
        data["same_as"] = same_as_any(names)
        if body.fill_download:
            data["similar"] = similar_to(names, data["same_as"])
        data["on_the_way"] = on_the_way_as(*names)
        # The pills are for the Title field, as it shows.
        data["found"] = _found(fields[1], vocab, naming.split_names(fields[0]), fields[2])
        return data

    @api.post("/api/name/fields", response_model=schemas.Draft)
    def name_fields(body: FieldsIn) -> dict[str, Any]:
        vocab = mgr.vocabulary()
        typed = (body.people, body.title, body.collection)
        # The rename form previews what a rename will do, blanks filled with "Unknown".
        fill = (naming.fill_unknown if body.fill_unknown
                else naming.fill_download if body.fill_download else None)
        fields = fill(*typed) if fill else typed
        draft = naming.from_fields(*fields, vocab)
        data = draft_json(draft)
        # Known people and collections sitting in the title: the rename form offers them.
        data["found"] = _found(fields[1], vocab, [p.text for p in draft.people],
                               draft.collection.text if draft.collection else "")
        # Only a download is also checked tidied: a rename or Keep both may differ from a
        # library video by just a date, and there a match refuses.
        names = stems(typed, vocab, fill) if body.fill_download else [draft.stem]
        data["same_as"] = same_as_any(names, body.path)
        if body.fill_download:
            data["similar"] = similar_to(names, data["same_as"])
        data["on_the_way"] = on_the_way_as(*names)
        return data

    @api.post("/api/name/accept", response_model=schemas.OkOut, responses=_errors(400))
    def accept_spelling(body: AcceptIn) -> dict[str, Any]:
        """A "did you mean" clicked: the same text is the library's spelling from now on."""
        try:
            mgr.accept_spelling(body.kind, body.text, body.spelling)
        except ValueError as exc:
            raise ApiError(HTTPStatus.BAD_REQUEST, str(exc)) from exc
        return {"ok": True}

    @api.get("/api/settings/naming", response_model=schemas.Remembered)
    def remembered() -> dict[str, Any]:
        spellings, skips = mgr.remembered()
        return {"spellings": [{"kind": k, "text": t, "spelling": s} for k, t, s in spellings
                              if k in ("people", "collection")],
                "skips": skips}

    @api.post("/api/settings/naming/forget-spelling", response_model=schemas.OkOut)
    def forget_spelling(body: ForgetIn) -> dict[str, Any]:
        """The text asks "did you mean" again."""
        mgr.forget_spelling(body.kind, body.text)
        return {"ok": True}

    @api.post("/api/settings/naming/skip", response_model=schemas.SkipOut, responses=_errors(400))
    def remember_skip(body: SkipIn) -> dict[str, Any]:
        """A person the add form's × took out: skipped from now on. Given the form's title,
        answers it without that name too, tidied as marking a person does."""
        try:
            mgr.remember_skip(body.text)
        except ValueError as exc:
            raise ApiError(HTTPStatus.BAD_REQUEST, str(exc)) from exc
        title = naming.remove_from_title(body.title, body.text) if body.title is not None else None
        return {"ok": True, "title": title}

    @api.post("/api/settings/naming/forget-skip", response_model=schemas.OkOut)
    def forget_skip(body: ForgetIn) -> dict[str, Any]:
        """The segment is guessed by position again."""
        mgr.forget_skip(body.text)
        return {"ok": True}

    @api.get("/api/about", response_model=schemas.About)
    def about() -> dict[str, Any]:
        return {"version": current_version(), "library": str(mgr.library),
                "config_dir": str(srv.auth.folder)}

    @api.get("/api/settings/extension", response_model=schemas.ExtensionToken)
    def extension_token() -> dict[str, Any]:
        return {"created": config.extension_token_created(srv.auth.folder)}

    @api.post("/api/settings/extension/token", response_model=schemas.NewToken)
    def new_extension_token(_: Empty) -> dict[str, Any]:
        """A fresh token for the browser extension; the one before stops working."""
        return {"token": config.new_extension_token(srv.auth.folder)}

    @api.post("/api/settings/extension/revoke", response_model=schemas.OkOut)
    def revoke_extension_token(_: Empty) -> dict[str, Any]:
        config.revoke_extension_token(srv.auth.folder)
        return {"ok": True}

    # ── downloads ──

    def learn_skips(page_title: str | None, roles: list[str] | None) -> None:
        """A name saved with the segment roles it was made from (`roles`, as /api/name
        answered them for `page_title`) teaches which segments to skip next time."""
        if page_title and page_title.strip() and roles is not None:
            mgr.learn_skips(page_title, roles)

    @api.get("/api/downloads/seen", response_model=schemas.SeenOut)
    def seen(url: str = "") -> dict[str, Any]:
        return {"seen": mgr.seen(url)}

    @api.post("/api/downloads", status_code=HTTPStatus.CREATED, response_model=schemas.Created)
    def add_download(body: DownloadIn) -> dict[str, Any]:
        dl = mgr.add(body.url, body.name, body.page_title, body.to_top)
        learn_skips(body.page_title, body.roles)
        return {"id": dl.id}

    @api.post("/api/downloads/bulk", status_code=HTTPStatus.CREATED,
              response_model=schemas.Added)
    def add_bulk(body: BulkIn) -> dict[str, Any]:
        return {"added": len(mgr.add_bulk(body.urls))}

    @api.post("/api/downloads/clear", response_model=schemas.Removed)
    def clear(_: Empty) -> dict[str, Any]:
        return {"removed": mgr.clear_finished()}

    @api.post("/api/clear", response_model=schemas.ClearedOut)
    def clear_all(_: Empty) -> dict[str, Any]:
        """The sidebar's Clear: finished downloads, the encode results that didn't fail and the
        finished merges that didn't fail. Failures always stay. Download-only mode has no
        pipeline, so it clears downloads only."""
        downloads = mgr.clear_finished()
        results, merges = srv.pipeline.clear_finished() if srv.pipeline is not None else (0, 0)
        return {"downloads": downloads, "results": results, "merges": merges}

    @api.post("/api/downloads/limit", response_model=schemas.LimitOut)
    def set_limit(body: LimitIn) -> dict[str, Any]:
        """Set or clear the cap on the total download speed. It's kept in config.json, and
        restarts the running downloads, which resume under their new share; any beyond the
        cap's count go back to the front of the queue."""
        limit = check_limit(body.limit_mbps)
        config.set_download_limit(limit, srv.auth.folder)
        restarted, requeued = mgr.set_limit(limit)
        return {"limit_mbps": limit, "restarted": restarted, "requeued": requeued}

    @api.post("/api/downloads/retry-failed", response_model=schemas.Retried)
    def retry_failed(_: Empty) -> dict[str, Any]:
        """Put every failed download back in the queue, their retry counts reset."""
        return {"retried": mgr.retry_failed()}

    def site_named(text: str) -> str:
        """The site a name typed in Settings, or a pasted link, stands for ('' for neither)."""
        text = text.strip()
        return lanes.site_key(text if "://" in text else f"https://{text}")

    def ytdlp_answer() -> dict[str, Any]:
        command = fetcher.build_command("<link>", Path("<folder>"), "<name>")
        return {"sites": mgr.ytdlp_options, "command": shlex.join(command)}

    @api.get("/api/settings/ytdlp", response_model=schemas.YtdlpOptions)
    def get_ytdlp_options() -> dict[str, Any]:
        return ytdlp_answer()

    @api.post("/api/settings/ytdlp", response_model=schemas.YtdlpOptions)
    def set_ytdlp_options(body: YtdlpOptionsIn) -> dict[str, Any]:
        """One site's extra yt-dlp options, replacing its last ones; none drops the site."""
        site = site_named(body.site)
        if not site:
            raise ApiError(HTTPStatus.BAD_REQUEST, "give a site, like youtube.com")
        text = body.options.strip()
        try:
            options = ytdlp_options.parse(text)
        except ytdlp_options.OptionError as exc:
            raise ApiError(HTTPStatus.BAD_REQUEST, str(exc)) from exc
        if problem := fetcher.check_options(options):
            raise ApiError(HTTPStatus.BAD_REQUEST, f"yt-dlp says: {problem}")
        sites = {s: t for s, t in mgr.ytdlp_options.items() if s != site}
        if options:
            sites[site] = text
        config.set_ytdlp_options(sites, srv.auth.folder)
        mgr.set_ytdlp_options(sites)
        return ytdlp_answer()

    @api.post("/api/downloads/site-max", response_model=schemas.SiteMax)
    def set_site_max(body: SiteMaxIn) -> dict[str, Any]:
        """The most downloads at once from one site: the default (no `site`), or one site's
        own (`max` null drops it back to the default)."""
        default, sites = mgr.site_max, dict(mgr.site_maxes)
        site = site_named(body.site)
        if not site:
            if body.max is None:
                raise ApiError(HTTPStatus.BAD_REQUEST, "give the most at once")
            default = body.max
        elif body.max is None:
            sites.pop(site, None)
        else:
            sites[site] = body.max
        config.set_site_max(default, sites, srv.auth.folder)
        mgr.set_site_max(default, sites)
        return {"site_max": default, "site_maxes": sites}

    @api.post("/api/settings/disk", response_model=schemas.DiskWarn)
    def set_disk_warn(body: DiskWarnIn) -> dict[str, Any]:
        """When the page warns about free space. Warnings only: nothing ever waits for space."""
        if body.critical_percent > body.low_percent or body.critical_gb > body.low_gb:
            raise ApiError(HTTPStatus.BAD_REQUEST, "the critical limits must be below the low ones")
        limits = core.DiskWarn(body.low_percent, body.low_gb, body.critical_percent,
                               body.critical_gb)
        config.set_disk_warn(limits, srv.auth.folder)
        srv.disk.set_warn(limits)
        mgr.notify()
        return asdict(limits)

    @api.post("/api/settings/copies", response_model=schemas.CopyPreference)
    def set_copy_preference(body: CopyPreferenceIn) -> dict[str, Any]:
        """Which of several copies of a video to prefer: the best quality or the smaller file.
        It changes what the page ticks and suggests, never what the pipeline does."""
        config.set_copy_preference(body.prefer, srv.auth.folder)
        lib.prefer = body.prefer
        mgr.notify()
        return {"prefer": body.prefer}

    @api.post("/api/settings/sent-link", response_model=schemas.SentLink)
    def set_sent_link(body: SentLinkIn) -> dict[str, Any]:
        """What the Add form does with a link the extension sends while it holds another."""
        config.set_sent_link(body.choice, srv.auth.folder)
        srv.sent_link = body.choice
        mgr.notify()
        return {"choice": body.choice}

    @api.post("/api/settings/keep-screen-on", response_model=schemas.KeepScreenOn)
    def set_keep_screen_on(body: KeepScreenOnIn) -> dict[str, Any]:
        """Keep the Mac's screen on while something downloads. Applies at once."""
        config.set_keep_screen_on(body.on, srv.auth.folder)
        mgr.keep_screen_on = body.on
        mgr.notify()
        return {"on": body.on}

    @api.post("/api/downloads/auto-retry", response_model=schemas.AutoRetryOut)
    def set_auto_retry(body: AutoRetryIn) -> dict[str, Any]:
        """Turn automatic retries of failed downloads on or off. It's kept in config.json;
        off drops the downloads waiting for a retry straight into failed."""
        config.set_auto_retry(body.on, srv.auth.folder)
        return {"on": body.on, "failed": mgr.set_auto_retry(body.on)}

    def keeper() -> Keeper:
        if srv.keeper is None:
            raise ApiError(HTTPStatus.CONFLICT, "this run of clipvault doesn't manage where "
                           "the database lives (a dry run, or one without the library's lock)")
        return srv.keeper

    @api.post("/api/settings/storage", response_model=schemas.Storage, responses=_errors(409))
    def set_storage(body: StorageIn) -> dict[str, Any]:
        """Keep the library's database on this Mac or on its disk. The pipeline pauses the
        downloads, moves it and carries on (backup.Keeper.request_switch); this waits for it.
        409 when it can't (the disk away, the copies in conflict) or failed."""
        try:
            keeper().request_switch(body.mode)
        except TimeoutError as exc:
            raise ApiError(HTTPStatus.CONFLICT, str(exc)) from exc
        return keeper().snapshot()

    @api.post("/api/storage/keep", response_model=schemas.Storage, responses=_errors(409))
    def keep_copy(body: KeepIn) -> dict[str, Any]:
        """Settle a conflict: keep this Mac's copy of the database or the disk's. The other goes
        to the Trash (backup.Keeper.resolve_conflict); this waits for it. Keeping the disk's
        loses this Mac's pending edits, so `drop` has to name them all."""
        if body.keep == "disk":
            with lib.lock:
                lib.pending.confirm(lib.db.pending_edits(), body.drop)
        try:
            keeper().resolve_conflict(body.keep)
        except TimeoutError as exc:
            raise ApiError(HTTPStatus.CONFLICT, str(exc)) from exc
        return keeper().snapshot()

    @api.post("/api/settings/download-folder", response_model=schemas.DownloadFolderOut,
              responses=_errors(400))
    def set_download_folder(body: DownloadFolderIn) -> dict[str, Any]:
        """The folder on this Mac downloads go to while the library's disk is away (null or
        "": none, and downloads wait for the disk). Only for a library that keeps its
        database on this Mac. 400 says why a folder can't be used."""
        try:
            folder = mgr.set_download_folder(body.path or None)
        except StoreError as exc:
            raise ApiError(HTTPStatus.BAD_REQUEST, str(exc)) from exc
        return {"download_folder": str(folder) if folder is not None else None}

    @api.post("/api/downloads/import", response_model=schemas.Imported)
    def import_waiting(_: Empty) -> dict[str, Any]:
        moved, problems = mgr.import_waiting()
        return {"moved": moved, "problems": problems}

    @api.delete("/api/downloads/{download_id}", response_model=schemas.OkOut)
    def remove(download_id: int) -> dict[str, Any]:
        mgr.remove(download_id)
        return {"ok": True}

    @api.post("/api/downloads/{download_id}/retry", response_model=schemas.OkOut)
    def retry(download_id: int, _: Empty) -> dict[str, Any]:
        mgr.retry(download_id)
        return {"ok": True}

    @api.post("/api/downloads/{download_id}/move", response_model=schemas.OkOut,
              responses=_errors(400, 404, 409))
    def move_download(download_id: int, body: MoveIn) -> dict[str, Any]:
        """Move a download waiting in the queue: top (next to start), up, down, bottom."""
        mgr.move(download_id, body.to)
        return {"ok": True}

    @api.post("/api/downloads/pause-all", response_model=schemas.Paused)
    def pause_all(_: Empty) -> dict[str, Any]:
        """Pause every queued and running download (partial files kept)."""
        return {"count": mgr.pause_all()}

    @api.post("/api/downloads/resume-all", response_model=schemas.Paused)
    def resume_all(_: Empty) -> dict[str, Any]:
        """Resume every paused download, each at its place in its site's line."""
        return {"count": mgr.resume_all()}

    @api.post("/api/downloads/{download_id}/pause", response_model=schemas.OkOut,
              responses=_errors(404, 409))
    def pause_download(download_id: int, _: Empty) -> dict[str, Any]:
        mgr.pause(download_id)
        return {"ok": True}

    @api.post("/api/downloads/{download_id}/resume", response_model=schemas.OkOut,
              responses=_errors(404, 409))
    def resume_download(download_id: int, _: Empty) -> dict[str, Any]:
        mgr.resume(download_id)
        return {"ok": True}

    @api.post("/api/downloads/{download_id}/cancel", response_model=schemas.OkOut)
    def cancel(download_id: int, _: Empty) -> dict[str, Any]:
        mgr.cancel(download_id)
        return {"ok": True}

    @api.post("/api/downloads/{download_id}/name", response_model=schemas.OkOut)
    def name_item(download_id: int, body: NameItemIn) -> dict[str, Any]:
        mgr.name_item(download_id, body.name, body.page_title)
        learn_skips(body.page_title, body.roles)
        return {"ok": True}

    # ── the pipeline ──

    def pipeline() -> PipelineStatus:
        if srv.pipeline is None:
            raise ApiError(HTTPStatus.CONFLICT, "there is no pipeline to ask")
        return srv.pipeline

    @api.post("/api/pipeline/pause", response_model=schemas.OkOut)
    def pause(_: Empty) -> dict[str, Any]:
        pipeline().pause()
        return {"ok": True}

    @api.post("/api/pipeline/stop", response_model=schemas.OkOut)
    def stop_now(_: Empty) -> dict[str, Any]:
        pipeline().stop_now()
        return {"ok": True}

    @api.post("/api/pipeline/resume", response_model=schemas.OkOut)
    def resume(_: Empty) -> dict[str, Any]:
        pipeline().resume()
        return {"ok": True}

    @api.post("/api/pipeline/move", response_model=schemas.OkOut, responses=_errors(400, 409))
    def move_file_in_batch(body: MoveFileIn) -> dict[str, Any]:
        """Move a file waiting to be encoded: top (encoded next), up, down, bottom."""
        pipeline().move(body.file, body.to)
        return {"ok": True}

    @api.post("/api/pipeline/clear-recent", response_model=schemas.OkOut)
    def clear_recent(_: Empty) -> dict[str, Any]:
        pipeline().clear_recent()
        return {"ok": True}

    # ── the library ──

    @api.get("/api/library/in-progress", response_model=schemas.InProgressList)
    def library_in_progress() -> dict[str, Any]:
        """Videos on their way in: the Library tab lists them above what the library holds."""
        return {"items": in_progress()}

    @api.get("/api/library", response_model=schemas.LibraryPage,
             response_model_exclude_unset=True)
    def library(view: str = "all", q: str = "", person: str = "", collection: str = "",
                resolution: str = "", tag: str = "", offset: str = "", sort: str = "",
                order: str = "", person_has: str = "",
                collection_has: str = "", subtitles: str = "") -> dict[str, Any]:
        """A page of videos. `person` and `collection` match a whole name (picked from the
        lists); `person_has` and `collection_has` any name containing what was typed.
        `person` may be several names, separated by commas: videos with all of them.
        `subtitles` is `yes` (a subtitle track in the file) or `no`."""
        try:
            start = max(0, int(offset or 0))
        except ValueError as exc:
            raise ApiError(HTTPStatus.BAD_REQUEST, "offset is a number") from exc
        if order not in ("", "asc", "desc"):
            raise ApiError(HTTPStatus.BAD_REQUEST, "order is asc or desc")
        return lib.query(view or "all", q, person, collection, resolution, tag, start,
                         sort=sort or "name", desc=None if not order else order == "desc",
                         person_has=person_has, collection_has=collection_has,
                         subtitles=subtitles)

    @api.get("/api/library/video", response_model=schemas.VideoDetail,
             response_model_exclude_unset=True)
    def video(path: str = "", video_id: VideoId = None) -> dict[str, Any]:
        return lib.video(lib.resolve(path, video_id))

    @api.get("/api/library/media", response_model=schemas.MediaOut)
    def media(path: str = "", video_id: VideoId = None) -> dict[str, Any]:
        """A video's codec, bitrates, frame rate and audio, read from its file."""
        return {"media": lib.media(lib.resolve(path, video_id))}

    def image(path: str, video_id: int | None, strip: bool) -> Response:
        try:
            target = lib.resolve(path, video_id)
            data = (lib.filmstrip if strip else lib.thumbnail)(target)
        except LibraryError as exc:
            raise ApiError(HTTPStatus.NOT_FOUND, str(exc)) from exc
        return Response(data, media_type="image/jpeg")

    @api.get("/api/thumb", response_class=Response, responses=_JPEG)
    def thumb(path: str = "", video_id: VideoId = None) -> Response:
        return image(path, video_id, strip=False)

    @api.get("/api/strip", response_class=Response, responses=_JPEG)
    def strip(path: str = "", video_id: VideoId = None) -> Response:
        return image(path, video_id, strip=True)

    @api.get("/api/frame", response_class=Response, responses=_JPEG)
    def frame(path: str = "", video_id: VideoId = None,
              at: float = Query(0, ge=0, allow_inf_nan=False,
                                description="Seconds into the video")) -> Response:
        """One frame at the file's own resolution, for comparing copies by eye."""
        try:
            data = lib.frame(lib.resolve(path, video_id), at)
        except DiskAway as exc:
            raise ApiError(HTTPStatus.CONFLICT, str(exc)) from exc
        except LibraryError as exc:
            raise ApiError(HTTPStatus.NOT_FOUND, str(exc)) from exc
        return Response(data, media_type="image/jpeg")

    @api.get("/api/library/download", response_class=FileResponse, responses={
        200: {"content": {"video/*": {}}, "description": "The whole file"},
        206: {"content": {"video/*": {}}, "description": "The byte range asked for"}})
    def download(path: str = "", video_id: VideoId = None) -> FileResponse:
        """The video file itself, streamed with HTTP Range so a browser can play it and
        seek: what Play becomes off the Mac. Only files the library knows."""
        try:
            file, filename = lib.file(lib.resolve(path, video_id))
        except DiskAway as exc:
            raise ApiError(HTTPStatus.CONFLICT, str(exc)) from exc
        except LibraryError as exc:
            raise ApiError(HTTPStatus.NOT_FOUND, str(exc)) from exc
        return FileResponse(file, filename=filename, content_disposition_type="inline")

    @api.get("/api/library/parts", response_model=schemas.PartsOut)
    def part_groups() -> dict[str, Any]:
        return {"groups": lib.part_groups()}

    @api.get("/api/library/duplicates", response_model=schemas.DuplicatesOut)
    def duplicates(q: str = "", sort: str = "space",
                   offset: int = Query(0, ge=0)) -> dict[str, Any]:
        """The files that look like one video, a page of whole sets at a time, each with the
        copy worth keeping. `sort` is `space` (the most freed first) or `name`."""
        in_range(offset)
        return lib.duplicates(q, sort, offset)

    @api.post("/api/library/duplicates/dismiss", response_model=schemas.OkOut)
    def dismiss_duplicates(body: IdsIn) -> dict[str, Any]:
        in_range(*body.ids)
        lib.dismiss_duplicates(body.ids)
        return {"ok": True}

    @api.post("/api/library/duplicates/restore", response_model=schemas.OkOut)
    def restore_duplicates(body: IdsIn) -> dict[str, Any]:
        """Take back a dismissal of exactly these `ids`; nothing to take back is fine."""
        in_range(*body.ids)
        lib.restore_duplicates(body.ids)
        return {"ok": True}

    @api.post("/api/library/parts/dismiss", response_model=schemas.OkOut)
    def dismiss_parts(body: IdsIn) -> dict[str, Any]:
        in_range(*body.ids)
        lib.dismiss_parts(body.ids)
        return {"ok": True}

    @api.post("/api/library/merge/plan", response_model=schemas.MergePlan)
    def merge_plan(body: IdsIn) -> dict[str, Any]:
        in_range(*body.ids)
        return lib.merge_plan(body.ids)

    @api.post("/api/library/merge", status_code=HTTPStatus.CREATED,
              response_model=schemas.MergeOut)
    def merge(body: MergeIn) -> dict[str, Any]:
        in_range(*body.ids)
        job = lib.queue_merge(body.ids, body.people, body.title, body.collection, body.drop)
        return changed({"queued": job is None, "job": job})

    @api.post("/api/library/merge/{job_id}/discard", response_model=schemas.OkOut)
    def discard_merge(job_id: int, _: Empty) -> dict[str, Any]:
        in_range(job_id)
        lib.discard_merge(job_id)
        return {"ok": True}

    @api.post("/api/library/merge/{job_id}/forget", response_model=schemas.OkOut)
    def forget_merge(job_id: int, _: Empty) -> dict[str, Any]:
        in_range(job_id)
        if srv.pipeline is not None:
            srv.pipeline.forget_merge(job_id)
        return {"ok": True}

    @api.get("/api/library/compare", response_model=schemas.CompareOut,
             response_model_exclude_unset=True, responses=_errors(404, 409))
    def compare(id: Annotated[list[int], Query(min_length=2)]) -> dict[str, Any]:
        """Library videos by `id` (given once for each), side by side: what Review shows, for
        any two or more, and which to keep."""
        in_range(*id)
        return lib.compare([lib.resolve(video_id=i) for i in id])

    @api.get("/api/library/review", response_model=schemas.ReviewOut)
    def review() -> dict[str, Any]:
        return {"items": lib.review_items()}

    def changed(answer: dict[str, Any]) -> dict[str, Any]:
        """Wake the event stream: the pending list may have changed."""
        mgr.notify()
        return answer

    @api.post("/api/library/decide", response_model=schemas.EditOut)
    def decide(body: DecideIn) -> dict[str, Any]:
        queued = lib.decide(lib.resolve(body.path, body.id), body.keep, body.people, body.title,
                            body.collection, body.drop)
        return changed({"ok": True, "queued": queued})

    def on_the_mac(request: Request) -> None:
        """Open and Reveal run `open` on the Mac: from a phone, the video would start playing
        on the Mac's screen. Only a request the Mac's own browser sent (is_local); Download is
        the way from anywhere else."""
        if not srv.is_local(request.headers):
            raise ApiError(HTTPStatus.FORBIDDEN,
                           "Open and Show in Finder work only on the Mac itself — use Download")

    @api.post("/api/library/open", response_model=schemas.OkOut)
    def open_file(body: PathIn, request: Request) -> dict[str, Any]:
        on_the_mac(request)
        lib.open(lib.resolve(body.path, body.id))
        return {"ok": True}

    @api.post("/api/library/reveal", response_model=schemas.OkOut)
    def reveal(body: PathIn, request: Request) -> dict[str, Any]:
        on_the_mac(request)
        lib.open(lib.resolve(body.path, body.id), reveal=True)
        return {"ok": True}

    @api.post("/api/library/rename", response_model=schemas.RenamedVideo)
    def rename(body: RenameIn) -> dict[str, Any]:
        return changed(lib.rename(lib.resolve(body.path, body.id), body.people, body.title,
                                  body.collection, body.drop))

    @api.post("/api/library/trash", response_model=schemas.EditOut)
    def trash(body: TrashIn) -> dict[str, Any]:
        queued = lib.trash(lib.resolve(body.path, body.id), body.drop)
        return changed({"ok": True, "queued": queued})

    @api.post("/api/library/trash-many", response_model=schemas.TrashManyOut)
    def trash_many(body: TrashManyIn) -> dict[str, Any]:
        """Move several videos to the Trash (never deleted), each as /api/library/trash
        would; one that can't go is reported in its result and the others still go. With
        `keep` (the copy they lose to), a 409 and nothing goes when its file isn't there; with
        `rename` too, that copy then gets the name."""
        in_range(*body.ids)
        if body.keep is not None:
            in_range(body.keep)
        if body.rename is not None:
            if body.keep is None:
                raise ApiError(HTTPStatus.BAD_REQUEST, "rename is for the copy to keep")
            name = body.rename
            return changed(lib.keep_only(body.ids, body.keep,
                                         (name.people, name.title, name.collection), body.drop))
        return changed({"results": lib.trash_many(body.ids, body.keep, body.drop)})

    @api.get("/api/library/pending", response_model=schemas.PendingOut)
    def pending() -> dict[str, Any]:
        """The edits made while the library's disk was away, in the order they'll be applied."""
        return {"edits": lib.pending_edits()}

    @api.delete("/api/library/pending/{edit_id}", response_model=schemas.OkOut)
    def remove_pending(edit_id: int) -> dict[str, Any]:
        in_range(edit_id)
        lib.remove_pending(edit_id)
        return changed({"ok": True})

    @api.post("/api/library/pending/apply", response_model=schemas.AppliedOut)
    def apply_pending(_: Empty) -> dict[str, Any]:
        """Carry the pending edits out. One that can't be done stays, with why in `error`."""
        if srv.keeper is not None and srv.keeper.conflict is not None:
            raise ApiError(HTTPStatus.CONFLICT, "the database's copies disagree: keep one of "
                           "them first")
        try:
            return lib.apply_pending()
        finally:
            mgr.notify()

    app.include_router(api)

    # The web app, last so no API route is shadowed. Its files and every client-side route
    # (/add, /downloads, /encoding, /library?..., /review, /login) need no session: they are
    # code, and the app itself asks /api/me and shows its own /login. Unknown /api paths and
    # missing assets stay 404.
    @app.get("/{path:path}", include_in_schema=False)
    def web_app(path: str) -> Response:
        if path == "api" or path.startswith("api/") or path.startswith("assets/"):
            file = _app_file(app_dir(), path) if path.startswith("assets/") else None
            if file is None:
                return error(HTTPStatus.NOT_FOUND, "no such endpoint")
            return FileResponse(file)
        root = app_dir()
        file = _app_file(root, path)
        if file is None:
            file = _app_file(root, "index.html")
        if file is None:
            return Response(MISSING_APP, status_code=HTTPStatus.SERVICE_UNAVAILABLE,
                            media_type=_HTML)
        return FileResponse(file)

    return app


# ── the server ───────────────────────────────────────────────────────


class _UvicornLog(logging.Handler):
    """uvicorn's own errors as one line each; its info and warnings (a client sending
    garbage, a hang-up) aren't worth the pipeline display's space."""

    def emit(self, record: logging.LogRecord) -> None:
        warn(f"Web page: {record.getMessage()}")


def _quiet_uvicorn() -> None:
    for name in ("uvicorn", "uvicorn.error", "uvicorn.access"):
        logger = logging.getLogger(name)
        logger.handlers = [_UvicornLog()] if name == "uvicorn.error" else []
        logger.setLevel(logging.ERROR)
        logger.propagate = False


def _bind(port: int) -> socket.socket:
    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        sock.bind(("127.0.0.1", port))
        sock.listen(128)
    except OSError:
        sock.close()
        raise
    return sock


class ClipvaultServer:
    """The app, its listening socket (bound on construction, so a busy port shows at once)
    and the uvicorn thread serving it."""

    def __init__(self, manager: DownloadManager, port: int = DEFAULT_PORT,
                 pipeline: PipelineStatus | None = None, hosts: Iterable[str] = (),
                 auth: Auth | None = None) -> None:
        self.manager = manager
        self.auth = auth or Auth()
        # Kept in config.json beside the password, so it's the page's setting on every device.
        try:
            manager.auto_retry = config.auto_retry(self.auth.folder)
        except config.ConfigError as exc:
            warn(f"{exc} — failed downloads won't be retried automatically")
        try:
            manager.set_site_max(*config.site_max(self.auth.folder))
            manager.set_ytdlp_options(config.ytdlp_options(self.auth.folder))
        except config.ConfigError:
            pass   # reported above
        self.pipeline = pipeline   # None only in tests
        # The library's disk, and the Mac download folder's (when it has one).
        limits: core.DiskWarn | None = None
        try:
            limits = config.disk_warn(self.auth.folder)
        except config.ConfigError:
            pass   # an unreadable config.json is reported where it matters
        self.disk = DiskMeter(self._disk_folders, limits)
        manager.folder_changed = self.disk.refresh
        self.library = Library(manager.library, manager.db, manager.lock, pipeline,
                               store=manager.store)
        self.sent_link = "ask"   # what the Add form does with a link sent while it's busy
        try:
            self.library.prefer = config.copy_preference(self.auth.folder)
            self.sent_link = config.sent_link(self.auth.folder)
            manager.keep_screen_on = config.keep_screen_on(self.auth.folder)
        except config.ConfigError:
            pass   # reported above
        self.stopping = threading.Event()
        self.indexer: Indexer | None = None   # set by whoever runs one
        # Backs a database kept on the Mac up to the disk (backup.py); set by whoever runs one.
        self.keeper: Keeper | None = None
        self.hosts = frozenset(hosts) - LOCAL_HOSTS   # names besides localhost, normalised
        self.socket = _bind(port)
        self.server_address: tuple[str, int] = self.socket.getsockname()[:2]
        self.app = create_app(self)
        self._uvicorn: uvicorn.Server | None = None
        self._thread: threading.Thread | None = None

    def _disk_folders(self) -> list[tuple[str, Path]]:
        """What the disk meter measures: the library's disk and, when it has one, the Mac
        download folder (DiskMeter.refresh after changing it)."""
        manager = self.manager
        folders = [(manager.library_name, manager.library)]
        if manager.folder is not None:
            folders.append(("Downloads on this Mac", manager.folder))
        return folders

    @property
    def port(self) -> int:
        return self.server_address[1]

    @property
    def url(self) -> str:
        return f"http://localhost:{self.port}/"

    # ── who may ask ──

    def host_allowed(self, host: str) -> bool:
        """The Host header names this server: localhost on its own port, or a configured
        name (on any port: `tailscale serve` may publish it on another HTTPS port)."""
        name, port = split_host(host)
        if name in LOCAL_HOSTS:
            return port == self.port
        return name in self.hosts

    def is_local(self, headers: Headers) -> bool:
        """The request comes from a browser on the Mac itself: its Host is localhost and no
        proxy forwarded it. The Host alone isn't enough: `tailscale serve` routes by the TLS
        name and passes on whatever Host the client wrote, `localhost:8642` included."""
        return (split_host(headers.get("host", ""))[0] in LOCAL_HOSTS
                and not any(name in headers for name in _FORWARDED))

    def over_https(self, request: Request) -> bool:
        """Whether the browser reached the page over HTTPS, so the session cookie can be
        `Secure`. uvicorn itself only speaks HTTP: HTTPS is `tailscale serve` in front of it,
        which forwards to 127.0.0.1 with `X-Forwarded-Proto: https` and the ts.net Host. A
        configured name is only ever reached that way; the header is trusted for this alone
        because `Secure` only restricts the cookie, so a forged one hurts no one but its
        sender. On localhost the cookie stays plain: some browsers refuse a `Secure` cookie
        over http://localhost."""
        proto = request.headers.get("x-forwarded-proto", "").split(",")[0].strip().lower()
        return (request.url.scheme == "https" or proto == "https"
                or not self.is_local(request.headers))

    def origin_allowed(self, origin: str, headers: Headers) -> bool:
        """The page that sent it is this server's own: the same host and port, over http
        on the Mac and https under a configured name."""
        parts = urlsplit(origin)
        host = headers.get("host", "")
        scheme = "http" if self.is_local(headers) else "https"
        return parts.scheme == scheme and parts.netloc.lower() == host.strip().lower()

    # ── what the page shows ──

    def state(self) -> dict[str, Any]:
        """Everything the page shows: the downloads, and the pipeline when there is one."""
        state = self.manager.snapshot()
        state["pipeline"] = self.pipeline.snapshot() if self.pipeline is not None else None
        state["review_count"] = self.library.review_count()
        state["index"] = self.indexer.snapshot() if self.indexer is not None else None
        state["disk"] = {"disks": self.disk.snapshot(), "warn": asdict(self.disk.warn)}
        state["copy_preference"] = self.library.prefer
        state["sent_link"] = self.sent_link
        state["keep_screen_on"] = self.manager.keep_screen_on
        state["storage"] = (self.keeper.snapshot() if self.keeper is not None
                            else storage_state(self.manager.store))
        state["pending"] = self.library.pending_state()
        return state

    async def event_stream(self) -> AsyncIterator[bytes]:
        mgr = self.manager
        seen = -1
        last_sent = 0.0
        last_write = time.monotonic()
        while not self.stopping.is_set():
            version = await run_in_threadpool(mgr.wait_for_change, seen, EVENT_SLICE)
            if self.stopping.is_set():
                return
            if version == seen:
                if time.monotonic() - last_write >= KEEPALIVE:
                    yield b": keepalive\n\n"
                    last_write = time.monotonic()
                continue
            pause = EVENT_INTERVAL - (time.monotonic() - last_sent)
            if pause > 0:
                await anyio.sleep(pause)
            state = await run_in_threadpool(self.state)
            seen = state["version"]
            yield f"data: {json.dumps(state)}\n\n".encode()
            last_sent = last_write = time.monotonic()

    # ── running ──

    def start(self) -> threading.Thread:
        _quiet_uvicorn()
        config = uvicorn.Config(
            self.app, log_config=None, access_log=False, lifespan="off", http="h11",
            ws="none", loop="asyncio",
            # Behind `tailscale serve` every request comes from 127.0.0.1, with X-Forwarded-*
            # headers anything local could forge: nothing is taken from them.
            proxy_headers=False,
            # An open event stream ends within EVENT_SLICE of stop(); this is the backstop.
            timeout_graceful_shutdown=2,
        )
        server = uvicorn.Server(config)
        self._uvicorn = server
        thread = threading.Thread(target=server.run, kwargs={"sockets": [self.socket]},
                                  name="clipvault-web", daemon=True)
        thread.start()
        self._thread = thread
        deadline = time.monotonic() + 10
        while not server.started and thread.is_alive() and time.monotonic() < deadline:
            time.sleep(0.01)
        return thread

    def stop(self) -> None:
        self.stopping.set()
        if self._uvicorn is not None and self._thread is not None:
            self._uvicorn.should_exit = True
            self._thread.join(5)
            if self._thread.is_alive():
                self._uvicorn.force_exit = True
                self._thread.join(2)
        self.socket.close()


def port_busy(exc: OSError) -> bool:
    return exc.errno == errno.EADDRINUSE


def bind_server(manager: DownloadManager, port: int = DEFAULT_PORT,
                pipeline: PipelineStatus | None = None, tries: int = PORT_TRIES,
                hosts: Iterable[str] = (), auth: Auth | None = None) -> ClipvaultServer:
    """A server on *port*, or on the next free one after it when it's taken (another
    library's clipvault, or anything else). Any error but a busy port is raised as it is, and
    so is the last busy port's when none of the *tries* ports was free."""
    last = min(port + tries, 65536) - 1
    for candidate in range(port, last + 1):
        try:
            return ClipvaultServer(manager, candidate, pipeline=pipeline, hosts=hosts,
                                   auth=auth)
        except OSError as exc:
            if not port_busy(exc) or candidate == last:
                raise
    raise AssertionError("unreachable: the last try re-raises")
