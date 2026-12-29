"""The web page's Library: queries, thumbnails, rename and trash, over HTTP."""

from __future__ import annotations

import http.client
import json
import subprocess
from urllib.parse import quote

import pytest
from conftest import needs, session_cookie

from clipvault import config, core
from clipvault.db import Download, LibraryDB, Video
from clipvault.downloads import DownloadManager
from clipvault.server import ClipvaultServer
from clipvault.status import PipelineStatus


def _files(root):
    return sorted(p.relative_to(root).as_posix() for p in root.rglob("*")
                  if p.is_file() and not p.name.startswith(".clipvault"))


@pytest.fixture
def library(tmp_path):
    root = tmp_path / "lib"
    rows = {
        "Lakes/Alice, Bob - Day 1 - Lakes [1080p].mp4": dict(height=1080, size=900),
        "Lakes/Bob and Alice - Day 1 - Lakes [720p].mp4": dict(height=720, size=500),
        "Peaks/Carol - Summit - Peaks [720p Restored].mp4": dict(height=720, size=300),
        "Odd name.mp4": dict(height=480, size=100),
        "_review/Alice - Parked - Lakes.mp4": dict(height=480, status="review",
                                                   reason="downgrade",
                                                   compared_with="Lakes/Alice, Bob - Day 1 - Lakes [1080p].mp4"),
    }
    root.mkdir()
    with LibraryDB.open(root) as db:
        for path, fields in rows.items():
            (root / path).parent.mkdir(parents=True, exist_ok=True)
            (root / path).write_bytes(b"x" * fields.get("size", 10))
            db.upsert(Video(path=path, **fields))
        db.upsert(Video(path="Lakes/Gone - Away - Lakes.mp4", status="missing"))
    return root


@pytest.fixture
def client(library):
    db = LibraryDB.open(library, shared=True)
    manager = DownloadManager(library, db)
    status = PipelineStatus()
    server = ClipvaultServer(manager, port=0, pipeline=status)
    manager.start()
    server.start()
    port = server.server_address[1]
    cookie = session_cookie(server)

    def call(method, path, body=None):
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=30)
        headers = {"Host": f"127.0.0.1:{port}", **cookie}
        data = None
        if body is not None:
            data = json.dumps(body).encode()
            headers["Content-Type"] = "application/json"
        conn.request(method, path, body=data, headers=headers)
        res = conn.getresponse()
        raw = res.read()
        conn.close()
        ctype = res.getheader("Content-Type", "")
        return res.status, (json.loads(raw) if "json" in ctype else raw)

    call.status = status
    call.server = server
    yield call
    server.stop()
    manager.shutdown()
    db.close()


def _names(data):
    return [v["filename"] for v in data["videos"]]


def test_filtering_by_subtitles(client, library):
    summit = "Peaks/Carol - Summit - Peaks [720p Restored].mp4"
    with LibraryDB.open(library) as db:
        video = db.get(summit)
        assert video is not None
        video.has_sub = True
        db.upsert(video)
    data = client("GET", "/api/library?subtitles=yes")[1]
    assert _names(data) == ["Carol - Summit - Peaks [720p Restored].mp4"]
    assert {c["name"]: c["matching"] for c in data["collections"]} == {"Lakes": 0, "Peaks": 1}
    assert len(client("GET", "/api/library?subtitles=no")[1]["videos"]) == 3
    assert client("GET", "/api/library?subtitles=no&collection=Peaks")[1]["videos"] == []
    assert client("GET", "/api/library?subtitles=maybe")[0] == 409


def test_browsing_and_filtering(client):
    status, data = client("GET", "/api/library")
    assert status == 200
    assert _names(data) == [
        "Alice, Bob - Day 1 - Lakes [1080p].mp4", "Bob and Alice - Day 1 - Lakes [720p].mp4",
        "Carol - Summit - Peaks [720p Restored].mp4", "Odd name.mp4"]   # no review, no missing
    assert data["library"] == {"videos": 4, "size": 1800}
    assert all(isinstance(v["added"], float) for v in data["videos"])
    assert {p["name"]: p["count"] for p in data["people"]} == {"Alice": 2, "Bob": 2, "Carol": 1}
    assert all("matching" not in f for f in data["people"] + data["collections"])
    assert [c["name"] for c in data["collections"]] == ["Lakes", "Peaks"]

    assert _names(client("GET", "/api/library?person=carol")[1]) == [
        "Carol - Summit - Peaks [720p Restored].mp4"]
    assert len(client("GET", "/api/library?resolution=720p&collection=lakes")[1]["videos"]) == 1
    # A picked person or collection is that one only; partial matching is the search box's.
    assert client("GET", "/api/library?person=car")[1]["videos"] == []
    assert client("GET", "/api/library?collection=lake")[1]["videos"] == []
    # … unless searched for as typed: then any name containing it.
    assert _names(client("GET", "/api/library?person_has=car")[1]) == [
        "Carol - Summit - Peaks [720p Restored].mp4"]
    assert len(client("GET", "/api/library?collection_has=ake")[1]["videos"]) == 2
    assert client("GET", "/api/library?collection_has=nowhere")[1]["videos"] == []
    # A picked one wins over a typed one.
    assert len(client("GET", "/api/library?collection=Peaks&collection_has=ake")[1]["videos"]) == 1
    assert _names(client("GET", "/api/library?q=summit")[1]) == [
        "Carol - Summit - Peaks [720p Restored].mp4"]
    assert _names(client("GET", "/api/library?view=unnamed")[1]) == ["Odd name.mp4"]
    # Review items have their own page; the Library has no view of them.
    status, err = client("GET", "/api/library?view=review")
    assert status == 409 and "view is one of" in err["error"]
    # Sorting applies to the filtered result; each order has its own starting direction.
    data = client("GET", "/api/library?sort=size")[1]
    assert data["sort"] == "size" and data["desc"] is True
    assert [v["size"] for v in data["videos"]] == [900, 500, 300, 100]
    assert [v["size"] for v in client("GET", "/api/library?sort=size&order=asc")[1]["videos"]] == [
        100, 300, 500, 900]
    assert _names(client("GET", "/api/library?person=Alice&sort=size&order=asc")[1]) == [
        "Bob and Alice - Day 1 - Lakes [720p].mp4", "Alice, Bob - Day 1 - Lakes [1080p].mp4"]
    assert client("GET", "/api/library?sort=colour")[0] == 409   # as an unknown view is
    assert client("GET", "/api/library?order=sideways")[0] == 400
    assert client("GET", "/api/library?view=bogus")[0] == 409
    assert client("GET", "/api/library?offset=x")[0] == 400


def test_a_review_item_shows_its_library_copy(client):
    _, v = client("GET", "/api/library/video?path=" + quote("_review/Alice - Parked - Lakes.mp4"))
    assert v["library_copy"]["filename"] == "Alice, Bob - Day 1 - Lakes [1080p].mp4"


def test_only_files_the_library_knows_are_touched(client, library, tmp_path):
    (tmp_path / "secret.txt").write_text("no")
    for path in ("../secret.txt", "Lakes/Gone - Away - Lakes.mp4", "nope.mp4"):
        assert client("POST", "/api/library/trash", {"path": path})[0] == 409
        assert client("GET", f"/api/thumb?path={quote(path)}")[0] == 404
    assert (tmp_path / "secret.txt").exists()


def test_rename_moves_the_file_and_its_row_keeping_tags(client, library):
    status, moved = client("POST", "/api/library/rename", {
        "path": "Odd name.mp4", "people": "alice, Dee", "title": "Picnic",
        "collection": "lakes"})
    assert status == 200
    # The library's spellings, its existing Lakes folder, and the row followed the file.
    assert moved["path"] == "Lakes/Alice, Dee - Picnic - Lakes.mp4"
    assert (library / "Lakes" / "Alice, Dee - Picnic - Lakes.mp4").exists()
    assert not (library / "Odd name.mp4").exists()
    with LibraryDB.open(library) as db:
        row = db.get("Lakes/Alice, Dee - Picnic - Lakes.mp4")
        assert row is not None and row.height == 480
        assert db.get("Odd name.mp4") is None

    _, moved = client("POST", "/api/library/rename", {
        "path": "Peaks/Carol - Summit - Peaks [720p Restored].mp4", "people": "Carol",
        "title": "Summit at dawn", "collection": "New Trip"})
    assert moved["path"] == "New Trip/Carol - Summit at dawn - New Trip [720p Restored].mp4"

    # A blank field is "Unknown" when renaming.
    status, moved = client("POST", "/api/library/rename", {
        "path": "Lakes/Bob and Alice - Day 1 - Lakes [720p].mp4", "people": "Alice",
        "title": "Day 1", "collection": ""})
    assert status == 200 and moved["path"] == "Unknown/Alice - Day 1 - Unknown [720p].mp4"


def test_rename_refuses_to_overwrite(client, library):
    status, err = client("POST", "/api/library/rename", {
        "path": "Lakes/Bob and Alice - Day 1 - Lakes [720p].mp4", "people": "Alice, Bob",
        "title": "Day 1", "collection": "Lakes"})
    # Different tags, so a different name: allowed. Now make it collide outright.
    assert status == 200
    (library / "Peaks" / "Carol - Clash - Peaks.mp4").write_text("mine")
    with LibraryDB.open(library) as db:
        db.upsert(Video(path="Peaks/Carol - Other - Peaks.mp4"))
    (library / "Peaks" / "Carol - Other - Peaks.mp4").write_text("v")
    status, err = client("POST", "/api/library/rename", {
        "path": "Peaks/Carol - Other - Peaks.mp4", "people": "Carol", "title": "Clash",
        "collection": "Peaks"})
    assert status == 409 and "already exists" in err["error"]
    assert (library / "Peaks" / "Carol - Clash - Peaks.mp4").read_text() == "mine"


def test_a_file_the_pipeline_is_working_on_is_left_alone(client, library):
    client.status.begin_batch(["Odd name.mp4"])
    client.status.begin_file("Odd name.mp4")
    status, err = client("POST", "/api/library/trash", {"path": "Odd name.mp4"})
    assert status == 409 and "working on" in err["error"]
    assert (library / "Odd name.mp4").exists()


def test_trash_moves_to_the_trash_and_forgets_the_row(client, library):
    assert client("POST", "/api/library/trash", {"path": "Odd name.mp4"})[0] == 200
    assert not (library / "Odd name.mp4").exists()
    with LibraryDB.open(library) as db:
        assert db.get("Odd name.mp4") is None
        assert any(e["action"] == "trashed" for e in db.events())


def _ids(client):
    """Each video's id by path, the Review item's included."""
    paths = [*(v["path"] for v in client("GET", "/api/library")[1]["videos"]),
             "_review/Alice - Parked - Lakes.mp4"]
    return {p: client("GET", "/api/library/video?path=" + quote(p))[1]["id"] for p in paths}


def test_trash_many_moves_each_to_the_trash_and_forgets_its_row(client, library, monkeypatch):
    import clipvault.library as library_module

    trashed = []
    real = library_module.move_to_trash

    def spy(path):
        trashed.append(path)
        real(path)

    monkeypatch.setattr(library_module, "move_to_trash", spy)
    ids = _ids(client)
    odd, summit = ids["Odd name.mp4"], ids["Peaks/Carol - Summit - Peaks [720p Restored].mp4"]
    status, data = client("POST", "/api/library/trash-many", {"ids": [odd, summit, odd]})
    assert status == 200
    assert data["results"] == [   # each id once, in the order asked
        {"id": odd, "path": "Odd name.mp4", "ok": True, "error": "", "queued": False},
        {"id": summit, "path": "Peaks/Carol - Summit - Peaks [720p Restored].mp4", "ok": True,
         "error": "", "queued": False}]
    # Through the Trash, never deleted outright.
    assert trashed == [str(library / "Odd name.mp4"),
                       str(library / "Peaks/Carol - Summit - Peaks [720p Restored].mp4")]
    assert not (library / "Odd name.mp4").exists()
    with LibraryDB.open(library) as db:
        assert db.get("Odd name.mp4") is None
        assert sum(e["action"] == "trashed" for e in db.events()) == 2


def test_trash_many_reports_what_cant_go_and_trashes_the_rest(client, library):
    ids = _ids(client)
    parked, odd, lake = ids[PARKED], ids["Odd name.mp4"], ids[LAKE]
    (library / LAKE).unlink()                         # gone from the disk behind its back
    client.status.begin_batch(["Odd name.mp4"])
    client.status.begin_file("Odd name.mp4")          # the pipeline is encoding it
    summit = ids["Peaks/Carol - Summit - Peaks [720p Restored].mp4"]
    status, data = client("POST", "/api/library/trash-many",
                          {"ids": [parked, odd, lake, 123456, summit]})
    assert status == 200
    by_id = {r["id"]: r for r in data["results"]}
    assert not by_id[parked]["ok"] and "Review" in by_id[parked]["error"]
    assert not by_id[odd]["ok"] and "working on" in by_id[odd]["error"]
    assert not by_id[lake]["ok"] and "isn't there" in by_id[lake]["error"]
    assert not by_id[123456]["ok"] and "doesn't know" in by_id[123456]["error"]
    assert by_id[summit]["ok"]
    assert (library / PARKED).exists() and (library / "Odd name.mp4").exists()
    with LibraryDB.open(library) as db:
        assert db.get(PARKED) is not None and db.get("Odd name.mp4") is not None


def test_trash_many_keeps_a_file_the_trash_refuses(client, library, monkeypatch):
    import clipvault.library as library_module

    def refuse(path):
        raise RuntimeError("no trash mechanism available")

    monkeypatch.setattr(library_module, "move_to_trash", refuse)
    odd = _ids(client)["Odd name.mp4"]
    status, data = client("POST", "/api/library/trash-many", {"ids": [odd]})
    assert status == 200
    [result] = data["results"]
    assert not result["ok"] and "couldn't move it to the Trash" in result["error"]
    assert (library / "Odd name.mp4").read_bytes() == b"x" * 100     # untouched
    with LibraryDB.open(library) as db:
        assert db.get("Odd name.mp4") is not None


def test_trash_many_moves_nothing_unless_the_copy_to_keep_is_there(client, library, own_trash):
    ids = _ids(client)
    keep, loses = ids[DAY_1], ids[DAY_1_720]
    (library / DAY_1).rename(library.parent / "moved.mp4")       # gone, but its row isn't
    status, err = client("POST", "/api/library/trash-many", {"ids": [loses], "keep": keep})
    assert status == 409 and "copy to keep isn't there" in err["error"]
    for wrong, code in ((loses, 409), (HUGE_ID, 404), (123456, 409)):
        assert client("POST", "/api/library/trash-many", {"ids": [loses], "keep": wrong})[0] == code
    assert (library / DAY_1_720).exists() and not own_trash.exists()
    (library.parent / "moved.mp4").rename(library / DAY_1)
    status, data = client("POST", "/api/library/trash-many", {"ids": [loses], "keep": keep})
    assert status == 200 and data["results"][0]["ok"]
    assert (library / DAY_1).exists() and (own_trash / DAY_1_720.split("/")[1]).exists()


@pytest.mark.parametrize("ids", [[], list(range(1, 502))])
def test_trash_many_takes_one_to_500_ids(client, library, ids):
    status, err = client("POST", "/api/library/trash-many", {"ids": ids})
    assert status == 400, err
    assert len(_files(library)) == 5


@needs("ffmpeg", "ffprobe")
def test_thumbnails_are_made_once_and_cached(client, library, make_video):
    video = make_video(library / "Peaks" / "Dee - Real - Peaks.mp4", "640x360", seconds=2)
    with LibraryDB.open(library) as db:
        db.upsert(Video(path="Peaks/Dee - Real - Peaks.mp4", duration=2.0,
                        size=video.stat().st_size))
    status, image = client("GET", "/api/thumb?path=" + quote("Peaks/Dee - Real - Peaks.mp4"))
    assert status == 200 and image[:2] == b"\xff\xd8"          # a JPEG
    # Just the one frame (the indexer makes the filmstrip and fingerprint), named after the
    # file's size and mtime rather than its path, so renaming or filing it keeps it.
    cached = [p.name for p in (library / ".clipvault-cache" / "thumbs").glob("*.jpg")]
    assert len(cached) == 1 and "strip" not in cached[0]
    status, strip = client("GET", "/api/strip?path=" + quote("Peaks/Dee - Real - Peaks.mp4"))
    assert status == 200 and strip[:2] == b"\xff\xd8"
    assert client("GET", "/api/thumb?path=" + quote("Peaks/Dee - Real - Peaks.mp4"))[1] == image
    # A file ffmpeg can't read gets a 404, not a crash.
    assert client("GET", "/api/thumb?path=" + quote("Odd name.mp4"))[0] == 404


@needs("ffmpeg", "ffprobe")
def test_a_frame_comes_at_the_videos_own_resolution_and_is_not_kept(client, library, make_video):
    name = "Peaks/Dee - Real - Peaks.mp4"
    video = make_video(library / name, "1280x720", seconds=2, bit10=True)
    with LibraryDB.open(library) as db:
        db.upsert(Video(path=name, duration=2.0, size=video.stat().st_size))
    url = "/api/frame?path=" + quote(name)
    status, early = client("GET", url + "&at=0.2")
    assert status == 200 and early[:2] == b"\xff\xd8"
    size = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "stream=width,height",
                           "-of", "csv=p=0", "-"], input=early, capture_output=True, check=True)
    assert size.stdout.split() == [b"1280,720"]
    assert client("GET", url + "&at=1.5")[1] != early
    assert not list(library.glob(".clipvault-cache/thumbs/*.jpg"))
    assert client("GET", url + "&at=99")[0] == 404            # past the end
    assert client("GET", "/api/frame?path=" + quote("Odd name.mp4"))[0] == 404
    for bad in ("-1", "nan", "inf", "x"):
        assert client("GET", url + "&at=" + bad)[0] == 400, bad


# ── the review queue ───────────────────────────────────────────────────

PARKED = "_review/Alice - Parked - Lakes.mp4"
COPY = "Lakes/Alice, Bob - Day 1 - Lakes [1080p].mp4"


def _park(library, name="Alice, Bob - Day 1 - Lakes [720p].mp4", reason="ambiguous",
          backend="cpu"):
    """A file the pipeline parked against COPY: after its encode (backend set) by default."""
    path = f"_review/{name}"
    (library / path).write_bytes(b"new")
    with LibraryDB.open(library) as db:
        db.upsert(Video(path=path, status="review", reason=reason, compared_with=COPY,
                        height=720, backend=backend))
    return path


def test_the_review_list_pairs_each_file_with_its_library_copy(client, library):
    _park(library)
    _, data = client("GET", "/api/library/review")
    assert [i["filename"] for i in data["items"]] == [
        "Alice - Parked - Lakes.mp4", "Alice, Bob - Day 1 - Lakes [720p].mp4"]
    assert all(i["library_copy"]["path"] == COPY for i in data["items"])
    assert client("GET", "/api/state")[1]["review_count"] == 2


@needs("ffmpeg", "ffprobe")
def test_review_items_carry_what_ffprobe_reads(client, library, make_video):
    # The parked file is a real video; the library copy is junk ffprobe can't read, and the
    # copy of a second item is unplugged: neither is an error for the list.
    make_video(library / PARKED, "320x240", seconds=1)
    _park(library)
    (library / COPY).unlink()
    _, data = client("GET", "/api/library/review")
    real = next(i for i in data["items"] if i["path"] == PARKED)
    assert real["media"]["video_codec"] == "H.264" and real["media"]["fps"] == 10.0
    assert all(i["library_copy"]["media"] is None for i in data["items"])
    _, detail = client("GET", "/api/library/video?path=" + quote(PARKED))
    assert detail["media"] == real["media"] and detail["library_copy"]["media"] is None
    # Browsing the library doesn't probe.
    assert "media" not in client("GET", "/api/library")[1]["videos"][0]


def test_keep_new_trashes_the_library_copy_and_releases_the_file(client, library):
    parked = _park(library)
    assert client("POST", "/api/library/decide", {"path": parked, "keep": "new"})[0] == 200
    assert not (library / COPY).exists()
    assert (library / "Alice, Bob - Day 1 - Lakes [720p].mp4").read_bytes() == b"new"
    with LibraryDB.open(library) as db:
        assert db.get(COPY) is None
        row = db.get("Alice, Bob - Day 1 - Lakes [720p].mp4")
        # Already encoded: back in the root as compressed, so the pipeline only sorts it.
        assert row is not None and row.status == "compressed" and row.compared_with == ""


def test_keep_new_on_a_never_encoded_downgrade_makes_it_new_input(client, library):
    assert client("POST", "/api/library/decide", {"path": PARKED, "keep": "new"})[0] == 200
    assert (library / "Alice - Parked - Lakes.mp4").exists()
    with LibraryDB.open(library) as db:
        assert db.get("Alice - Parked - Lakes.mp4") is None      # the pipeline will encode it


def test_keep_old_trashes_the_parked_file(client, library):
    assert client("POST", "/api/library/decide", {"path": PARKED, "keep": "old"})[0] == 200
    assert not (library / PARKED).exists() and (library / COPY).exists()
    with LibraryDB.open(library) as db:
        assert db.get(PARKED) is None


def test_keep_old_trashes_nothing_when_the_library_copy_has_gone(client, library, own_trash):
    (library / LAKE).unlink()
    status, err = client("POST", "/api/library/decide", {"path": PARKED, "keep": "old"})
    assert status == 409 and "isn't there any more" in err["error"]
    assert (library / PARKED).exists() and not own_trash.exists()


def test_keep_both_needs_a_different_video(client, library):
    parked = _park(library)
    status, err = client("POST", "/api/library/decide", {
        "path": parked, "keep": "both", "people": "Bob, Alice", "title": "day 1",
        "collection": "Lakes"})
    assert status == 409 and "same video" in err["error"]
    status, _ = client("POST", "/api/library/decide", {
        "path": parked, "keep": "both", "people": "Alice, Bob", "title": "Day 1 (Director's cut)",
        "collection": "Lakes"})
    assert status == 200
    assert (library / "Alice, Bob - Day 1 (Director's cut) - Lakes [720p].mp4").exists()
    assert (library / COPY).exists()


def test_deciding_needs_a_review_item(client):
    status, err = client("POST", "/api/library/decide", {"path": COPY, "keep": "new"})
    assert status == 409 and "isn't waiting in review" in err["error"]
    status, err = client("POST", "/api/library/decide", {"path": PARKED, "keep": "maybe"})
    assert status == 409


# ── naming help for the rename form ────────────────────────────────────


def test_the_fields_answer_offers_names_from_the_title_and_flags_a_taken_name(client):
    _, data = client("POST", "/api/name/fields", {
        "people": "", "title": "Carol and Bob at the Peaks", "collection": "",
        "path": "Odd name.mp4"})
    assert [(f["kind"], f["name"], f["title_without"]) for f in data["found"]] == [
        ("people", "Carol", "Bob at the Peaks"), ("people", "Bob", "Carol at the Peaks"),
        ("collection", "Peaks", "Carol and Bob at the")]
    assert data["same_as"] == []
    _, data = client("POST", "/api/name/fields", {
        "people": "bob, alice", "title": "day 1", "collection": "Lakes", "path": "Odd name.mp4"})
    assert sorted(data["same_as"]) == [
        "Lakes/Alice, Bob - Day 1 - Lakes [1080p].mp4", "Lakes/Bob and Alice - Day 1 - Lakes [720p].mp4"]
    # Renaming a video to its own name isn't a clash with itself.
    _, data = client("POST", "/api/name/fields", {
        "people": "Carol", "title": "Summit", "collection": "Peaks",
        "path": "Peaks/Carol - Summit - Peaks [720p Restored].mp4"})
    assert data["same_as"] == []


def test_the_title_answer_offers_names_too(client):
    _, data = client("POST", "/api/name", {"title": "Bob - Hiking with Carol - Mountains"})
    assert data["title"] == "Hiking with Carol"
    assert [(f["name"], f["title_without"]) for f in data["found"]] == [("Carol", "Hiking")]
    assert data["same_as"] == []


@needs("ffmpeg", "ffprobe")
def test_the_hover_filmstrip_is_made_once_and_cached(client, library, make_video):
    make_video(library / "Peaks" / "Dee - Real - Peaks.mp4", "640x360", seconds=3)
    with LibraryDB.open(library) as db:
        db.upsert(Video(path="Peaks/Dee - Real - Peaks.mp4", duration=3.0))
    path = quote("Peaks/Dee - Real - Peaks.mp4")
    status, image = client("GET", f"/api/strip?path={path}")
    assert status == 200 and image[:2] == b"\xff\xd8"
    import subprocess
    strip = next((library / ".clipvault-cache" / "thumbs").glob("*-strip12.jpg"))
    size = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "stream=width,height",
                           "-of", "csv=p=0", str(strip)], capture_output=True, text=True).stdout
    assert size.strip() == "3840,180"                   # twelve 320-wide frames side by side
    assert client("GET", f"/api/strip?path={path}")[1] == image
    assert client("GET", "/api/strip?path=" + quote("Odd name.mp4"))[0] == 404   # no length


def test_renaming_fills_blank_fields_with_unknown(client, library):
    _, data = client("POST", "/api/name/fields", {
        "people": "", "title": "Picnic", "collection": " ", "fill_unknown": True,
        "path": "Odd name.mp4"})
    assert data["stem"] == "Unknown - Picnic - Unknown" and data["complete"]
    _, data = client("POST", "/api/name/fields", {"people": "", "title": "Picnic",
                                                  "collection": ""})
    assert not data["complete"]                         # a download doesn't fill them in
    status, moved = client("POST", "/api/library/rename", {
        "path": "Odd name.mp4", "people": "Carol", "title": "", "collection": "Clips"})
    assert status == 200 and moved["path"] == "Clips/Carol - Unknown - Clips.mp4"


# ── parts of one video ─────────────────────────────────────────────────


def test_parts_are_offered_and_a_dismissal_sticks(client, library):
    with LibraryDB.open(library) as db:
        for path in ("Lakes/Alice - Trip P1 - Lakes.mp4", "Peaks/Alice, Bob - Trip Part 2 - Peaks.mp4",
                     "trip part 3.mp4"):
            (library / path).parent.mkdir(exist_ok=True)
            (library / path).write_bytes(b"x")
            db.upsert(Video(path=path, duration=60.0))
    _, data = client("GET", "/api/library/parts")
    [group] = data["groups"]
    assert group["sure"] and group["gaps"] == [] and group["doubled"] == []
    assert [(m["filename"], m["first"]) for m in group["members"]] == [
        ("Alice - Trip P1 - Lakes.mp4", 1), ("Alice, Bob - Trip Part 2 - Peaks.mp4", 2),
        ("trip part 3.mp4", 3)]
    assert group["name"] == {"people": "Alice, Bob", "title": "Trip", "collection": "Lakes"}

    assert client("POST", "/api/library/parts/dismiss", {"ids": group["ids"]})[0] == 200
    assert client("GET", "/api/library/parts")[1]["groups"] == []
    assert client("POST", "/api/library/parts/dismiss", {"ids": [1]})[0] == 409
    assert client("POST", "/api/library/parts/dismiss", {"ids": "x"})[0] == 400



def test_rename_wont_file_into_an_ignored_folder(client, library):
    (library / "Peaks" / ".clipvault-ignore").write_text("")
    status, err = client("POST", "/api/library/rename", {
        "path": "Odd name.mp4", "people": "Dee", "title": "Hike", "collection": "Peaks"})
    assert status == 409 and ".clipvault-ignore" in err["error"]
    assert (library / "Odd name.mp4").exists()


def test_sort_orders_put_videos_with_nothing_to_sort_by_last():
    from clipvault.library import sort_videos
    videos = [
        Video(path="b.mp4", size=0, duration=30, mtime=200),
        Video(path="Peaks/Carol - Hike - Peaks.mp4", size=50, duration=0, mtime=100),
        Video(path="Lakes/Alice - Swim - Lakes.mp4", size=10, duration=90, mtime=300),
        Video(path="a.mp4", size=10, duration=10, mtime=0),
    ]
    order = lambda *a: [v.filename for v in sort_videos(videos, *a)]   # noqa: E731
    assert order("name") == ["a.mp4", "Alice - Swim - Lakes.mp4", "b.mp4", "Carol - Hike - Peaks.mp4"]
    assert order("size") == ["Carol - Hike - Peaks.mp4", "a.mp4", "Alice - Swim - Lakes.mp4", "b.mp4"]
    assert order("size", False) == ["a.mp4", "Alice - Swim - Lakes.mp4", "Carol - Hike - Peaks.mp4", "b.mp4"]
    assert order("duration") == ["Alice - Swim - Lakes.mp4", "b.mp4", "a.mp4", "Carol - Hike - Peaks.mp4"]
    assert order("added") == ["Alice - Swim - Lakes.mp4", "b.mp4", "Carol - Hike - Peaks.mp4", "a.mp4"]
    # No collection (a badly named file) sorts after the named ones, either way round.
    assert order("collection") == ["Alice - Swim - Lakes.mp4", "Carol - Hike - Peaks.mp4", "a.mp4", "b.mp4"]
    assert order("collection", True) == ["Carol - Hike - Peaks.mp4", "Alice - Swim - Lakes.mp4", "a.mp4", "b.mp4"]
    assert order("people") == ["Alice - Swim - Lakes.mp4", "Carol - Hike - Peaks.mp4", "a.mp4", "b.mp4"]


# ── Download, and Open/Reveal only on the Mac ──────────────────────────

LAKE = "Lakes/Alice, Bob - Day 1 - Lakes [1080p].mp4"


def _http(client, host: str | None = None):
    from fastapi.testclient import TestClient
    server = client.server
    base = f"https://{host}" if host else f"http://127.0.0.1:{server.port}"
    if host:
        server.hosts = frozenset({host})
    return TestClient(server.app, base_url=base, headers=session_cookie(server),
                      follow_redirects=False)


def test_download_streams_a_known_file_with_ranges(client, library):
    (library / LAKE).write_bytes(bytes(range(256)) * 4)
    http = _http(client, "mac.tail1.ts.net")              # from a phone, through Tailscale
    res = http.get("/api/library/download", params={"path": LAKE})
    assert res.status_code == 200 and res.content == bytes(range(256)) * 4
    assert res.headers["accept-ranges"] == "bytes"
    assert res.headers["content-disposition"].startswith("inline;")
    assert res.headers["content-type"] == "video/mp4"
    res = http.get("/api/library/download", params={"path": LAKE},
                   headers={"Range": "bytes=10-19"})
    assert res.status_code == 206 and res.content == bytes(range(10, 20))
    assert res.headers["content-range"] == "bytes 10-19/1024"
    video_id = client("GET", "/api/library/video?path=" + quote(LAKE))[1]["id"]
    assert http.get("/api/library/download", params={"id": video_id}).status_code == 200


@pytest.mark.parametrize("path", [
    "../outside.mp4", "Lakes/../../outside.mp4", "/etc/hosts", "Lakes/Not known.mp4",
    "Lakes/Gone - Away - Lakes.mp4", "",
])
def test_download_refuses_anything_the_library_doesnt_know(client, library, tmp_path, path):
    (tmp_path / "outside.mp4").write_bytes(b"secret")
    (library / "Lakes" / "Not known.mp4").write_bytes(b"x")
    res = _http(client).get("/api/library/download", params={"path": path})
    assert res.status_code == 404 and "error" in res.json()
    assert _http(client).get("/api/library/download", params={"id": 99999}).status_code == 404


def test_open_and_reveal_only_on_the_mac(client, library, monkeypatch):
    from clipvault.library import Library
    opened = []
    monkeypatch.setattr(Library, "open", lambda self, path, reveal=False: opened.append(
        (path, reveal)))
    remote = _http(client, "mac.tail1.ts.net")
    for action in ("open", "reveal"):
        res = remote.post(f"/api/library/{action}", json={"path": LAKE})
        assert res.status_code == 403 and "Download" in res.json()["error"]
    assert opened == []
    local = _http(client)
    assert local.post("/api/library/open", json={"path": LAKE}).status_code == 200
    assert local.post("/api/library/reveal", json={"path": LAKE}).status_code == 200
    assert opened == [(LAKE, False), (LAKE, True)]


# ── one identity for a video ───────────────────────────────────────────


def test_every_video_answer_carries_its_id_and_routes_take_it(client, library):
    _, page = client("GET", "/api/library")
    assert all(isinstance(v["id"], int) for v in page["videos"])
    by_path = {v["path"]: v["id"] for v in page["videos"]}
    _, items = client("GET", "/api/library/review")
    assert all(isinstance(i["id"], int) and i["library_copy"]["id"] == by_path[LAKE]
               for i in items["items"])
    _, video = client("GET", f"/api/library/video?id={by_path[LAKE]}")
    assert video["path"] == LAKE and video["id"] == by_path[LAKE]
    status, data = client("GET", "/api/library/video?id=99999")
    assert status == 409 and "doesn't know" in data["error"]


HUGE_ID = 99999999999999999999999


@pytest.mark.parametrize("method, route, body", [
    ("GET", f"/api/library/video?id={HUGE_ID}", None),
    ("GET", f"/api/thumb?id={HUGE_ID}", None),
    ("GET", f"/api/strip?id={HUGE_ID}", None),
    ("GET", f"/api/frame?id={HUGE_ID}", None),
    ("GET", f"/api/library/download?id={HUGE_ID}", None),
    ("POST", "/api/library/rename", {"id": HUGE_ID, "people": "A", "title": "B", "collection": "C"}),
    ("POST", "/api/library/trash", {"id": HUGE_ID}),
    ("POST", "/api/library/trash-many", {"ids": [HUGE_ID]}),
    ("POST", "/api/library/trash-many", {"ids": [1], "keep": HUGE_ID}),
    ("POST", "/api/library/open", {"id": HUGE_ID}),
    ("POST", "/api/library/reveal", {"id": HUGE_ID}),
    ("POST", "/api/library/decide", {"id": HUGE_ID, "keep": "new"}),
    ("POST", "/api/library/merge/plan", {"ids": [HUGE_ID, HUGE_ID + 1]}),
    ("POST", "/api/library/duplicates/dismiss", {"ids": [HUGE_ID, HUGE_ID + 1]}),
    ("POST", "/api/library/parts/dismiss", {"ids": [HUGE_ID, HUGE_ID + 1]}),
    ("POST", "/api/library/merge", {"ids": [HUGE_ID, HUGE_ID + 1]}),
    ("POST", f"/api/library/merge/{HUGE_ID}/discard", {}),
    ("POST", f"/api/library/merge/{HUGE_ID}/forget", {}),
    ("DELETE", f"/api/downloads/{HUGE_ID}", None),
    ("POST", f"/api/downloads/{HUGE_ID}/retry", {}),
    ("POST", f"/api/downloads/{HUGE_ID}/cancel", {}),
    ("POST", f"/api/downloads/{HUGE_ID}/name", {"name": "x"}),
])
def test_an_id_past_the_integer_range_is_a_404_not_a_500(client, method, route, body):
    status, data = client(method, route, body)
    assert status == 404 and data["error"], (status, data)


def test_a_video_keeps_its_id_when_renamed(client, library):
    video_id = client("GET", "/api/library/video?path=" + quote(LAKE))[1]["id"]
    status, moved = client("POST", "/api/library/rename", {
        "id": video_id, "people": "Alice, Bob", "title": "Day One", "collection": "Peaks"})
    assert status == 200 and moved["id"] == video_id
    assert moved["path"] == "Peaks/Alice, Bob - Day One - Peaks [1080p].mp4"
    assert client("GET", f"/api/library/video?id={video_id}")[1]["path"] == moved["path"]
    assert client("POST", "/api/library/trash", {"id": video_id})[0] == 200
    assert not (library / moved["path"]).exists()


def test_the_api_schema_is_typed(client):
    schema = client.server.app.openapi()
    paths = schema["paths"]
    ok = paths["/api/state"]["get"]["responses"]["200"]["content"]["application/json"]
    assert ok["schema"]["$ref"].endswith("/State")
    assert "image/jpeg" in paths["/api/thumb"]["get"]["responses"]["200"]["content"]
    assert "206" in paths["/api/library/download"]["get"]["responses"]
    rename = paths["/api/library/rename"]["post"]["responses"]
    assert rename["409"]["content"]["application/json"]["schema"]["$ref"].endswith("/ErrorOut")
    assert {"Video", "LibraryPage", "Pipeline", "MergePlan", "Me"} <= set(
        schema["components"]["schemas"])


def test_a_video_says_where_it_was_downloaded_from(client, library):
    links = {"https://example.com/first": DAY_1, "https://example.com/again": DAY_1,
             "https://example.com/other": "Odd name.mp4"}
    with LibraryDB.open(library) as db:
        for url, path in links.items():
            db.save_download(Download(url=url, status="imported", library_path=path, cleared=1))
        db.save_download(Download(url="https://example.com/failed", status="failed",
                                  library_path=DAY_1))
    ids = _ids(client)
    _, video = client("GET", f"/api/library/video?id={ids[DAY_1]}")
    assert video["link"] == "https://example.com/again"       # the latest, cleared or not
    summit = ids["Peaks/Carol - Summit - Peaks [720p Restored].mp4"]
    assert client("GET", f"/api/library/video?id={summit}")[1]["link"] == ""
    # It follows the video through a rename.
    status, _ = client("POST", "/api/library/rename", {
        "id": ids[DAY_1], "people": "Alice", "title": "Renamed", "collection": "Lakes"})
    assert status == 200
    _, video = client("GET", f"/api/library/video?id={ids[DAY_1]}")
    assert video["title"] == "Renamed" and video["link"] == "https://example.com/again"


@needs("ffmpeg", "ffprobe")
def test_a_videos_media_facts_are_read_on_their_own(client, library, make_video):
    make_video(library / LAKE)
    ids = _ids(client)
    status, data = client("GET", f"/api/library/media?id={ids[LAKE]}")
    assert status == 200 and data["media"]["video_codec"] == "H.264"
    assert client("GET", f"/api/library/media?id={ids['Odd name.mp4']}")[1] == {"media": None}
    assert client("GET", "/api/library/media?id=99999")[0] >= 400
    # The details themselves never wait for ffprobe.
    assert not client("GET", f"/api/library/video?id={ids[LAKE]}")[1].get("media")


def test_any_two_library_videos_can_be_compared(client, library):
    ids = _ids(client)
    a, b = (ids["Lakes/Alice, Bob - Day 1 - Lakes [1080p].mp4"],
            ids["Peaks/Carol - Summit - Peaks [720p Restored].mp4"])
    status, data = client("GET", f"/api/library/compare?id={a}&id={b}")
    assert status == 200
    assert [v["id"] for v in data["videos"]] == [a, b]
    # The files are junk ffprobe can't read, and neither has a fingerprint: no error.
    assert [v["media"] for v in data["videos"]] == [None, None]
    assert data["same_picture"] is None
    assert client("GET", f"/api/library/compare?id={a}&id={a}")[0] == 409
    assert client("GET", f"/api/library/compare?id={a}&id=99999")[0] == 409
    assert client("GET", f"/api/library/compare?id={a}")[0] == 400
    assert client("GET", f"/api/library/compare?id={a}&id={HUGE_ID}")[0] == 404
    # Three at once; their lengths aren't known, so none is suggested.
    c = ids["Odd name.mp4"]
    data = client("GET", f"/api/library/compare?id={a}&id={b}&id={c}")[1]
    assert [v["id"] for v in data["videos"]] == [a, b, c]
    assert data["judgement"]["suggested"] is None
    assert data["judgement"]["best"] == [["resolution"], [], []]


FP = ",".join(f"{0x0F0F0F0F0F0F0F0F + i:016x}" for i in range(12))
OTHER_FP = ",".join(f"{~(0x0F0F0F0F0F0F0F0F + i) & (2**64 - 1):016x}" for i in range(12))
DAY_1 = "Lakes/Alice, Bob - Day 1 - Lakes [1080p].mp4"
DAY_1_720 = "Lakes/Bob and Alice - Day 1 - Lakes [720p].mp4"
SUMMIT = "Peaks/Carol - Summit - Peaks [720p Restored].mp4"


def _set(library, path, **fields):
    with LibraryDB.open(library) as db:
        row = db.get(path)
        assert row is not None
        for name, value in fields.items():
            setattr(row, name, value)
        db.upsert(row)


def _duplicates(client, query=""):
    status, data = client("GET", f"/api/library/duplicates{query}")
    assert status == 200, data
    return data


@pytest.fixture
def duplicates(library):
    """Day 1 twice by name (900 and 500 bytes), and Summit's picture as Odd name (300, 100)."""
    for path in (DAY_1, DAY_1_720):
        _set(library, path, duration=600.0)
    for path in (SUMMIT, "Odd name.mp4"):
        _set(library, path, duration=300.0, fingerprint=FP)
    # Parked against Day 1 under the same name: Review's to settle, so never listed.
    _set(library, "_review/Alice - Parked - Lakes.mp4", duration=300.0, fingerprint=FP)


def test_duplicate_sets_suggest_a_copy_and_the_space_it_frees(client, duplicates):
    data = _duplicates(client)
    ids = _ids(client)
    assert (data["total"], data["frees"], data["sort"]) == (2, 600, "space")
    day, summit = data["sets"]
    assert day["ids"] == [ids[DAY_1], ids[DAY_1_720]] and day["why"] == "name"
    assert day["judgement"] == {"suggested": ids[DAY_1], "why": "Higher resolution",
                                "best": [["resolution"], []]}
    assert day["frees"] == 500
    assert {v["path"] for v in summit["videos"]} == {SUMMIT, "Odd name.mp4"}
    assert summit["why_text"] == "same picture, different names" and summit["frees"] == 100
    assert [s["frees"] for s in _duplicates(client, "?sort=name")["sets"]] == [500, 100]
    # A search finds the whole set by one of its names.
    found = _duplicates(client, "?q=odd")
    assert (found["total"], found["frees"], len(found["sets"][0]["videos"])) == (1, 100, 2)
    later = _duplicates(client, "?offset=1")
    assert later["total"] == 2 and len(later["sets"]) == 1
    assert client("GET", "/api/library/duplicates?sort=colour")[0] == 409
    assert client("GET", "/api/library/duplicates?offset=-1")[0] == 400
    for ids in (["x"], [summit["ids"][0]]):
        assert client("POST", "/api/library/duplicates/dismiss", {"ids": ids})[0] >= 400


def test_the_kept_copy_takes_the_name_it_lacks_from_the_one_trashed(client, library, duplicates,
                                                                    own_trash):
    summit = _duplicates(client, "?q=odd")["sets"][0]
    ids = _ids(client)
    odd, named = ids["Odd name.mp4"], ids[SUMMIT]
    fill = dict(zip(summit["ids"], summit["fills"], strict=True))
    assert fill[named] is None
    assert fill[odd] == {"people": "Carol", "title": "Summit", "collection": "Peaks",
                         "filename": "Carol - Summit - Peaks.mp4"}
    _, compared = client("GET", f"/api/library/compare?id={odd}&id={named}")
    assert compared["fills"] == [fill[odd], None]
    name = {k: fill[odd][k] for k in ("people", "title", "collection")}
    # Nothing goes for a name that can't be, or without saying which copy it's for.
    for body in ({"keep": odd, "rename": name | {"people": ""}}, {"rename": name}):
        assert client("POST", "/api/library/trash-many", {"ids": [named], **body})[0] in (400, 409)
    assert (library / SUMMIT).exists() and not own_trash.exists()
    status, data = client("POST", "/api/library/trash-many",
                          {"ids": [named], "keep": odd, "rename": name})
    assert status == 200 and data["results"][0]["ok"]
    assert (data["renamed"], data["rename_error"]) == ("Carol - Summit - Peaks.mp4", "")
    assert (library / "Peaks/Carol - Summit - Peaks.mp4").read_bytes() == b"x" * 100
    assert (own_trash / SUMMIT.split("/")[1]).exists()
    _, video = client("GET", f"/api/library/video?id={odd}")
    assert video["path"] == "Peaks/Carol - Summit - Peaks.mp4"


def test_the_kept_copy_keeps_its_name_when_it_cant_be_given_the_new_one(client, library,
                                                                        duplicates):
    ids = _ids(client)
    odd, named = ids["Odd name.mp4"], ids[SUMMIT]
    name = {"people": "Carol", "title": "Summit", "collection": "Peaks"}
    # Not every other copy went.
    _, data = client("POST", "/api/library/trash-many",
                     {"ids": [named, 123456], "keep": odd, "rename": name})
    assert data["renamed"] is None and "not every" in data["rename_error"]
    # Something else has the name.
    (library / "Peaks/Carol - Summit - Peaks.mp4").write_bytes(b"another")
    _, data = client("POST", "/api/library/trash-many",
                     {"ids": [ids[DAY_1_720]], "keep": odd, "rename": name})
    assert data["results"][0]["ok"] and data["renamed"] is None
    assert "already exists" in data["rename_error"]
    # A name the disk can't hold is only found out at the end.
    _, data = client("POST", "/api/library/trash-many",
                     {"ids": [ids[DAY_1]], "keep": odd, "rename": name | {"title": "x" * 400}})
    assert data["results"][0]["ok"] and data["renamed"] is None and data["rename_error"]
    assert (library / "Odd name.mp4").exists()
    assert (library / "Peaks/Carol - Summit - Peaks.mp4").read_bytes() == b"another"


def test_the_copy_preference_changes_the_suggestion_and_is_kept(client, duplicates):
    ids = _ids(client)
    assert client("GET", "/api/state")[1]["copy_preference"] == "quality"
    assert client("POST", "/api/settings/copies", {"prefer": "size"}) == (200, {"prefer": "size"})
    assert client("GET", "/api/state")[1]["copy_preference"] == "size"
    day = _duplicates(client)["sets"][0]
    assert day["judgement"]["suggested"] == ids[DAY_1_720] and day["frees"] == 900
    compared = client("GET", f"/api/library/compare?id={ids[DAY_1]}&id={ids[DAY_1_720]}")[1]
    assert compared["judgement"]["suggested"] == ids[DAY_1_720]
    assert config.copy_preference(client.server.auth.folder) == "size"
    assert client("POST", "/api/settings/copies", {"prefer": "prettiest"})[0] == 400


def test_a_set_with_different_pictures_frees_nothing(client, library, duplicates):
    _set(library, DAY_1, fingerprint=FP)
    _set(library, DAY_1_720, fingerprint=OTHER_FP)
    day = next(s for s in _duplicates(client)["sets"] if len(s["ids"]) == 2 and s["frees"] == 0)
    assert day["why"] == "name, different picture"
    assert day["judgement"]["suggested"] is None


def test_keep_all_hides_any_set_until_another_copy_joins(client, library, duplicates):
    day = _duplicates(client)["sets"][0]
    assert day["why"] == "name"
    assert client("POST", "/api/library/duplicates/dismiss", {"ids": day["ids"]})[0] == 200
    assert _duplicates(client)["total"] == 1
    assert client("POST", "/api/library/duplicates/restore", {"ids": day["ids"][::-1]})[0] == 200
    assert _duplicates(client)["total"] == 2
    assert client("POST", "/api/library/duplicates/dismiss", {"ids": day["ids"]})[0] == 200
    path = "Old/Alice, Bob - Day 1 - Lakes.mp4"
    (library / "Old").mkdir()
    (library / path).write_bytes(b"x" * 50)
    with LibraryDB.open(library) as db:
        db.upsert(Video(path=path, height=480, size=50, duration=600.0))
    assert len(_duplicates(client)["sets"][0]["ids"]) == 3


def test_grouping_is_reused_and_never_offers_a_file_that_has_gone(client, library, duplicates,
                                                                  monkeypatch):
    runs = []
    real = core.content_groups
    monkeypatch.setattr(core, "content_groups", lambda items: runs.append(1) or real(items))
    _duplicates(client)
    _duplicates(client, "?q=odd")
    assert len(runs) == 1
    ids = _ids(client)
    # A rename is seen without grouping again; a trashed file leaves its set at once.
    assert client("POST", "/api/library/rename", {"id": ids["Odd name.mp4"], "people": "Dan",
                                                  "title": "Ridge", "collection": "Peaks"})[0] == 200
    names = {v["filename"] for s in _duplicates(client)["sets"] for v in s["videos"]}
    assert "Odd name.mp4" not in names and any(n.startswith("Dan - Ridge") for n in names)
    assert len(runs) == 1
    assert client("POST", "/api/library/trash", {"id": ids[SUMMIT]})[0] == 200
    assert [s["why"] for s in _duplicates(client)["sets"]] == ["name"]
    assert len(runs) == 2


def test_a_review_item_carries_the_judgement_against_its_copy(client, library):
    parked = "_review/Alice - Parked - Lakes.mp4"
    for path in (parked, DAY_1):
        _set(library, path, duration=600.0)
    item = client("GET", "/api/library/review")[1]["items"][0]
    assert item["judgement"]["suggested"] == item["library_copy"]["id"]
    assert item["judgement"]["best"] == [[], ["resolution"]]
    _set(library, DAY_1, status="missing")
    item = client("GET", "/api/library/review")[1]["items"][0]
    assert item["library_copy"] is None and item["judgement"] is None


def test_several_people_narrow_the_library_to_the_videos_with_all_of_them(client, library):
    with LibraryDB.open(library, shared=True) as db:
        db.upsert(Video(path="Peaks/Alice - Ridge - Peaks [1080p].mp4", height=1080))
    counts = lambda data, kind: {  # noqa: E731
        f["name"]: (f["matching"], f["count"]) for f in data[kind]}
    both = client("GET", "/api/library?person=alice,Bob")[1]
    assert _names(both) == ["Alice, Bob - Day 1 - Lakes [1080p].mp4",
                            "Bob and Alice - Day 1 - Lakes [720p].mp4"]
    assert client("GET", "/api/library?person=Alice,Carol")[1]["videos"] == []
    # A typed one narrows the picked ones too.
    assert len(_names(client("GET", "/api/library?person=Alice&person_has=bo")[1])) == 2

    # Each collection says how many of theirs it has, of how many in all…
    alice = client("GET", "/api/library?person=Alice")[1]
    assert counts(alice, "collections") == {"Lakes": (2, 2), "Peaks": (1, 2)}
    assert counts(both, "collections") == {"Lakes": (2, 2), "Peaks": (0, 2)}
    # …whichever collection is picked, while a person's count is within it.
    peaks = client("GET", "/api/library?person=Alice&collection=Peaks")[1]
    assert counts(peaks, "collections") == {"Lakes": (2, 2), "Peaks": (1, 2)}
    assert counts(peaks, "people") == {"Alice": (1, 3), "Bob": (0, 2), "Carol": (0, 1)}
