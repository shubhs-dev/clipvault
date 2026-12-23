"""End-to-end test of the web app in a real browser, against a real clipvault process.

Skipped where Playwright isn't installed (CI doesn't install it); run it locally, after
`cd frontend && pnpm run build`:

    uv run --with playwright pytest tests/test_e2e.py

CHROMIUM_PATH points it at a Chromium binary other than the one Playwright downloads.

It makes a dev library (`scripts/dev-library`: ffmpeg clips, a Review item, downloads), starts
`clipvault` on it with a throwaway CLIPVAULT_CONFIG_DIR, a fake `yt-dlp` first on PATH, and HOME
and a Trash of its own inside the test's tmp dir (`own_trash`), then drives the
built app: log in, add a download, rename a video, decide a Review item. The requests are the
app's own, same-origin ones, so this is also what checks the server's Host/Origin/JSON rules
against a real browser.
"""

from __future__ import annotations

import os
import re
import shutil
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from urllib.parse import quote

import pytest
from conftest import OWN_TRASH, needs

from clipvault import store
from clipvault.server import app_dir

sync_api = pytest.importorskip("playwright.sync_api")
expect = sync_api.expect

REPO = Path(__file__).resolve().parent.parent
PASSWORD = "dev-library"

pytestmark = [
    needs("ffmpeg", "ffprobe"),
    pytest.mark.skipif(not (app_dir() / "index.html").is_file(),
                       reason="the app isn't built: cd frontend && pnpm install && pnpm run build"),
]


def free_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


@contextmanager
def running_clipvault(folder: Path, *extra: str, mac: bool = False) -> Iterator[tuple[str, Path, Path]]:
    """clipvault on a fresh dev library in *folder*: (base URL, library root, trash folder).
    *mac*: the library keeps its database on the Mac (a data folder of its own)."""
    made = subprocess.run([sys.executable, str(REPO / "scripts" / "dev-library"), str(folder)],
                          capture_output=True, text=True)
    assert made.returncode == 0, made.stderr
    root = folder / "library"
    # The pipeline would encode this one a few seconds in; the test doesn't want it moving.
    (root / "Frank - Rooftop Timelapse - City Walks.mp4").unlink()
    home = folder / "home"
    home.mkdir()
    port = free_port()
    trash = folder / "trash"
    env = dict(os.environ, HOME=str(home), CLIPVAULT_TEST_TRASH=str(trash),
               PYTHONPATH=str(OWN_TRASH), CLIPVAULT_CONFIG_DIR=str(folder / "config"),
               CLIPVAULT_DATA_DIR=str(folder / "data"),
               PATH=f"{folder / 'bin'}{os.pathsep}{os.environ['PATH']}", NO_COLOR="1",
               PYTHONUTF8="1")
    if mac:
        # As the Settings switch leaves it: the disk's database is copied onto the Mac at start.
        store.record_mode(root, "mac", folder / "config")
    log = (folder / "clipvault.log").open("w")
    proc = subprocess.Popen([sys.executable, "-m", "clipvault.cli", "-b", "-P", str(port), *extra,
                             str(root)], env=env, stdout=log, stderr=subprocess.STDOUT)
    url = f"http://127.0.0.1:{port}"
    try:
        end = time.monotonic() + 60
        while True:
            try:
                urllib.request.urlopen(f"{url}/api/me", timeout=2).read()
                break
            except (urllib.error.URLError, ConnectionError, TimeoutError):   # slow to start under load
                assert proc.poll() is None, (folder / "clipvault.log").read_text()
                assert time.monotonic() < end, "clipvault didn't start"
                time.sleep(0.3)
        yield url, root, trash
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=20)
        except subprocess.TimeoutExpired:
            proc.kill()
        log.close()
        shutil.rmtree(folder, ignore_errors=True)


@pytest.fixture(scope="module")
def clipvault(tmp_path_factory: pytest.TempPathFactory):
    """A running clipvault on a fresh dev library: (base URL, library root, trash folder)."""
    with running_clipvault(tmp_path_factory.mktemp("e2e")) as running:
        yield running


@pytest.fixture(scope="module")
def browser():
    with sync_api.sync_playwright() as p:
        try:
            chromium = p.chromium.launch(executable_path=os.environ.get("CHROMIUM_PATH"))
        except Exception as exc:  # noqa: BLE001 — no browser binary: nothing to drive
            pytest.skip(f"no Chromium for Playwright: {exc}")
        yield chromium
        chromium.close()


@pytest.fixture
def page(browser, clipvault):
    context = browser.new_context(viewport={"width": 1100, "height": 800})
    page = context.new_page()
    errors: list[str] = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    # A wrong password and the logged-out checks are 401s the browser logs; script errors fail.
    page.on("console", lambda m: errors.append(m.text) if m.type == "error"
            and not m.text.startswith("Failed to load resource") else None)
    yield page
    context.close()
    assert errors == []


def log_in(page, url: str) -> None:
    page.goto(url)
    expect(page).to_have_url(f"{url}/login")
    page.get_by_label("Password").fill(PASSWORD)
    page.get_by_role("button", name="Log in").click()
    expect(page).to_have_url(f"{url}/add")


def test_login_gate(page, clipvault):
    url, _, _ = clipvault
    # Not logged in: every route lands on the app's own login, and the API stays shut.
    for route in ("/", "/add", "/downloads", "/encoding", "/library", "/review"):
        page.goto(url + route)
        expect(page).to_have_url(f"{url}/login")
    assert page.request.get(f"{url}/api/state").status == 401

    page.get_by_label("Password").fill("not the password")
    page.get_by_role("button", name="Log in").click()
    expect(page.get_by_text(re.compile("password", re.I)).nth(1)).to_be_visible()
    expect(page).to_have_url(f"{url}/login")

    log_in(page, url)
    page.reload()                                  # a client-side route served by the server
    expect(page).to_have_url(f"{url}/add")
    expect(page.get_by_role("link", name="Library").first).to_be_visible()
    page.get_by_role("button", name=re.compile("^Account")).click()   # the sidebar's footer menu
    page.get_by_role("menuitem", name="Log out").click()
    expect(page).to_have_url(f"{url}/login")


def test_add_a_download(page, clipvault):
    url, root, _ = clipvault
    log_in(page, url)
    page.get_by_label("Link", exact=True).fill("https://devtube.example/watch/new-person")
    page.get_by_label("Page title").fill("Grace Hopper - Compilers Explained - Lectures | DevTube")
    expect(page.get_by_text("Grace Hopper - Compilers Explained - Lectures").first).to_be_visible()
    page.get_by_role("button", name="Add to queue").click()   # a same-origin JSON POST
    expect(page.get_by_role("button", name="Add to queue")).to_be_visible()

    # The fake yt-dlp finishes in about six seconds; the file then reaches the library.
    end = time.monotonic() + 60
    while time.monotonic() < end:
        if list(root.rglob("Grace Hopper - Compilers Explained - Lectures*.mp4")):
            break
        time.sleep(0.5)
    else:
        raise AssertionError("the download never reached the library")
    assert page.request.get(f"{url}/api/state").ok


def test_a_sent_link_opens_the_add_form(page, clipvault):
    url, _, _ = clipvault
    log_in(page, url)
    link = "https://devtube.example/watch/sent"
    # What older builds of the extension open; the current ones open /add#send?….
    page.goto(f"{url}/downloads#send?url={quote(link, safe='')}&title={quote('Erin - Sent', safe='')}")
    expect(page).to_have_url(f"{url}/add")
    expect(page.get_by_label("Link", exact=True)).to_have_value(link)
    expect(page.get_by_label("Page title")).to_have_value("Erin - Sent")


def test_the_downloads_and_encoding_pages(page, clipvault):
    url, _, _ = clipvault
    log_in(page, url)
    page.get_by_role("link", name="Downloads").first.click()
    expect(page).to_have_url(f"{url}/downloads")
    # The page opens its first tab with items; the tabs carry counts.
    expect(page.get_by_role("tab", selected=True)).to_be_visible()
    # The sidebar lists the page's tabs under it, as links into ?tab=, once its chevron opens them
    # (opening the page leaves them closed).
    expect(page.get_by_role("link", name=re.compile("^Done"))).to_have_count(0)
    page.get_by_role("button", name="Downloads tabs").click()
    page.get_by_role("link", name=re.compile("^Done")).click()
    expect(page).to_have_url(f"{url}/downloads?tab=done")
    expect(page.get_by_role("tab", name=re.compile("^Done"))).to_have_attribute("aria-selected", "true")
    expect(page.get_by_role("button", name="Clear finished")).to_be_visible()
    page.get_by_role("tab", name=re.compile("^In progress")).click()
    expect(page).to_have_url(f"{url}/downloads?tab=active")
    expect(page.get_by_role("button", name="Clear finished")).to_have_count(0)
    page.get_by_role("link", name="Encoding").first.click()
    expect(page).to_have_url(f"{url}/encoding")
    # Now is the first tab; Results is a table of what the pipeline finished.
    expect(page.get_by_role("tab", name="Now")).to_have_attribute("aria-selected", "true")
    page.get_by_role("tab", name=re.compile("^Results")).click()
    expect(page).to_have_url(f"{url}/encoding?tab=results")
    expect(page.get_by_role("tab", name=re.compile("^Results"))).to_have_attribute("aria-selected", "true")


def test_rename_a_video(page, clipvault):
    url, root, _ = clipvault
    log_in(page, url)
    page.goto(f"{url}/library?q=Boathouse")
    page.get_by_role("button", name=re.compile("Boathouse Tour")).first.click()
    dialog = page.get_by_role("dialog")
    expect(dialog.get_by_role("heading", name=re.compile("Boathouse Tour"))).to_be_visible()
    title = dialog.get_by_role("textbox", name="Title")
    title.fill("Boathouse Tour Again")
    rename = dialog.get_by_role("button", name="Rename", exact=True)
    expect(rename).to_be_enabled()
    rename.click()
    renamed = root / "Lakes" / "Bob - Boathouse Tour Again - Lakes [720p 10bit].mp4"
    end = time.monotonic() + 15
    while not renamed.exists() and time.monotonic() < end:
        time.sleep(0.2)
    assert renamed.exists()
    assert not (root / "Lakes" / "Bob - Boathouse Tour - Lakes [720p 10bit].mp4").exists()


def test_decide_a_review_item(page, clipvault):
    url, root, trash = clipvault
    parked = root / "_review" / "Alice - Sunset Paddle - Lakes.mp4"
    assert parked.exists()
    log_in(page, url)
    page.goto(f"{url}/review")
    expect(page.get_by_text("Waiting in review")).to_be_visible()
    page.get_by_role("button", name="Keep only Alice - Sunset Paddle - Lakes [1080p].mp4").click()
    dialog = page.get_by_role("alertdialog")
    expect(dialog.get_by_text("Keeps")).to_be_visible()
    dialog.get_by_role("button", name="Move 1 to Trash").click()
    end = time.monotonic() + 15
    while parked.exists() and time.monotonic() < end:
        time.sleep(0.2)
    assert not parked.exists()
    assert (trash / parked.name).is_file()
    expect(page.get_by_text("Waiting in review")).to_have_count(0)
    assert (root / "Lakes" / "Alice - Sunset Paddle - Lakes [1080p].mp4").exists()


def test_keep_one_of_a_duplicate_set(page, clipvault):
    url, root, trash = clipvault
    keep = root / "City Walks" / "Dave - Tram Ride - City Walks [1080p].mp4"
    others = [root / "City Walks" / "Dave - Tram Ride - City Walks [720p].mp4",
              root / "Clips" / "Dave - Tram Ride - City Walks [480p].mp4"]
    log_in(page, url)
    page.goto(f"{url}/library?view=duplicates&q=Tram")
    card = page.get_by_role("region", name="Tram Ride")
    expect(card.get_by_role("columnheader")).to_have_count(3)
    expect(card.get_by_role("columnheader", name=keep.name)).to_contain_text("Suggested")
    # Compare frames: each copy's own frame, flipped in place.
    card.get_by_role("button", name="Compare frames").click()
    frames = page.get_by_role("dialog", name="Compare frames")
    expect(frames.get_by_role("img", name=re.compile("^Copy 1 at"))).to_be_visible()
    frames.get_by_role("button", name="Show the next copy").click()
    expect(frames.get_by_role("img", name=re.compile("^Copy 2 at"))).to_be_visible()
    expect(frames.get_by_role("img", name=re.compile("^Copy 1 at"))).to_have_count(0)
    page.keyboard.press("Escape")
    expect(frames).to_have_count(0)
    card.get_by_role("button", name=f"Keep only {keep.name}").click()
    dialog = page.get_by_role("alertdialog")
    for file in others:
        expect(dialog.get_by_text(file.name)).to_be_visible()
    dialog.get_by_role("button", name="Move 2 to Trash").click()
    # An open dialog hides the page from role queries, so wait for it to close before looking.
    expect(dialog).to_have_count(0)
    expect(card).to_have_count(0)
    assert keep.is_file() and not any(f.exists() for f in others)
    assert all((trash / f.name).is_file() for f in others)


def test_library_tabs_facets_and_trash_selected(page, clipvault):
    url, root, trash = clipvault
    log_in(page, url)
    page.goto(f"{url}/library")
    expect(page.get_by_role("tab", name="All")).to_have_attribute("aria-selected", "true")
    expect(page.get_by_role("tab", name="In review")).to_have_count(0)
    # A card's collection sets that filter and leaves the video closed.
    page.get_by_role("button", name="Peaks", exact=True).first.click()
    expect(page).to_have_url(re.compile(r"collection=Peaks"))
    expect(page.get_by_role("dialog")).to_have_count(0)

    musician = root / "Clips" / "Unknown - Street Musician - Clips [480p].mp4"
    page.goto(f"{url}/library?q=Street")
    page.get_by_role("checkbox", name=f"Select {musician.name}").click()
    page.get_by_role("button", name="Move selected to Trash…").click()
    dialog = page.get_by_role("alertdialog")
    expect(dialog.get_by_text(musician.name)).to_be_visible()
    dialog.get_by_role("button", name="Move to Trash").click()
    end = time.monotonic() + 15
    while musician.exists() and time.monotonic() < end:
        time.sleep(0.2)
    assert not musician.exists()
    # In the Trash, never deleted.
    assert (trash / musician.name).is_file()
    expect(page.get_by_text("Nothing matches")).to_be_visible()


def test_download_while_the_disk_is_away(browser, tmp_path_factory):
    """A library kept on the Mac: set a download folder, unplug the disk, download, see it
    encoded on the Mac, plug the disk back in, move the download into the library."""
    with running_clipvault(tmp_path_factory.mktemp("e2e-away"), "-t", "2", mac=True) as running:
        url, root, _ = running
        context = browser.new_context(viewport={"width": 1100, "height": 800})
        page = context.new_page()
        try:
            log_in(page, url)
            page.goto(f"{url}/settings?tab=library")
            expect(page.get_by_text("On this Mac", exact=True)).to_be_visible()
            page.get_by_label("While the disk is away, download to").fill("~/Downloads/clipvault")
            page.get_by_role("form", name="Download folder").get_by_role("button", name="Save").click()
            expect(page.get_by_text(re.compile(r"^Downloads go to /"))).to_be_visible()   # the toast
            folder = root.parent / "home" / "Downloads" / "clipvault"

            away = root.with_name("library (unplugged)")
            root.rename(away)
            page.goto(f"{url}/downloads")
            expect(page.get_by_text("The library's disk isn't connected.")).to_be_visible(timeout=15_000)
            expect(page.get_by_text(f"New downloads go to {folder}", exact=False)).to_be_visible()

            page.goto(f"{url}/add")
            page.get_by_label("Link", exact=True).fill("https://devtube.example/watch/while-away")
            page.get_by_label("Page title").fill("Ada Lovelace - Notes Explained - Lectures | DevTube")
            expect(page.get_by_text("Ada Lovelace - Notes Explained - Lectures").first).to_be_visible()
            page.get_by_role("button", name="Add to queue").click()
            end = time.monotonic() + 60
            while not list(folder.glob("Ada Lovelace - Notes Explained - Lectures*.mp4")):
                assert time.monotonic() < end, "the download never reached the Mac folder"
                time.sleep(0.5)
            assert not list(away.rglob("Ada Lovelace*"))       # nothing written to the disk

            # The pipeline encodes it there while the disk is away.
            page.goto(f"{url}/downloads?tab=waiting")
            expect(page.get_by_text("encoded", exact=True)).to_be_visible(timeout=120_000)

            away.rename(root)
            page.goto(f"{url}/downloads?tab=waiting")
            expect(page.get_by_text("The library's disk isn't connected.")).to_be_hidden(timeout=15_000)
            page.get_by_role("button", name=re.compile(r"^Move \d+ into library$")).click()
            expect(page.get_by_text(re.compile(r"^Moved \d+"))).to_be_visible()
            assert list(root.rglob("Ada Lovelace - Notes Explained - Lectures*.mp4"))
            assert not list(folder.glob("Ada Lovelace*.mp4"))
        finally:
            context.close()


def test_edits_made_while_the_disk_is_away(browser, tmp_path_factory):
    """Unplug the disk, rename, trash, decide and merge; be warned before a pending edit is dropped;
    plug it back in, see that nothing has run, and apply."""
    with running_clipvault(tmp_path_factory.mktemp("e2e-pending"), "-t", "2", mac=True) as running:
        url, root, trash = running
        context = browser.new_context(viewport={"width": 1100, "height": 800})
        page = context.new_page()
        shots = os.environ.get("E2E_SCREENSHOTS")

        def shot(name: str) -> None:
            if shots:
                page.screenshot(path=f"{shots}/{name}.png")

        try:
            log_in(page, url)
            boat = "Bob - Boathouse Tour - Lakes [720p 10bit].mp4"
            musician = "Unknown - Street Musician - Clips [480p].mp4"
            parked = "Alice - Sunset Paddle - Lakes.mp4"
            # The library is read off the disk at the first poll.
            page.goto(f"{url}/library?q=Boathouse")
            expect(page.get_by_role("button", name=re.compile("Boathouse Tour")).first).to_be_visible(
                timeout=30_000)
            away = root.with_name("library (unplugged)")
            root.rename(away)
            expect(page.get_by_text("The library's disk isn't connected.").first).to_be_visible(
                timeout=15_000)

            def rename_to(title: str) -> None:
                dialog = page.get_by_role("dialog")
                dialog.get_by_role("textbox", name="Title").fill(title)
                button = dialog.get_by_role("button", name="Rename", exact=True)
                expect(button).to_be_enabled()
                button.click()

            page.get_by_role("button", name=re.compile("Boathouse Tour")).first.click()
            rename_to("First Name")
            expect(page.get_by_role("dialog").get_by_text(
                "Rename to Bob - First Name - Lakes [720p 10bit].mp4")).to_be_visible()
            shot("dialog")
            rename_to("Second Name")
            warning = page.get_by_role("alertdialog")
            expect(warning.get_by_text("This drops a pending edit")).to_be_visible()
            shot("rename-warning")
            warning.get_by_role("button", name="Keep the pending edit").click()
            expect(warning).to_have_count(0)
            rename_to("Second Name")
            warning.get_by_role("button", name="Drop it and rename").click()
            expect(page.get_by_role("dialog").get_by_text(
                "Rename to Bob - Second Name - Lakes [720p 10bit].mp4")).to_be_visible()

            page.goto(f"{url}/library?q=Street")
            page.get_by_role("checkbox", name=f"Select {musician}").click()
            page.get_by_role("button", name="Move selected to Trash…").click()
            page.get_by_role("alertdialog").get_by_role("button", name="Move to Trash").click()
            page.goto(f"{url}/review")
            page.get_by_role("button", name="Keep only Alice - Sunset Paddle - Lakes [1080p].mp4").click()
            page.get_by_role("alertdialog").get_by_role("button", name="Move 1 to Trash").click()
            expect(page.get_by_text("Decision pending")).to_be_visible()

            page.goto(f"{url}/library?view=parts")
            page.get_by_role("button", name="Merge…").first.click()
            merge = page.get_by_role("button", name="Merge 2 videos…")
            expect(merge).to_be_enabled()
            merge.click()
            page.get_by_role("alertdialog").get_by_role("button", name="Add to pending edits").click()

            page.goto(f"{url}/library")
            panel = page.get_by_role("region", name="Pending edits")
            expect(panel.get_by_role("listitem")).to_have_count(4)
            expect(panel.get_by_role("button", name="Apply")).to_be_disabled()
            shot("away")
            page.set_viewport_size({"width": 375, "height": 800})
            shot("away-phone")
            page.set_viewport_size({"width": 1100, "height": 800})
            assert (away / "Lakes" / boat).exists() and (away / "Clips" / musician).exists()

            away.rename(root)
            expect(panel.get_by_role("button", name="Apply")).to_be_enabled(timeout=15_000)
            time.sleep(5)                           # two polls: nothing runs by itself
            assert (root / "Lakes" / boat).exists() and (root / "Clips" / musician).exists()
            panel.get_by_role("button", name="Apply").click()
            expect(page.get_by_text("Applied 4 pending edits")).to_be_visible()
            expect(panel).to_have_count(0)
            assert (root / "Lakes" / "Bob - Second Name - Lakes [720p 10bit].mp4").exists()
            assert (trash / musician).is_file() and (trash / parked).is_file()
            ridge = "Carol - Ridge Walk Part {} - Peaks [720p].mp4"
            end = time.monotonic() + 60             # the join runs on the pipeline
            while not list(root.rglob("Carol - Ridge Walk - Peaks*.mp4")):
                assert time.monotonic() < end, "the merge never ran"
                time.sleep(0.5)
            assert all((trash / ridge.format(n)).is_file() for n in (1, 2))
        finally:
            context.close()
