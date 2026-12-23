"""clipvault's web server and download manager, driven over HTTP against a fake yt-dlp."""

from __future__ import annotations

import http.client
import json
import os
import shutil
import sys
import threading
import time
from urllib.parse import quote

import pytest
from conftest import fake_starts, session_cookie
from fastapi.testclient import TestClient

from clipvault import config, fetcher
from clipvault.db import Download, LibraryDB, Video
from clipvault.downloads import DownloadManager, move_file
from clipvault.server import ClipvaultServer
from clipvault.status import DiskMeter, PipelineStatus

FAKE_YTDLP = """\
#!{python}
import pathlib, sys, time
args = sys.argv[1:]
url = args[-1]
if "--print" in args:
    if "notitle" in url:
        print("ERROR: no title here", file=sys.stderr)
        sys.exit(1)
    print("Fetched - Title - " + url.rsplit("/", 1)[-1])
    sys.exit(0)
if "fail" in url:
    print("ERROR: simulated failure", flush=True)
    sys.exit(1)
template = args[args.index("-o") + 1]
out = pathlib.Path(template.replace("%(title)s", "Video Title").replace("%(ext)s", "mp4")
                   .replace("%%", "%"))
partial = out.with_name(out.name + ".part")
for pct in (20, 60, 100):
    print(f"[download]  {{pct}}.0% of 1.00MiB at 3.00MiB/s ETA 00:01", flush=True)
    partial.write_text(url)
    time.sleep(2 if "slow" in url else 0.05)
partial.rename(out)
out.with_suffix(".en.vtt").write_text("WEBVTT")
"""



@pytest.fixture
def fake_ytdlp(tmp_path, monkeypatch):
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    script = bin_dir / "yt-dlp"
    script.write_text(FAKE_YTDLP.format(python=sys.executable))
    script.chmod(0o755)
    monkeypatch.setenv("PATH", f"{bin_dir}{os.pathsep}{os.environ['PATH']}")


class Client:
    """The API through FastAPI's TestClient (no socket), as the page on 127.0.0.1 asks."""

    def __init__(self, server: ClipvaultServer, logged_in: bool = True) -> None:
        self.server = server
        self.port = server.server_address[1]
        self.http = TestClient(server.app, base_url=f"http://127.0.0.1:{self.port}",
                               headers=session_cookie(server) if logged_in else {},
                               follow_redirects=False)

    def request(self, method: str, path: str, body=None, headers=None):
        hdrs = dict(headers or {})
        content = None
        if body is not None:
            content = json.dumps(body).encode()
            hdrs.setdefault("Content-Type", "application/json")
        res = self.http.request(method, path, content=content, headers=hdrs)
        try:
            return res.status_code, res.json()
        except ValueError:
            return res.status_code, res.content

    def get(self, path, **kw):
        return self.request("GET", path, **kw)

    def post(self, path, body=None, **kw):
        return self.request("POST", path, body if body is not None else {}, **kw)

    def state(self):
        return self.get("/api/state")[1]

    def downloads(self):
        return self.state()["downloads"]


def until(condition, timeout: float = 10):
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        if condition():
            return
        time.sleep(0.05)
    raise AssertionError("timed out waiting")


@pytest.fixture
def library(tmp_path):
    root = tmp_path / "lib"
    root.mkdir()
    with LibraryDB.open(root) as db:
        db.upsert(Video(path="Lemonade Stand/DougDoug, Atrioc - Old - Lemonade Stand.mp4"))
    return root


@pytest.fixture
def serve(library):
    """Start a server on a free port: serve() → (client, manager)."""
    started = []

    def start(title_fetcher=None, hosts=(), listen=False,
              pipeline: PipelineStatus | None = None):
        db = LibraryDB.open(library, shared=True)
        kwargs = {"title_fetcher": title_fetcher} if title_fetcher else {}
        manager = DownloadManager(library, db, workers=2, **kwargs)
        server = ClipvaultServer(manager, port=0, hosts=hosts, pipeline=pipeline)
        manager.start()
        if listen:
            server.start()
        started.append((server, manager, db))
        return Client(server), manager

    yield start
    for server, manager, db in started:
        server.stop()
        manager.shutdown()
        db.close()


# ── naming over the API ────────────────────────────────────────────────


def test_the_app_is_served(serve, built_app):
    client, _ = serve()
    for path in ("/", "/add", "/downloads", "/encoding", "/library?person=Alice", "/review",
                 "/login"):
        status, body = client.get(path)
        assert status == 200 and b'<div id="root">' in body, path
    status, body = client.get("/assets/index-abc.js")
    assert status == 200 and b"console.log" in body


def test_naming_guesses_roles_from_the_library(serve):
    client, _ = serve()
    status, data = client.post("/api/name", {
        "title": "dougdoug - Atri-oc - The Conspiracy Episode - Part 1 - Lemonade Stand | YouTube"})
    assert status == 200
    assert [s["role"] for s in data["segments"]] == [
        "people", "people", "title", "title", "collection", "skip"]
    assert [(p["text"], p["match"], p["suggestion"]) for p in data["people"]] == [
        ("DougDoug", "exact", ""), ("Atri-oc", "loose", "Atrioc")]
    assert data["stem"] == ("DougDoug, Atri-oc - The Conspiracy Episode - Part 1 - "
                            "Lemonade Stand")
    assert data["complete"]


def test_naming_with_chosen_roles_and_with_fields(serve):
    client, _ = serve()
    _, data = client.post("/api/name", {"title": "A - B - C", "roles": ["title", "collection", "people"]})
    assert data["stem"] == "C - A - B"
    _, data = client.post("/api/name", {"title": "A - B", "roles": ["nonsense", "x"]})
    assert [s["role"] for s in data["segments"]] == ["people", "title"]   # bad roles: guessed
    _, data = client.post("/api/name/fields", {"people": "Alice", "title": "T", "collection": ""})
    assert data["problems"] == ["no collection — clipvault won't be able to sort it"]
    _, data = client.post("/api/name/fields", {"people": "", "title": "T", "collection": "",
                                               "fill_download": True})
    assert data["stem"] == "Unknown - T - Clips"
    assert data["complete"]


def test_an_accepted_suggestion_is_applied_from_then_on(serve):
    client, _ = serve()
    fields = {"people": "Atri-oc", "title": "T", "collection": "Lemonade Stand"}
    _, data = client.post("/api/name/fields", fields)
    assert [(p["text"], p["match"]) for p in data["people"]] == [("Atri-oc", "loose")]
    # Only what the library suggests for that text can be accepted.
    assert client.post("/api/name/accept", {"kind": "people", "text": "Atri-oc",
                                            "spelling": "DougDoug"})[0] == 400
    assert client.post("/api/name/accept", {"kind": "bogus", "text": "Atri-oc",
                                            "spelling": "Atrioc"})[0] == 400
    assert client.post("/api/name/accept", {"kind": "people", "text": "Atri-oc",
                                            "spelling": "Atrioc"}) == (200, {"ok": True})
    _, data = client.post("/api/name/fields", fields)
    assert [(p["text"], p["match"]) for p in data["people"]] == [("Atrioc", "exact")]
    assert data["stem"] == "Atrioc - T - Lemonade Stand"

    # Listed in the settings, and forgotten from there.
    _, remembered = client.get("/api/settings/naming")
    assert remembered["spellings"] == [{"kind": "people", "text": "Atri-oc", "spelling": "Atrioc"}]
    assert client.post("/api/settings/naming/forget-spelling",
                       {"kind": "people", "text": "atri-OC"}) == (200, {"ok": True})
    _, data = client.post("/api/name/fields", fields)
    assert [(p["text"], p["match"]) for p in data["people"]] == [("Atri-oc", "loose")]
    assert client.get("/api/settings/naming")[1]["spellings"] == []


def test_named_fields_from_the_extension_skip_what_was_skipped_before(serve, fake_ytdlp):
    client, _ = serve()
    title = "Carol - Hike - Peaks - TrailTV"
    client.post("/api/downloads", {"url": "https://x/a", "name": "Carol - Hike - Peaks",
                                   "page_title": title,
                                   "roles": ["people", "title", "collection", "skip"]})
    assert client.get("/api/settings/naming")[1]["skips"] == ["TrailTV"]
    _, data = client.post("/api/name", {"title": "Dan - Ski - Alps", "named": {
        "people": "Dan, TrailTV", "title": "", "collection": "trail-tv"}})
    assert [p["text"] for p in data["people"]] == ["Dan"]
    assert data["collection"]["text"] == "Alps"
    assert data["stem"] == "Dan - Ski - Alps"
    _, data = client.post("/api/name", {"title": "", "named": {"people": "Dan", "title": "Ski",
                                                                 "collection": "Alps"}})
    assert data["segments"] == [] and data["stem"] == "Dan - Ski - Alps"
    # Forgotten: TrailTV is a name again.
    client.post("/api/settings/naming/forget-skip", {"text": "TrailTV"})
    assert client.get("/api/settings/naming")[1]["skips"] == []
    _, data = client.post("/api/name", {"title": "Dan - Ski - Alps", "named": {"people": "Dan, TrailTV"}})
    assert [p["text"] for p in data["people"]] == ["Dan", "TrailTV"]


def test_a_person_ignored_from_the_add_form_is_left_out_of_people_from_then_on(serve):
    client, _ = serve()
    assert client.post("/api/settings/naming/skip", {"text": " "})[0] == 400
    # Given the form's title, the answer has it without the name, tidied.
    assert client.post("/api/settings/naming/skip", {"text": "TrailTV", "title": "Ski with TrailTV - Alps"}) == (
        200, {"ok": True, "title": "Ski - Alps"})
    assert client.get("/api/settings/naming")[1]["skips"] == ["TrailTV"]
    _, data = client.post("/api/name", {"title": "Dan & TrailTV - Ski - Alps"})
    assert [p["text"] for p in data["people"]] == ["Dan"]
    # A segment that is the skipped name alone, given people by hand, keeps it.
    _, data = client.post("/api/name", {"title": "TrailTV - Ski - Alps",
                                        "roles": ["people", "title", "collection"]})
    assert [p["text"] for p in data["people"]] == ["TrailTV"]


def test_the_extension_checks_a_page_with_its_token_only(serve, fake_ytdlp):
    client, manager = serve()
    ext = Client(client.server, logged_in=False)
    origin = {"Origin": "moz-extension://5d2c-uuid"}
    path = ("/api/check?url=https://devtube.example/watch/a"
            "&title=DougDoug %26 Atrioc - Old - Lemonade Stand | DevTube")
    # No token yet: refused, as is the page's cookie in its place.
    assert client.get("/api/settings/extension")[1] == {"created": None}
    assert ext.get(path, headers=origin)[0] == 401
    assert client.get(path)[0] == 401

    _, made = client.post("/api/settings/extension/token")
    bearer = {**origin, "Authorization": f"Bearer {made['token']}"}
    assert client.get("/api/settings/extension")[1]["created"]
    status, data = ext.get(path, headers=bearer)
    assert status == 200
    assert data["library_name"] == manager.library.name
    assert data["name"] == "DougDoug, Atrioc - Old - Lemonade Stand"
    assert data["same_as"] == ["Lemonade Stand/DougDoug, Atrioc - Old - Lemonade Stand.mp4"]
    assert data["seen"] == [] and data["active"] == []
    # Fields read off the page count, as when sending; blanks are filled as a download would be.
    _, data = ext.get("/api/check?url=https://x/b&title=Whatever&people=Erin&video_title=Day 1",
                      headers=bearer)
    assert data["name"] == "Erin - Day 1 - Clips"
    _, data = ext.get("/api/check?url=https://x/b", headers=bearer)
    assert data["name"] == "" and data["same_as"] == []

    # A queued download of the link shows.
    client.post("/api/downloads/bulk", {"urls": ["https://devtube.example/watch/a"]})
    _, data = ext.get(path, headers=bearer)
    assert data["active"] == [{"status": "naming", "name": ""}]

    # The extension's origin gets nothing else, token or not.
    assert ext.get("/api/state", headers=bearer)[0] == 403
    assert client.post("/api/settings/extension/token", headers=origin)[0] == 403
    # A new token replaces the old one; revoking ends it.
    _, newer = client.post("/api/settings/extension/token")
    assert ext.get(path, headers=bearer)[0] == 401
    newer_bearer = {"Authorization": f"Bearer {newer['token']}"}
    assert ext.get(path, headers=newer_bearer)[0] == 200
    client.post("/api/settings/extension/revoke")
    assert ext.get(path, headers=newer_bearer)[0] == 401
    assert client.get("/api/settings/extension")[1] == {"created": None}


def test_the_extension_checks_a_listing_pages_links_in_one_batch(serve, fake_ytdlp):
    client, manager = serve()
    ext = Client(client.server, logged_in=False)
    origin = {"Origin": "moz-extension://5d2c-uuid"}
    batch = {"items": [
        # In the library by name, the link unknown.
        {"url": "https://devtube.example/watch/a",
         "title": "DougDoug & Atrioc - Old - Lemonade Stand"},
        # In the queue by link (youtu.be and youtube.com are one video).
        {"url": "https://youtu.be/abcdefghijk", "title": ""},
        {"url": "https://devtube.example/watch/new", "title": "Nobody - Nothing - Here"},
        {"url": "", "title": ""},
    ]}
    assert ext.post("/api/check/batch", batch, headers=origin)[0] == 401
    assert client.post("/api/check/batch", batch)[0] == 401     # the page's cookie isn't enough
    _, made = client.post("/api/settings/extension/token")
    bearer = {**origin, "Authorization": f"Bearer {made['token']}"}
    client.post("/api/downloads/bulk", {"urls": ["https://www.youtube.com/watch?v=abcdefghijk"]})

    status, data = ext.post("/api/check/batch", batch, headers=bearer)
    assert status == 200
    assert data["library_name"] == manager.library.name
    assert [(i["url"], i["state"]) for i in data["items"]] == [
        ("https://devtube.example/watch/a", "library"),
        ("https://youtu.be/abcdefghijk", "naming"),
        ("https://devtube.example/watch/new", "new"),
        ("", "new")]
    assert data["items"][0]["detail"] == "Lemonade Stand/DougDoug, Atrioc - Old - Lemonade Stand.mp4"
    assert data["items"][2]["name"] == "Nobody - Nothing - Here"
    # At most CHECK_BATCH_LIMIT links a request.
    too_many = {"items": [{"url": f"https://x/{n}"} for n in range(201)]}
    assert ext.post("/api/check/batch", too_many, headers=bearer)[0] == 400
    # Only this route and the single check are open to the extension's origin.
    assert ext.post("/api/downloads/bulk", {"urls": []}, headers=bearer)[0] == 403


def test_remembered_skips_come_out_of_titles_and_offer_a_pill_in_a_typed_one(serve):
    client, _ = serve()
    client.post("/api/settings/naming/skip", {"text": "TrailTV"})
    # The split: out of the title segment, the gap tidied.
    _, data = client.post("/api/name", {"title": "Dan - Ski ft. TrailTV - Alps"})
    assert data["title"] == "Ski" and data["fields"]["title"] == "Ski"
    # A title typed by hand keeps it, with a pill that takes it out.
    _, data = client.post("/api/name/fields", {"people": "Dan", "title": "Ski ft. TrailTV",
                                               "collection": "Alps"})
    assert data["title"] == "Ski ft. TrailTV"
    assert {"kind": "skip", "name": "TrailTV", "title_without": "Ski"} in data["found"]


def test_the_pages_own_fields_and_the_split_agree(serve):
    client, _ = serve()
    # The page gives people and collection: the split's segments take those roles, so the
    # collection isn't left in the title as well, nor "Day 3" taken for people.
    _, data = client.post("/api/name", {"title": "Day 3 - Lakes | DevTube", "fill_download": True,
                                        "named": {"people": "Alice", "collection": "Lakes"}})
    assert [s["role"] for s in data["segments"]] == ["title", "collection", "skip"]
    assert data["fields"] == {"people": "Alice", "title": "Day 3", "collection": "Lakes"}
    assert data["stem"] == "Alice - Day 3 - Lakes"
    # Nothing left for the title: Unknown, as a blank People is.
    _, data = client.post("/api/name", {"title": "Lakes | DevTube", "fill_download": True,
                                        "named": {"people": "Alice", "collection": "Lakes"}})
    assert data["fields"]["title"] == "" and data["stem"] == "Alice - Unknown - Lakes"
    # A collection the title repeats as a part of its own comes out of it.
    _, data = client.post("/api/name", {"title": "Alice - Day 3 (Lakes) - Lakes"})
    assert data["fields"]["title"] == "Day 3" and data["fields"]["collection"] == "Lakes"


def test_the_name_answer_fills_blanks_for_a_download_but_its_fields_stay_blank(serve):
    client, _ = serve()
    _, data = client.post("/api/name", {"title": "Day 1", "roles": ["title"], "fill_download": True})
    assert data["fields"] == {"people": "", "title": "Day 1", "collection": ""}
    assert data["stem"] == "Unknown - Day 1 - Clips" and data["complete"]
    _, data = client.post("/api/name", {"title": "Day 1", "roles": ["title"]})
    assert data["stem"] != "Unknown - Day 1 - Clips"


def test_about(serve):
    client, _ = serve()
    _, data = client.get("/api/about")
    assert set(data) == {"version", "library", "config_dir"} and data["library"]


def test_skipped_segments_are_remembered_and_forgotten(serve, fake_ytdlp):
    client, _ = serve()
    title = "Carol - Hike - Peaks - Official Video"

    def guess(t=title):
        return [s["role"] for s in client.post("/api/name", {"title": t})[1]["segments"]]

    assert guess() == ["people", "title", "title", "collection"]
    roles = ["people", "title", "collection", "skip"]
    client.post("/api/downloads", {"url": "https://x/a", "name": "Carol - Hike - Peaks",
                                   "page_title": title, "roles": roles})
    # Next time it's skipped, and spelt differently still is; Peaks is then the collection.
    assert guess() == roles
    assert guess("Dan - Ski - Alps - official-video") == ["people", "title", "collection", "skip"]
    # Giving it a role again forgets it.
    client.post("/api/downloads", {"url": "https://x/b", "name": "Carol - Hike - Peaks - Official Video",
                                   "page_title": title, "roles": ["people", "title", "title", "collection"]})
    assert guess() == ["people", "title", "title", "collection"]


def test_suggestions(serve):
    client, _ = serve()
    assert client.get("/api/suggest?kind=people&q=doug")[1] == {"suggestions": ["DougDoug"]}
    assert client.get("/api/suggest?kind=collections&q=stand")[1] == {
        "suggestions": ["Lemonade Stand"]}
    assert client.get("/api/suggest?kind=bogus&q=x")[0] == 400


# ── what the server refuses ────────────────────────────────────────────


def test_foreign_hosts_origins_and_non_json_writes_are_refused(serve):
    client, _ = serve()
    assert client.get("/api/state", headers={"Host": "evil.example:80"})[0] == 403
    assert client.get("/api/state", headers={"Host": f"localhost:{client.port}"})[0] == 200
    assert client.get("/api/state", headers={"Host": f"localhost:{client.port + 1}"})[0] == 403
    assert client.get("/", headers={"Host": "evil.example"})[0] == 403        # the page too
    status, _ = client.post("/api/downloads", {"url": "https://x/a", "name": "A - B - C"},
                            headers={"Origin": "https://evil.example"})
    assert status == 403
    status, _ = client.post("/api/downloads", {"url": "https://x/a"},
                            headers={"Content-Type": "text/plain"})
    assert status == 415
    status, _ = client.request("POST", "/api/downloads/clear",
                               headers={"Content-Type": "application/x-www-form-urlencoded"})
    assert status == 415
    assert client.state()["downloads"] == []
    assert client.get("/api/nothing")[0] == 404
    assert client.request("DELETE", "/api/downloads/99")[0] == 404


def test_a_configured_host_is_allowed_over_https_only(serve):
    client, _ = serve(hosts=["mac.tail1.ts.net"])
    ts = {"Host": "mac.tail1.ts.net"}
    assert client.get("/api/state", headers=ts)[0] == 200
    assert client.get("/api/state", headers={"Host": "mac.tail1.ts.net:8443"})[0] == 200
    assert client.get("/api/state", headers={"Host": "other.tail1.ts.net"})[0] == 403
    assert client.post("/api/downloads/clear", headers={
        **ts, "Origin": "https://mac.tail1.ts.net"})[0] == 200
    for origin in ("http://mac.tail1.ts.net", "https://evil.example",
                   f"http://127.0.0.1:{client.port}", "null"):
        assert client.post("/api/downloads/clear", headers={**ts, "Origin": origin})[0] == 403
    # The Mac's own page is still http on its port.
    assert client.post("/api/downloads/clear", headers={
        "Origin": f"http://127.0.0.1:{client.port}"})[0] == 200


def test_bad_bodies_get_an_error_not_a_crash(serve):
    client, _ = serve()
    status, data = client.request("POST", "/api/name", headers={"Content-Type": "application/json"})
    assert status == 400 and data["error"]
    status, data = client.post("/api/library/parts/dismiss", {"ids": ["a", "b"]})
    assert status == 400 and "ids" in data["error"]
    status, data = client.post("/api/downloads/bulk", {"urls": "not a list"})
    assert status == 400
    status, _ = client.request("POST", "/api/name", headers={"Content-Type": "application/json"},
                               body=None)
    assert status == 400
    assert client.post("/api/name", {"title": None})[0] == 200     # null text reads as ""


def test_responses_carry_the_security_headers(serve):
    client, _ = serve()
    res = client.http.get("/api/state")
    assert res.headers["x-content-type-options"] == "nosniff"
    assert res.headers["x-frame-options"] == "DENY"
    assert res.headers["cache-control"] == "no-store"
    assert client.http.get("/api/nothing").headers["x-frame-options"] == "DENY"


def test_the_api_describes_itself(serve):
    client, _ = serve()
    status, schema = client.get("/openapi.json")
    assert status == 200 and "/api/library/rename" in schema["paths"]


def _read_events(server: ClipvaultServer, count: int) -> list[dict]:
    port = server.port
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
    conn.request("GET", "/api/events",
                 headers={"Host": f"127.0.0.1:{port}", **session_cookie(server)})
    res = conn.getresponse()
    assert res.status == 200 and res.getheader("Content-Type").startswith("text/event-stream")
    events = []
    while len(events) < count:
        line = res.fp.readline().decode()
        if line.startswith("data: "):
            events.append(json.loads(line[6:]))
    conn.close()
    return events


def test_the_event_stream_sends_the_state_and_each_change(serve):
    client, manager = serve(listen=True)
    got: list[dict] = []
    reader = threading.Thread(target=lambda: got.extend(_read_events(client.server, 2)))
    reader.start()
    time.sleep(0.5)
    manager.notify()
    reader.join(10)
    assert len(got) == 2 and got[1]["version"] > got[0]["version"]
    assert got[0]["downloads"] == [] and "pipeline" in got[0]


def test_stopping_with_an_open_event_stream_is_prompt(library):
    db = LibraryDB.open(library, shared=True)
    manager = DownloadManager(library, db)
    server = ClipvaultServer(manager, port=0)
    server.start()
    conn = http.client.HTTPConnection("127.0.0.1", server.port, timeout=10)
    conn.request("GET", "/api/events",
                 headers={"Host": f"127.0.0.1:{server.port}", **session_cookie(server)})
    assert conn.getresponse().status == 200
    began = time.monotonic()
    server.stop()
    assert time.monotonic() - began < 2.5
    conn.close()
    manager.shutdown()
    db.close()


# ── downloading into the library ───────────────────────────────────────


def test_a_download_lands_in_the_library_root(serve, library, fake_ytdlp):
    client, _ = serve()
    status, _ = client.post("/api/downloads", {
        "url": "https://x/a", "name": "DougDoug - Day 1 - Lemonade Stand",
        "page_title": "DougDoug - Day 1 - Lemonade Stand | YouTube"})
    assert status == 201
    until(lambda: client.downloads()[0]["status"] == "imported")
    row = client.downloads()[0]
    assert row["library_path"] == "DougDoug - Day 1 - Lemonade Stand.mp4"
    assert (library / "DougDoug - Day 1 - Lemonade Stand.mp4").read_text() == "https://x/a"
    assert (library / "DougDoug - Day 1 - Lemonade Stand.en.vtt").exists()   # sidecar too
    assert list((library / "_incoming").iterdir()) == []                      # job folder gone
    assert client.state()["overall"]["percent"] == 100.0
    with LibraryDB.open(library) as db:
        assert db.downloads()[0].status == "imported"


def test_an_unnamed_download_uses_the_videos_own_title(serve, library, fake_ytdlp):
    client, _ = serve()
    client.post("/api/downloads", {"url": "https://x/b", "name": ""})
    until(lambda: client.downloads()[0]["status"] == "imported")
    assert (library / "Video Title.mp4").exists()


def test_a_name_clash_waits_instead_of_overwriting(serve, library, fake_ytdlp):
    (library / "A - B - C.mp4").write_text("mine")
    client, _ = serve()
    client.post("/api/downloads", {"url": "https://x/a", "name": "A - B - C"})
    until(lambda: client.downloads()[0]["status"] == "downloaded")
    row = client.downloads()[0]
    assert "already exists" in row["error"]
    assert (library / "A - B - C.mp4").read_text() == "mine"
    (library / "A - B - C.mp4").rename(library / "A - B - C (mine).mp4")
    assert client.post("/api/downloads/import")[1] == {"moved": 1, "problems": []}
    assert client.downloads()[0]["status"] == "imported"
    assert (library / "A - B - C.mp4").read_text() == "https://x/a"


def test_failures_can_be_retried_and_removed(serve, fake_ytdlp):
    client, _ = serve()
    client.post("/api/downloads", {"url": "https://x/fail", "name": "A - B - C"})
    until(lambda: client.downloads()[0]["status"] == "failed")
    row = client.downloads()[0]
    assert row["error"] == "ERROR: simulated failure"
    assert client.state()["overall"]["failed"] == 1
    assert client.post(f"/api/downloads/{row['id']}/retry")[0] == 200
    until(lambda: client.downloads()[0]["status"] == "failed")
    assert client.request("DELETE", f"/api/downloads/{row['id']}")[0] == 200
    assert client.downloads() == []


def test_the_same_url_cant_be_queued_twice_while_active(serve, fake_ytdlp):
    client, _ = serve()
    client.post("/api/downloads", {"url": "https://x/slow", "name": "A - B - C"})
    status, data = client.post("/api/downloads", {"url": "https://x/slow", "name": "A - B - C"})
    assert status == 409 and "already in the queue" in data["error"]


def test_cancelling_a_running_download(serve, library, fake_ytdlp):
    client, _ = serve()
    client.post("/api/downloads", {"url": "https://x/slow", "name": "A - B - C"})
    until(lambda: client.downloads()[0]["status"] == "downloading")
    until(lambda: client.downloads()[0]["percent"] > 0)
    row = client.downloads()[0]
    assert row["speed"] == "3.00MiB/s" and row["eta"] == "00:01"
    assert client.request("DELETE", f"/api/downloads/{row['id']}")[0] == 409   # cancel first
    client.post(f"/api/downloads/{row['id']}/cancel")
    until(lambda: client.downloads()[0]["status"] == "cancelled")
    assert not list(library.glob("*.mp4"))
    assert client.post("/api/downloads/clear")[1] == {"removed": 1}


def test_pausing_and_resuming_downloads(serve, fake_ytdlp):
    client, _ = serve()
    client.post("/api/downloads", {"url": "https://x/slow", "name": "A - B - C"})
    until(lambda: client.downloads()[0]["status"] == "downloading")
    download_id = client.downloads()[0]["id"]
    assert client.post(f"/api/downloads/{download_id}/pause")[0] == 200
    until(lambda: client.downloads()[0]["status"] == "paused")
    assert client.post(f"/api/downloads/{download_id}/pause")[0] == 409
    assert client.post("/api/downloads/resume-all")[1] == {"count": 1}
    until(lambda: client.downloads()[0]["status"] in ("queued", "downloading"))
    assert client.post("/api/downloads/pause-all")[1] == {"count": 1}
    until(lambda: client.downloads()[0]["status"] == "paused")
    assert client.post(f"/api/downloads/{download_id}/resume")[0] == 200
    assert client.post("/api/downloads/999/pause")[0] == 404


def test_an_interrupted_queue_resumes_on_start(serve, library, fake_ytdlp):
    with LibraryDB.open(library) as db:
        db.save_download(Download("https://x/r", "A - Resumed - C", status="downloading"))
        db.save_download(Download("https://x/old", "Old", status="imported"))
    client, _ = serve()
    until(lambda: client.downloads()[0]["status"] == "imported")
    assert (library / "A - Resumed - C.mp4").exists()
    assert not (library / "Old.mp4").exists()                       # history isn't re-run


def test_shutting_down_leaves_running_downloads_to_resume(serve, library, fake_ytdlp):
    client, manager = serve()
    client.post("/api/downloads", {"url": "https://x/slow", "name": "A - B - C"})
    until(lambda: client.downloads()[0]["status"] == "downloading")
    manager.shutdown()
    time.sleep(0.3)
    with LibraryDB.open(library) as db:
        assert db.downloads()[0].status == "downloading"            # start() requeues it


def test_the_speed_limit_is_set_kept_and_cleared_over_the_api(serve, private_config):
    client, _manager = serve()
    pace = client.state()["pace"]
    assert pace == {"count": 2, "ceiling": 2, "mode": "auto", "speed": 0.0, "limit_mbps": None,
                    "sites": [], "site_max": 3, "site_maxes": {}}

    assert client.post("/api/downloads/limit", {"limit_mbps": 2.5}) == (
        200, {"limit_mbps": 2.5, "restarted": 0, "requeued": 0})
    pace = client.state()["pace"]
    assert pace["mode"] == "limited" and pace["count"] == 1 and pace["limit_mbps"] == 2.5
    assert config.download_limit(private_config) == 2.5

    status, body = client.post("/api/downloads/limit", {"limit_mbps": -1})
    assert status == 409 and "positive" in body["error"]
    assert client.post("/api/downloads/limit", {"limit_mbps": None})[1]["limit_mbps"] is None
    assert client.state()["pace"]["mode"] == "auto"
    assert config.download_limit(private_config) is None
    assert client.post("/api/downloads/limit", {"limit_mbps": 0})[1]["limit_mbps"] is None


# ── bulk paste ─────────────────────────────────────────────────────────


def test_bulk_urls_wait_for_a_name_with_their_titles_fetched(serve, library, fake_ytdlp):
    client, _ = serve()
    status, data = client.post("/api/downloads/bulk", {
        "urls": ["https://x/one", "https://x/notitle", "https://x/one", " "]})
    assert status == 201 and data == {"added": 2}
    until(lambda: not any(d["fetching"] for d in client.downloads()))
    one, bad = client.downloads()
    assert one["status"] == "naming" and one["page_title"] == "Fetched - Title - one"
    assert bad["status"] == "naming" and bad["error"] == "ERROR: no title here"
    assert client.state()["overall"]["naming"] == 2
    client.post(f"/api/downloads/{one['id']}/name", {"name": "A - One - C"})
    until(lambda: client.downloads()[0]["status"] == "imported")
    assert (library / "A - One - C.mp4").exists()
    status, _ = client.post(f"/api/downloads/{one['id']}/name", {"name": "again"})
    assert status == 409


# ── the pipeline ───────────────────────────────────────────────────────


def test_the_recent_results_can_be_cleared(serve):
    status = PipelineStatus()
    status.begin_batch(["a.mp4"])
    status.begin_file("a.mp4")
    status.end_file({"file": "a.mp4", "status": "sorted", "path": "A/a.mp4"})
    client, _ = serve(pipeline=status)
    assert [r["file"] for r in client.state()["pipeline"]["recent"]] == ["a.mp4"]
    assert client.post("/api/pipeline/clear-recent") == (200, {"ok": True})
    assert client.state()["pipeline"]["recent"] == []


def test_clearing_recent_results_without_a_pipeline_is_refused(serve):
    client, _ = serve()
    status, body = client.post("/api/pipeline/clear-recent")
    assert status == 409 and "no pipeline" in body["error"]


def _seed_finished_downloads(manager):
    from clipvault.db import Download
    for i, status in enumerate(("imported", "cancelled", "failed")):
        dl = manager.db.save_download(Download(f"https://x/{i}", f"A - B - C{i}", status=status))
        with manager.lock:
            manager.items[dl.id] = dl


def test_clear_all_drops_finished_work_and_keeps_failures(serve):
    status = PipelineStatus()
    for name, result in (("a.mp4", "sorted"), ("b.mp4", "failed"), ("c.mp4", "skipped")):
        status.end_file({"file": name, "status": result})
    for stem, state in (("m1", "done"), ("m2", "failed"), ("m3", "queued"), ("m4", "stopped"),
                        ("m5", "unverified")):
        job = status.queue_merge([f"{stem}.mp4"], stem, ".mp4")
        status.update_merge(job, state=state)
    client, manager = serve(pipeline=status)
    _seed_finished_downloads(manager)

    assert client.post("/api/clear")[1] == {"downloads": 2, "results": 2, "merges": 2}
    state = client.state()
    assert [d["status"] for d in state["downloads"]] == ["failed"]
    assert [r["file"] for r in state["pipeline"]["recent"]] == ["b.mp4"]
    assert sorted(m["state"] for m in state["pipeline"]["merges"]) == [
        "failed", "queued", "unverified"]
    assert client.post("/api/clear")[1] == {"downloads": 0, "results": 0, "merges": 0}


def test_clear_all_without_a_pipeline_clears_downloads_only(serve):
    client, manager = serve()
    _seed_finished_downloads(manager)
    assert client.post("/api/clear")[1] == {"downloads": 2, "results": 0, "merges": 0}
    assert [d["status"] for d in client.state()["downloads"]] == ["failed"]


# ── moving files ───────────────────────────────────────────────────────


def test_move_file_never_overwrites_and_copies_across_disks(tmp_path, monkeypatch):
    src_dir, dest_dir = tmp_path / "a", tmp_path / "b"
    src_dir.mkdir()
    dest_dir.mkdir()
    (src_dir / "x.mp4").write_text("new")
    (dest_dir / "x.mp4").write_text("old")
    with pytest.raises(FileExistsError):
        move_file(src_dir / "x.mp4", dest_dir)
    assert (dest_dir / "x.mp4").read_text() == "old"

    (dest_dir / "x.mp4").unlink()
    import clipvault.downloads as downloads

    def no_rename(*_args):
        raise OSError("cross-device link")   # what a rename between disks does
    monkeypatch.setattr(downloads.os, "rename", no_rename)
    moved = move_file(src_dir / "x.mp4", dest_dir)
    assert moved.read_text() == "new" and not (src_dir / "x.mp4").exists()
    assert [p.name for p in dest_dir.iterdir()] == ["x.mp4"]   # no temp file left


def test_a_garbled_request_or_hang_up_prints_no_traceback(serve, capsys):
    import socket
    client, _ = serve(listen=True)
    with socket.create_connection(("127.0.0.1", client.port)) as sock:
        sock.sendall(b"\x16\x03\x01 not http at all\r\n\r\n")
        sock.close()
    time.sleep(0.3)
    conn = http.client.HTTPConnection("127.0.0.1", client.port, timeout=5)
    conn.request("GET", "/api/me", headers={"Host": f"127.0.0.1:{client.port}"})
    assert conn.getresponse().status == 200              # still serving
    conn.close()
    assert "Traceback" not in capsys.readouterr().err


def test_an_unplugged_target_is_never_recreated(tmp_path):
    from clipvault import fetcher
    gone = tmp_path / "Volumes" / "Media"                  # the disk's mount point, missing
    with fetcher.Engine(1) as eng:
        job = eng.submit(fetcher.Job(1, "https://x/a", gone / "_incoming" / "1")).result()
    assert job.returncode == -1 and not (tmp_path / "Volumes").exists()
    src = tmp_path / "a.mp4"
    src.write_text("v")
    with pytest.raises(FileNotFoundError, match="disk connected"):
        move_file(src, gone)
    assert src.exists() and not (tmp_path / "Volumes").exists()


# ── "you downloaded this before" ───────────────────────────────────────


@pytest.mark.parametrize("a, b", [
    ("https://www.youtube.com/watch?v=dQw4w9WgXcQ", "https://youtu.be/dQw4w9WgXcQ?t=42"),
    ("https://m.youtube.com/watch?v=dQw4w9WgXcQ&list=PL1", "https://youtube.com/shorts/dQw4w9WgXcQ"),
    ("https://Example.com/videos/123/", "https://example.com/videos/123#comments"),
])
def test_links_to_the_same_video_share_a_key(a, b):
    from clipvault.downloads import url_key
    assert url_key(a) == url_key(b)


@pytest.mark.parametrize("other", [
    "http://devtube.example/watch/77", "https://www.devtube.example/watch/77/?utm_source=x&ref=home",
    "https://devtube.example/watch/77?from=search#top",
])
def test_a_link_is_known_again_whatever_led_to_it(other):
    from clipvault.downloads import link_key, url_key
    assert link_key(other) == link_key("https://devtube.example/watch/77")
    # What marks a partial download's folder isn't loosened: those would start over.
    assert url_key("https://x.example/v?ref=a") == "https://x.example/v?ref=a"
    assert link_key("https://x.example/v?b=2&id=1") == link_key("https://x.example/v?id=1&b=2")
    assert link_key("https://x.example/v?id=1&ref=a") != link_key("https://x.example/v?id=2&ref=a")


def test_different_videos_dont():
    from clipvault.downloads import url_key
    assert url_key("https://youtu.be/dQw4w9WgXcQ") != url_key("https://youtu.be/aaaaaaaaaaa")
    assert url_key("https://example.com/v?id=1") != url_key("https://example.com/v?id=2")


def test_an_earlier_download_is_reported_even_after_clearing(serve, library):
    with LibraryDB.open(library) as db:
        db.save_download(Download("https://www.youtube.com/watch?v=dQw4w9WgXcQ",
                                  "A - Song - Clips", status="imported",
                                  library_path="Clips/A - Song - Clips [1080p].mp4",
                                  added_at="2026-11-14T10:00:00"))
        db.save_download(Download("https://x/failed", "B", status="failed"))
        (library / "Clips").mkdir()
        (library / "Clips" / "A - Song - Clips [1080p].mp4").write_bytes(b"v")
        db.upsert(Video(path="Clips/A - Song - Clips [1080p].mp4"))
    client, _ = serve()
    assert any(d["status"] == "imported" for d in client.downloads())
    assert client.post("/api/downloads/clear")[1] == {"removed": 1}
    assert all(d["status"] != "imported" for d in client.downloads())        # off the list
    _, data = client.get("/api/downloads/seen?url=" + quote("https://youtu.be/dQw4w9WgXcQ?t=5"))
    [seen] = data["seen"]                                                   # …but remembered
    assert seen["name"] == "A - Song - Clips" and seen["present"]
    assert seen["where"] == "Clips/A - Song - Clips [1080p].mp4"
    assert client.get("/api/downloads/seen?url=" + quote("https://x/failed"))[1]["seen"] == []
    assert client.get("/api/downloads/seen?url=")[1]["seen"] == []
    (library / "Clips" / "A - Song - Clips [1080p].mp4").unlink()
    [seen] = client.get("/api/downloads/seen?url=" + quote("https://youtu.be/dQw4w9WgXcQ"))[1]["seen"]
    assert not seen["present"]


def test_retry_failed_over_the_api(serve, fake_ytdlp):
    client, _ = serve()
    client.post("/api/downloads", {"url": "https://x/fail1", "name": "A - B - C"})
    client.post("/api/downloads", {"url": "https://x/fail2", "name": "D - B - C"})
    until(lambda: [r["status"] for r in client.downloads()] == ["failed", "failed"])
    assert client.post("/api/downloads/retry-failed") == (200, {"retried": 2})
    until(lambda: [r["status"] for r in client.downloads()] == ["failed", "failed"])
    assert client.post("/api/downloads/retry-failed")[1] == {"retried": 2}


def test_the_auto_retry_switch_is_kept_over_the_api(serve, private_config, fake_ytdlp):
    client, manager = serve()
    assert client.state()["auto_retry"] == {"on": False, "max_retries": 5, "delay": 30.0}
    assert client.post("/api/downloads/auto-retry", {"on": True}) == (
        200, {"on": True, "failed": 0})
    assert config.auto_retry(private_config) is True
    assert client.state()["auto_retry"]["on"] is True
    client.post("/api/downloads", {"url": "https://x/fail", "name": "A - B - C"})
    until(lambda: client.downloads()[0]["retry_waiting"])
    row = client.downloads()[0]
    assert row["status"] == "queued" and row["retries"] == 1
    assert client.post("/api/downloads/auto-retry", {"on": False}) == (
        200, {"on": False, "failed": 1})
    assert client.downloads()[0]["status"] == "failed"
    assert config.auto_retry(private_config) is False

    config.set_auto_retry(True, private_config)
    _, again = serve()                                 # a restart reads it back
    assert again.auto_retry is True


def test_a_video_on_its_way_in_shows_until_the_pipeline_files_it(serve, library, fake_ytdlp):
    pipeline = PipelineStatus()
    client, manager = serve(pipeline=pipeline)
    _, made = client.post("/api/settings/extension/token")
    ext = Client(client.server, logged_in=False)
    bearer = {"Authorization": f"Bearer {made['token']}"}
    name = "Erin - Day 9 - Peaks"
    client.post("/api/downloads", {"url": "https://x/e", "name": name, "page_title": ""})
    until(lambda: client.downloads()[0]["status"] == "imported")
    # In the root for the pipeline: listed, matched by name and by link, not in the library.
    _, data = client.get("/api/library/in-progress")
    assert data["items"] == [{"name": name, "stage": "waiting", "percent": None,
                              "download_id": None}]
    _, data = client.post("/api/name/fields", {"people": "erin", "title": "day 9",
                                               "collection": "peaks"})
    assert data["same_as"] == [] and [i["stage"] for i in data["on_the_way"]] == ["waiting"]
    _, data = ext.get(f"/api/check?url=https://x/e&title={name}", headers=bearer)
    assert data["active"] == [{"status": "waiting", "name": name}]
    assert [i["name"] for i in data["on_the_way"]] == [name]
    # The pipeline takes it: encoding, with its percent.
    pipeline.begin_file(f"{name}.mp4")
    (library / f"{name}.mp4").rename(library / f"{name}.mp4.processing")
    pipeline.progress(40.0)
    _, data = client.get("/api/library/in-progress")
    assert data["items"] == [{"name": name, "stage": "encoding", "percent": 40.0,
                              "download_id": None}]
    _, data = ext.get(f"/api/check?url=https://x/e&title={name}", headers=bearer)
    assert data["active"] == [{"status": "encoding", "name": name}]
    # Filed: gone from the list, and the link is in the library.
    (library / "Peaks").mkdir(exist_ok=True)
    (library / f"{name}.mp4.processing").rename(library / "Peaks" / f"{name}.mp4")
    manager.video_settled(f"{name}.mp4", f"Peaks/{name}.mp4")
    assert client.get("/api/library/in-progress")[1]["items"] == []
    _, data = ext.get(f"/api/check?url=https://x/e&title={name}", headers=bearer)
    assert data["active"] == [] and data["on_the_way"] == []


def test_queued_downloads_are_on_their_way_in_too(serve, rate_ytdlp):
    client, _ = serve()
    # Slow: still downloading while this looks.
    client.post("/api/downloads", {"url": "https://x/q?size=50000000&speed=100000",
                                   "name": "Erin - Day 8 - Peaks", "page_title": ""})
    _, data = client.get("/api/library/in-progress")
    assert [(i["name"], i["stage"] in ("queued", "downloading")) for i in data["items"]] == [
        ("Erin - Day 8 - Peaks", True)]
    assert data["items"][0]["download_id"] == client.downloads()[0]["id"]


def _slow(n: int) -> str:
    return f"https://x/{n}?size=50000000&speed=100000"


def test_a_waiting_download_moves_in_the_queue_and_keeps_its_place(serve, library, rate_ytdlp):
    client, manager = serve()            # two at a time
    for n in range(5):
        client.post("/api/downloads", {"url": _slow(n), "name": f"A - Day {n} - C"})
    until(lambda: len(fake_starts(rate_ytdlp)) == 2)
    ids = {r["name"]: r["id"] for r in client.downloads()}

    def line():
        rows = [r for r in client.downloads() if r["status"] == "queued"]
        return [r["name"][8] for r in sorted(rows, key=lambda r: r["position"])]

    assert line() == ["2", "3", "4"]
    assert client.post(f"/api/downloads/{ids['A - Day 4 - C']}/move", {"to": "top"}) == (
        200, {"ok": True})
    assert line() == ["4", "2", "3"]
    client.post(f"/api/downloads/{ids['A - Day 4 - C']}/move", {"to": "down"})
    client.post(f"/api/downloads/{ids['A - Day 3 - C']}/move", {"to": "up"})
    assert line() == ["2", "3", "4"]
    client.post(f"/api/downloads/{ids['A - Day 3 - C']}/move", {"to": "bottom"})
    assert line() == ["2", "4", "3"]

    # Added to the top: at the head of the line, without a move.
    client.post("/api/downloads", {"url": _slow(5), "name": "A - Day 5 - C", "to_top": True})
    assert line() == ["5", "2", "4", "3"]
    client.post(f"/api/downloads/{client.downloads()[-1]['id']}/move", {"to": "bottom"})
    assert line() == ["2", "4", "3", "5"]

    running = client.post(f"/api/downloads/{ids['A - Day 0 - C']}/move", {"to": "top"})
    assert running[0] == 409 and "waiting" in running[1]["error"]
    assert client.post("/api/downloads/999/move", {"to": "top"})[0] == 404
    assert client.post(f"/api/downloads/{ids['A - Day 2 - C']}/move", {"to": "first"})[0] == 400

    # A freed slot goes to the head of the line, and a restart keeps the order.
    client.post(f"/api/downloads/{ids['A - Day 0 - C']}/cancel")
    until(lambda: len(fake_starts(rate_ytdlp)) == 3)
    assert fake_starts(rate_ytdlp)[2]["url"] == _slow(2)
    manager.shutdown()
    client, _ = serve()
    until(lambda: len(fake_starts(rate_ytdlp)) == 5)   # the two interrupted ones resume first
    assert sorted(s["url"] for s in fake_starts(rate_ytdlp)[3:]) == [_slow(1), _slow(2)]
    assert line() == ["4", "3", "5"]


def test_the_state_reports_free_disk_space_and_the_warning_limits_are_settings(serve, library):
    client, _ = serve()
    disk = client.state()["disk"]
    # The download folder is on the library's disk: one entry.
    assert [d["path"] for d in disk["disks"]] == [str(library)]
    d = disk["disks"][0]
    assert d["total"] > 0 and d["used"] + d["free"] == d["total"] and d["level"] in ("ok", "low", "critical")
    assert disk["warn"] == {"low_percent": 10.0, "low_gb": 50.0, "critical_percent": 5.0,
                            "critical_gb": 20.0}
    # Every disk is low at 100%; the level follows at once, and the limits are kept.
    limits = {"low_percent": 100, "low_gb": 0, "critical_percent": 0, "critical_gb": 0}
    assert client.post("/api/settings/disk", limits)[0] == 200
    assert client.state()["disk"]["disks"][0]["level"] == "low"
    assert config.disk_warn(client.server.auth.folder).low_percent == 100
    bad = {**limits, "critical_percent": 100, "low_percent": 10}
    assert client.post("/api/settings/disk", bad)[0] == 400
    assert client.post("/api/settings/disk", {**limits, "low_percent": 101})[0] == 400
    again, _ = serve()
    assert again.server.disk.warn.low_percent == 100   # a restart reads it back


def test_the_disk_meter_samples_at_most_every_30_seconds_and_skips_a_missing_disk(tmp_path, monkeypatch):
    now = [0.0]
    calls = []
    real = shutil.disk_usage

    def counted(path):
        calls.append(path)
        return real(path)

    monkeypatch.setattr(shutil, "disk_usage", counted)
    meter = DiskMeter([("Lib", tmp_path), ("Gone", tmp_path / "unplugged")], clock=lambda: now[0])
    assert [d["label"] for d in meter.snapshot()] == ["Lib"]
    meter.snapshot()
    now[0] = 29.0
    meter.snapshot()
    assert len(calls) == 1
    now[0] = 30.0
    meter.snapshot()
    assert len(calls) == 2


def test_the_most_at_once_per_site_is_a_setting_kept_across_restarts(serve):
    client, manager = serve()
    assert client.post("/api/downloads/site-max", {"max": 2}) == (
        200, {"site_max": 2, "site_maxes": {}})
    # A link stands for its site; www. is dropped.
    assert client.post("/api/downloads/site-max", {"site": "https://www.youtube.com/watch?v=x",
                                                   "max": 1})[1]["site_maxes"] == {"youtube.com": 1}
    assert client.post("/api/downloads/site-max", {"site": "WWW.Slow.example", "max": 5})[1] == {
        "site_max": 2, "site_maxes": {"slow.example": 5, "youtube.com": 1}}
    assert client.post("/api/downloads/site-max", {"site": "slow.example", "max": None})[1] == {
        "site_max": 2, "site_maxes": {"youtube.com": 1}}
    assert client.post("/api/downloads/site-max", {"max": 11})[0] == 400
    assert client.post("/api/downloads/site-max", {})[0] == 400
    pace = client.state()["pace"]
    assert (pace["site_max"], pace["site_maxes"]) == (2, {"youtube.com": 1})
    _, again = serve()
    assert (again.site_max, again.site_maxes) == (2, {"youtube.com": 1})


def test_a_sites_yt_dlp_options_are_kept_and_used(serve, fake_ytdlp, private_config, monkeypatch):
    client, manager = serve()
    started: list[list[str]] = []
    build = fetcher.build_command
    monkeypatch.setattr(fetcher, "build_command",
                        lambda *a, **kw: started.append(build(*a, **kw)) or build(*a[:4]))
    url = "/api/settings/ytdlp"
    _, before = client.get(url)
    assert before["sites"] == {} and before["command"].startswith("yt-dlp --newline ")
    assert client.post(url, {"site": "https://www.devtube.example/watch/a", "options": "--retries 20"})[1][
        "sites"] == {"devtube.example": "--retries 20"}
    # Refused, by clipvault and by yt-dlp; what was there stays.
    monkeypatch.setattr(fetcher, "check_options", lambda o: "no such option: --formt")
    status, answer = client.post(url, {"site": "devtube.example", "options": "--formt x"})
    assert (status, answer["error"]) == (400, "yt-dlp says: no such option: --formt")
    assert client.post(url, {"site": "devtube.example", "options": "--exec ls"})[0] == 400
    assert client.post(url, {"site": "", "options": "--retries 2"})[0] == 400
    assert client.get(url)[1]["sites"] == {"devtube.example": "--retries 20"}
    assert Client(client.server, logged_in=False).get(url)[0] == 401
    monkeypatch.setattr(fetcher, "check_options", lambda o: "")
    # The site's downloads get them; another's don't.
    started.clear()
    client.post("/api/downloads", {"url": "https://devtube.example/a", "name": "A - B - C"})
    client.post("/api/downloads", {"url": "https://other.example/a", "name": "D - E - F"})
    until(lambda: all(d["status"] == "imported" for d in client.downloads()))
    assert {c[-1]: "--retries=20" in c for c in started} == {
        "https://devtube.example/a": True, "https://other.example/a": False}
    # Kept across restarts; an entry that can't be used is left out; none drops the site.
    config.save({**config.load(private_config), "ytdlp_options": {
        "devtube.example": "--retries 20", "bad.example": "--exec ls"}}, private_config)
    _, again = serve()
    assert again.ytdlp_options == {"devtube.example": "--retries 20"}
    assert client.post(url, {"site": "devtube.example", "options": ""})[1]["sites"] == {}


def test_a_title_is_fetched_with_its_sites_options(serve):
    asked: list[tuple[str, dict]] = []
    client, manager = serve(title_fetcher=lambda url, **kw: asked.append((url, kw)) or "A title")
    manager.set_ytdlp_options({"devtube.example": "--force-ipv4"})
    client.post("/api/downloads/bulk", {"urls": ["https://devtube.example/a", "https://x.example/a"]})
    until(lambda: len(asked) == 2)
    assert sorted(asked) == [("https://devtube.example/a", {"options": ["--force-ipv4"]}),
                             ("https://x.example/a", {})]


def test_a_download_is_checked_for_duplicates_tidied_too(serve, fake_ytdlp):
    """The library's video was named the tidied way: people out of the title, no date. A
    new page's name still has both, and is the same video once tidied."""
    client, _ = serve()
    # The split makes "DougDoug - Old with Atrioc 12.05.2024 - Lemonade Stand".
    title = "DougDoug - Old with Atrioc 12.05.2024 - Lemonade Stand | DevTube"
    library_copy = ["Lemonade Stand/DougDoug, Atrioc - Old - Lemonade Stand.mp4"]
    _, data = client.post("/api/name", {"title": title, "fill_download": True})
    assert data["stem"] == "DougDoug - Old with Atrioc 12.05.2024 - Lemonade Stand"
    assert data["same_as"] == library_copy
    _, data = client.post("/api/name/fields", {"people": "DougDoug", "title": "Old Atrioc 12.05.2024",
                                               "collection": "Lemonade Stand",
                                               "fill_download": True})
    assert data["same_as"] == library_copy
    # A rename (or Keep both) checks the name as typed: a date may be what sets it apart.
    _, data = client.post("/api/name/fields", {"people": "DougDoug, Atrioc",
                                               "title": "Old 12.05.2024",
                                               "collection": "Lemonade Stand"})
    assert data["same_as"] == []
    _, made = client.post("/api/settings/extension/token")
    ext = Client(client.server, logged_in=False)
    headers = {"Origin": "moz-extension://5d2c-uuid", "Authorization": f"Bearer {made['token']}"}
    _, data = ext.get("/api/check?url=https://x/new&title=" + quote(title), headers=headers)
    assert data["same_as"] == library_copy


SEEN = "/api/downloads/seen?url=" + quote("https://x/e")


def _past_download(library, path: str, name: str = "Erin - Day 9 - Peaks") -> None:
    with LibraryDB.open(library) as db:
        db.save_download(Download("https://x/e", name, status="imported", library_path=path,
                                  added_at="2026-11-14T10:00:00"))


def _library_video(library, path: str) -> None:
    (library / path).parent.mkdir(exist_ok=True)
    (library / path).write_bytes(b"v")
    with LibraryDB.open(library) as db:
        db.upsert(Video(path=path))


def test_a_download_cleared_before_its_encode_still_follows_its_video(serve, library, fake_ytdlp):
    client, manager = serve()
    name = "Erin - Day 9 - Peaks"
    client.post("/api/downloads", {"url": "https://x/e", "name": name, "page_title": ""})
    until(lambda: client.downloads()[0]["status"] == "imported")
    assert client.post("/api/downloads/clear")[1] == {"removed": 1}
    [seen] = client.get(SEEN)[1]["seen"]
    assert seen["stage"] == "waiting" and not seen["present"]
    assert manager.active("https://x/e") == [{"status": "waiting", "name": name}]
    # Filed by the pipeline after the row left the list.
    filed = f"Peaks/{name} [1080p].mp4"
    (library / f"{name}.mp4").unlink()
    _library_video(library, filed)
    manager.video_settled(f"{name}.mp4", filed)
    [seen] = client.get(SEEN)[1]["seen"]
    assert (seen["where"], seen["present"], seen["stage"]) == (filed, True, None)


def test_a_past_download_is_found_as_the_copy_that_replaced_it(serve, library):
    _past_download(library, "Erin - Day 9 - Peaks.mp4")      # where it was dropped in
    _library_video(library, "Peaks/Erin - Day 9 - Peaks [1080p].mkv")
    client, _ = serve()
    [seen] = client.get(SEEN)[1]["seen"]
    assert seen["present"] and seen["where"] == "Peaks/Erin - Day 9 - Peaks [1080p].mkv"


def test_a_past_download_merged_as_a_part_is_found_as_the_whole(serve, library):
    part = "Peaks/Erin - Day 9 Part 1 - Peaks.mp4"
    _past_download(library, part, "Erin - Day 9 Part 1 - Peaks")
    _library_video(library, "Peaks/Erin - Day 9 - Peaks [1080p].mp4")
    with LibraryDB.open(library) as db:
        db.log_event(part, "merged", "into Erin - Day 9 - Peaks.mp4")
    client, _ = serve()
    [seen] = client.get(SEEN)[1]["seen"]
    assert seen["present"] and seen["where"] == "Peaks/Erin - Day 9 - Peaks [1080p].mp4"


def test_a_past_download_that_was_trashed_is_gone(serve, library):
    _past_download(library, "Peaks/Erin - Day 9 - Peaks.mp4")
    client, _ = serve()
    [seen] = client.get(SEEN)[1]["seen"]
    assert not seen["present"] and seen["stage"] is None


def test_the_answer_for_a_link_sent_to_a_busy_form_is_kept(serve, private_config):
    client, _ = serve()
    assert client.state()["sent_link"] == "ask"
    assert client.post("/api/settings/sent-link", {"choice": "replace"}) == (
        200, {"choice": "replace"})
    assert client.state()["sent_link"] == "replace"
    assert client.post("/api/settings/sent-link", {"choice": "maybe"})[0] == 400
    again, _ = serve()                                 # a restart reads it back
    assert again.state()["sent_link"] == "replace"
    config.save({**config.load(private_config), "sent_link": "maybe"}, private_config)
    assert config.sent_link(private_config) == "ask"


def test_keeping_the_screen_on_is_kept_over_the_api(serve, private_config):
    client, manager = serve()
    changed: list[bool] = []
    manager.after_change = lambda: changed.append(manager.keep_screen_on)
    assert client.state()["keep_screen_on"] is False
    assert client.post("/api/settings/keep-screen-on", {"on": True}) == (200, {"on": True})
    assert changed[-1] is True                         # applies to a download already running
    assert client.state()["keep_screen_on"] is True
    _, again = serve()                                 # a restart reads it back
    assert again.keep_screen_on is True


def _check_both(client, links: list[tuple[str, str]]) -> list[tuple[dict, dict]]:
    """What the extension's two checks say of each (url, title): (batch item, single answer)."""
    _, made = client.post("/api/settings/extension/token")
    ext = Client(client.server, logged_in=False)
    bearer = {"Authorization": f"Bearer {made['token']}"}
    _, data = ext.post("/api/check/batch",
                       {"items": [{"url": u, "title": t} for u, t in links]}, headers=bearer)
    return [(item, ext.get(f"/api/check?url={quote(u)}&title={quote(t)}", headers=bearer)[1])
            for item, (u, t) in zip(data["items"], links, strict=True)]


def test_a_name_with_nobody_in_it_is_only_possibly_the_same_video(serve, library):
    path = "Clips/Unknown - Trailer - Clips.mp4"
    _library_video(library, path)
    _past_download(library, path, "Unknown - Trailer - Clips")
    client, _ = serve()
    (other, one), (link, same_link) = _check_both(
        client, [("https://x/other", "Trailer"), ("https://x/e", "Trailer")])
    assert (other["state"], other["detail"]) == ("similar", path)
    assert (one["same_as"], one["similar"]) == ([], [path])
    # The link itself was downloaded: that's sure, whatever the name.
    assert (link["state"], link["detail"]) == ("library", path)
    assert same_link["seen"][0]["present"]


@pytest.mark.parametrize("path, people, video_title, page_title, found", [
    ("Lakes/Alice - Day 2 - Lakes.mp4", "Alice", "Day 2", "Day 2 | SiteName", True),
    ("Lakes/Alice - Dusk - Lakes.mp4", "Alice", "Dusk", "Dusk | SiteName", True),
    # The tab's title splits into a collection that is only the site's name.
    ("Lakes/Alice - Day 2 - Lakes.mp4", "Alice", "Day 2", "Alice - Day 2 - SiteName", True),
    # Library names with two parts.
    ("Lakes/Alice - Sunset Paddle.mp4", "Alice", "Sunset Paddle", "", True),
    ("Lakes/Sunset Paddle - Lakes.mp4", "Alice", "Sunset Paddle", "", True),
    ("Lakes/Bob - Sunset Paddle.mp4", "Alice", "Sunset Paddle", "", False),
    ("Lakes/Bob - Sunset Paddle.mp4", "", "Sunset Paddle", "", False),
    ("Lakes/Bob - Day 2 - Lakes.mp4", "Alice", "Day 2", "", False),
])
def test_a_page_that_names_no_collection_still_finds_its_video(
        serve, library, path, people, video_title, page_title, found):
    _library_video(library, path)
    client, _ = serve()
    _, made = client.post("/api/settings/extension/token")
    _, one = Client(client.server, logged_in=False).get(
        f"/api/check?url=https://x/1&title={quote(page_title)}&people={quote(people)}"
        f"&video_title={quote(video_title)}", headers={"Authorization": f"Bearer {made['token']}"})
    assert (one["same_as"], one["similar"]) == ([], [path] if found else [])


def test_a_queued_video_is_found_as_loosely_as_a_library_one(serve, library):
    with LibraryDB.open(library) as db:
        db.save_download(Download("https://x/q", "Bob - Tokyo's Alleys - City", status="paused"))
        db.save_download(Download("https://x/t", "Unknown - Trailer - Clips", status="paused"))
    client, _ = serve()
    (same, one), (near, two), (blank, three), (new, four) = _check_both(client, [
        ("https://x/1", "Bob - Tokyos Alleys - City"), ("https://x/2", "Tokyo's Alleys"),
        ("https://x/3", "Trailer"), ("https://x/4", "Dave - Tokyo's Alleys - City")])
    assert same["state"] == "on_the_way" and same["detail"] == "Bob - Tokyo's Alleys - City"
    assert [i["name"] for i in one["on_the_way"]] == ["Bob - Tokyo's Alleys - City"]
    assert one["similar"] == []
    assert near["state"] == "similar"
    assert two["on_the_way"] == []
    assert two["similar"] == ["Bob - Tokyo's Alleys - City (on its way in)"]
    assert blank["state"] == "similar" and three["on_the_way"] == []
    assert new["state"] == "new" and four["similar"] == []


def test_a_likely_copy_is_said_before_a_download_that_left(serve, library):
    _past_download(library, "Peaks/Erin - Harbour Lights - Peaks.mp4", "Erin - Harbour Lights - Peaks")
    kept = "Trips/Erin, Dave - Harbour Lights - Trips.mp4"
    _library_video(library, kept)
    client, _ = serve()
    [(item, one)] = _check_both(client, [("https://x/e", "Harbour Lights")])
    assert (item["state"], item["detail"]) == ("similar", kept)
    assert one["similar"] == [kept] and not one["seen"][0]["present"]


def test_a_video_is_found_when_its_name_is_not_quite_the_librarys(serve):
    client, manager = serve()
    path = "City Walks/Erin, Frank - Tokyo's Back Alleys - City Walks.mp4"
    manager.db.upsert(Video(path=path))
    _, made = client.post("/api/settings/extension/token")
    ext = Client(client.server, logged_in=False)
    bearer = {"Origin": "moz-extension://5d2c-uuid", "Authorization": f"Bearer {made['token']}"}
    titles = {"Frank & Erin - Tokyo\u2019s Back Alleys! - City Walks": "library",
              "Erin - Tokyos Back Alleys - City Walks": "similar",
              "Tokyo's Back Alleys (Official 4K Video)": "similar",
              "Dave - Tokyo's Back Alleys - City Walks": "new"}
    items = [{"url": f"https://x/{n}", "title": t} for n, t in enumerate(titles)]
    _, data = ext.post("/api/check/batch", {"items": items}, headers=bearer)
    assert [i["state"] for i in data["items"]] == list(titles.values())
    assert {i["detail"] for i in data["items"][:3]} == {path}
    for title, state in titles.items():
        _, one = ext.get(f"/api/check?url=https://x/z&title={quote(title)}", headers=bearer)
        assert (one["same_as"], one["similar"]) == (
            [path] if state == "library" else [], [path] if state == "similar" else [])
        # On the Add form both are "similar": duplicate detection wouldn't pair them by name.
        _, form = client.post("/api/name", {"title": title, "fill_download": True})
        assert form["same_as"] == [] and form["similar"] == ([] if state == "new" else [path])
