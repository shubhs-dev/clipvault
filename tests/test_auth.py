"""The web page's login: the password, sessions, the wait after wrong passwords, and which
routes need a session."""

from __future__ import annotations

import json
import re
import stat

import pytest
from fastapi.testclient import TestClient

from clipvault import auth, cli as clipvault, config
from clipvault.auth import COOKIE, SESSION_TTL, Auth, Sessions
from clipvault.db import LibraryDB, Video
from clipvault.downloads import DownloadManager
from clipvault.server import ClipvaultServer

PASSWORD = "correct horse battery"
TS = "mac.tail1.ts.net"


class Clock:
    def __init__(self, now: float = 1_000_000.0) -> None:
        self.now = now

    def __call__(self) -> float:
        return self.now


@pytest.fixture
def clocks():
    return Clock(), Clock(1_800_000_000.0)


@pytest.fixture
def server(tmp_path, private_config, clocks):
    root = tmp_path / "lib"
    root.mkdir()
    (root / "Lakes").mkdir()
    (root / "Lakes" / "Alice - Day 1 - Lakes.mp4").write_bytes(b"x" * 100)
    with LibraryDB.open(root) as db:
        db.upsert(Video(path="Lakes/Alice - Day 1 - Lakes.mp4", size=100))
    db = LibraryDB.open(root, shared=True)
    manager = DownloadManager(root, db)
    monotonic, wall = clocks
    the_auth = Auth(private_config, clock=monotonic, wall_clock=wall)
    the_auth.set_password(PASSWORD)
    srv = ClipvaultServer(manager, port=0, hosts=[TS], auth=the_auth)
    yield srv
    srv.stop()
    manager.shutdown()
    db.close()


def client(srv: ClipvaultServer, host: str | None = None, **headers: str) -> TestClient:
    base = f"https://{host}" if host else f"http://127.0.0.1:{srv.port}"
    return TestClient(srv.app, base_url=base, headers=headers, follow_redirects=False)


def login(c: TestClient, password: str = PASSWORD):
    return c.post("/api/login", json={"password": password})


def cookie_of(response) -> str:
    return response.headers["set-cookie"]


def token_of(response) -> str:
    match = re.match(rf"{COOKIE}=([^;]+)", cookie_of(response))
    assert match
    return match.group(1)


# ── the password ───────────────────────────────────────────────────────


def test_a_password_is_stored_as_an_scrypt_hash(private_config):
    config.set_password(PASSWORD)
    stored = config.password_hash()
    assert stored and stored.startswith("scrypt$") and PASSWORD not in stored
    assert config.verify_password(PASSWORD, stored)
    assert not config.verify_password(PASSWORD + "!", stored)
    assert not config.verify_password(PASSWORD, "scrypt$nonsense")
    assert not config.verify_password(PASSWORD, "md5$x$y$z$a$b")
    with pytest.raises(config.ConfigError, match="at least"):
        config.set_password("short")


def test_setting_the_password_keeps_the_other_settings(private_config):
    config.save({"hosts": [TS]})
    config.set_password(PASSWORD)
    assert config.load()["hosts"] == [TS]


def test_set_password_asks_twice(private_config, monkeypatch):
    answers = iter([PASSWORD, PASSWORD])
    monkeypatch.setattr("getpass.getpass", lambda _prompt="": next(answers))
    clipvault.set_password()
    assert config.verify_password(PASSWORD, config.password_hash() or "")
    answers = iter(["one password", "another one"])
    with pytest.raises(SystemExit):
        clipvault.set_password()
    assert config.verify_password(PASSWORD, config.password_hash() or "")   # unchanged


def test_the_web_page_wont_start_without_a_password(run_cli, tmp_path, private_config):
    lib = tmp_path / "lib"
    lib.mkdir()
    res = run_cli("clipvault", [str(lib), "-b"],
                  env_extra={"CLIPVAULT_CONFIG_DIR": str(private_config)})
    assert res.returncode != 0
    assert "clipvault -k" in res.stdout + res.stderr
    assert not (lib / ".clipvault.db").exists()          # refused before touching the library


# ── logging in ─────────────────────────────────────────────────────────


def test_a_wrong_password_is_refused(server):
    res = login(client(server), "nope")
    assert res.status_code == 401 and res.json() == {"error": "wrong password"}
    assert "set-cookie" not in res.headers


def test_logging_in_sets_a_strict_http_only_cookie(server):
    res = login(client(server))
    assert res.status_code == 200 and res.json() == {"ok": True}
    flags = cookie_of(res).lower()
    assert "httponly" in flags and "samesite=strict" in flags and "path=/" in flags
    assert f"max-age={SESSION_TTL}" in flags
    assert "secure" not in flags              # http://127.0.0.1: some browsers would drop it


@pytest.mark.parametrize("host, headers", [
    (TS, {}),                                               # through tailscale serve
    (None, {"X-Forwarded-Proto": "https"}),
])
def test_the_cookie_is_secure_over_https(server, host, headers):
    res = login(client(server, host, **headers))
    assert res.status_code == 200 and "secure" in cookie_of(res).lower()


def test_wrong_passwords_make_the_next_attempt_wait_longer(server, clocks):
    monotonic, _ = clocks
    c = client(server)
    for _ in range(auth.FREE_TRIES):
        assert login(c, "nope").status_code == 401
    res = login(c)                                        # even the right one has to wait
    assert res.status_code == 429 and res.headers["retry-after"] == "1"
    monotonic.now += 1
    assert login(c, "nope").status_code == 401
    res = login(c, "nope")
    assert res.status_code == 429 and res.headers["retry-after"] == "2"
    monotonic.now += 2
    assert login(c).status_code == 200                    # and a success starts over
    assert login(c, "nope").status_code == 401
    assert login(c, "nope").status_code == 401


def test_the_wait_is_capped(server, clocks):
    monotonic, _ = clocks
    c = client(server)
    for _ in range(auth.FREE_TRIES + 20):
        login(c, "nope")
        monotonic.now += auth.MAX_WAIT
    assert int(login(c, "nope").headers.get("retry-after", "0")) <= auth.MAX_WAIT


def test_login_without_a_password_set_says_how_to_set_one(tmp_path, server):
    server.auth = Auth(tmp_path / "empty")
    res = login(client(server))
    assert res.status_code == 503 and "clipvault -k" in res.json()["error"]


# ── sessions ───────────────────────────────────────────────────────────


def test_a_session_lasts_thirty_days_from_its_last_use(server, clocks):
    _, wall = clocks
    c = client(server)
    c.headers["Cookie"] = f"{COOKIE}={token_of(login(c))}"
    assert c.get("/api/state").status_code == 200
    wall.now += SESSION_TTL - 60
    res = c.get("/api/state")                             # used: renewed, cookie sent again
    assert res.status_code == 200 and f"max-age={SESSION_TTL}" in cookie_of(res).lower()
    wall.now += SESSION_TTL - 60
    assert c.get("/api/state").status_code == 200
    wall.now += SESSION_TTL + 1                           # unused for 30 days
    assert c.get("/api/state").status_code == 401


def test_a_session_isnt_rewritten_on_every_request(server):
    c = client(server)
    c.headers["Cookie"] = f"{COOKIE}={token_of(login(c))}"
    assert "set-cookie" not in c.get("/api/state").headers


def test_only_the_tokens_hash_is_stored(server, private_config):
    token = token_of(login(client(server)))
    text = (private_config / auth.SESSIONS_FILE).read_text()
    assert token not in text and auth.token_hash(token) in text
    assert stat.S_IMODE((private_config / auth.SESSIONS_FILE).stat().st_mode) == 0o600


def test_logging_out_ends_the_session(server):
    c = client(server)
    token = token_of(login(c))
    c.headers["Cookie"] = f"{COOKIE}={token}"
    res = c.post("/api/logout", json={})
    assert res.status_code == 200 and "max-age=0" in cookie_of(res).lower()
    assert c.get("/api/state").status_code == 401
    assert c.get("/api/me").json()["logged_in"] is False


def test_a_new_password_logs_every_device_out(server, private_config):
    c = client(server)
    c.headers["Cookie"] = f"{COOKIE}={token_of(login(c))}"
    Auth(private_config).set_password("a brand new one")   # `clipvault -k` in another shell
    assert c.get("/api/state").status_code == 401


def test_two_clipvaults_share_the_sessions(private_config):
    one = Sessions(private_config / auth.SESSIONS_FILE)
    two = Sessions(private_config / auth.SESSIONS_FILE)
    token = one.create()
    assert two.check(token) == (True, False)
    two.drop(token)
    assert one.check(token) == (False, False)


def test_a_garbled_sessions_file_logs_everyone_out_but_works(private_config):
    private_config.mkdir()
    (private_config / auth.SESSIONS_FILE).write_text("{nope")
    sessions = Sessions(private_config / auth.SESSIONS_FILE)
    assert sessions.check("anything") == (False, False)
    token = sessions.create()
    assert sessions.check(token)[0]
    assert json.loads((private_config / auth.SESSIONS_FILE).read_text())


# ── what needs a session ───────────────────────────────────────────────

PUBLIC = {"/api/login", "/api/logout", "/api/me", "/openapi.json"}
# Routes guarded by the browser extension's token instead of a session.
EXTENSION = {"/api/check", "/api/check/batch"}


def test_every_other_route_needs_a_session(server):
    c = client(server)
    checked = 0
    for route, methods in server.app.openapi()["paths"].items():
        if route in PUBLIC:
            continue
        path = re.sub(r"\{[^}]+\}", "1", route)
        for method in methods:
            method = method.upper()
            res = c.request(method, path, json={} if method == "POST" else None)
            assert res.status_code == 401, f"{method} {route}: {res.status_code}"
            # The extension's check takes its token, never the session (test_web).
            expected = ("the extension's token is missing or revoked" if route in EXTENSION
                        else "log in first")
            assert res.json() == {"error": expected}
            checked += 1
    assert checked > 30


def test_the_app_is_served_without_a_session_and_the_api_is_not(server, built_app):
    """The app's own /login route needs its index.html, so pages and assets are public (they
    hold only code); the app then asks /api/me."""
    c = client(server)
    for path in ("/", "/login", "/downloads", "/library", "/review", "/assets/index-abc.js"):
        assert c.get(path).status_code == 200, path
    assert c.get("/api/state").status_code == 401
    assert c.get("/api/nope").json() == {"error": "no such endpoint"}
    assert c.get("/api/nope").status_code == 404
    assert c.get("/assets/missing.js").status_code == 404
    assert c.post("/downloads", json={}).status_code == 404


def test_the_app_never_serves_files_outside_its_folder(server, built_app):
    c = client(server)
    for path in ("/assets/../../secret.txt", "/..%2fsecret.txt", "/%2e%2e/secret.txt",
                 "/assets/%2e%2e/%2e%2e/secret.txt"):
        res = c.get(path)
        assert b"not for the web" not in res.content, path


def test_a_missing_build_says_so(server, tmp_path, monkeypatch):
    monkeypatch.setattr("clipvault.server.app_dir", lambda: tmp_path / "nothing-built")
    c = client(server)
    for path in ("/", "/login"):
        res = c.get(path)
        assert res.status_code == 503 and b"pnpm run build" in res.content
    assert c.get("/api/me").status_code == 200


def test_the_apps_requests_pass_the_checks_on_the_mac_and_under_a_name(server, built_app):
    """What the browser sends from the page itself: its own Origin, a JSON body."""
    c = client(server)
    own = {"Origin": f"http://127.0.0.1:{server.port}"}
    assert login(c).status_code == 200
    assert c.post("/api/login", json={"password": PASSWORD}, headers=own).status_code == 200
    ts = client(server, TS)
    assert ts.post("/api/login", json={"password": PASSWORD},
                   headers={"Origin": f"https://{TS}"}).status_code == 200


def test_a_foreign_origin_is_refused_even_with_a_session(server):
    c = client(server)
    c.headers["Cookie"] = f"{COOKIE}={token_of(login(c))}"
    res = c.post("/api/downloads/clear", json={}, headers={"Origin": "https://evil.example"})
    assert res.status_code == 403
    res = c.post("/api/login", json={"password": PASSWORD},
                 headers={"Origin": "https://evil.example"})
    assert res.status_code == 403


def test_login_takes_json_only(server):
    res = client(server).post("/api/login", data={"password": PASSWORD})
    assert res.status_code == 415


def test_me_says_whether_logged_in_and_on_the_mac(server):
    local = client(server)
    assert local.get("/api/me").json() == {"logged_in": False, "local": True}
    local.headers["Cookie"] = f"{COOKIE}={token_of(login(local))}"
    assert local.get("/api/me").json() == {"logged_in": True, "local": True}
    remote = client(server, TS)
    remote.headers["Cookie"] = local.headers["Cookie"]
    assert remote.get("/api/me").json() == {"logged_in": True, "local": False}


def test_a_forwarded_request_is_never_local(server, monkeypatch):
    """`tailscale serve` routes by the TLS name and passes on the client's own Host, so a
    device on the tailnet can write `Host: localhost:<port>`. The forwarding headers it always
    adds still give it away: no Open or Reveal from there."""
    opened: list[str] = []
    monkeypatch.setattr(server.library, "open", lambda path, reveal=False: opened.append(path))
    c = client(server)
    c.headers["Cookie"] = f"{COOKIE}={token_of(login(c))}"
    proxied = {"X-Forwarded-Host": f"localhost:{server.port}", "X-Forwarded-For": "100.64.0.9",
               "X-Forwarded-Proto": "https"}
    assert c.get("/api/me", headers=proxied).json()["local"] is False
    for route in ("/api/library/open", "/api/library/reveal"):
        assert c.post(route, json={"path": "Lakes/Alice - Day 1 - Lakes.mp4"},
                      headers=proxied).status_code == 403
        assert c.post(route, json={"path": "Lakes/Alice - Day 1 - Lakes.mp4"}).status_code == 200
    assert opened == ["Lakes/Alice - Day 1 - Lakes.mp4"] * 2
    # A forwarded request's page is https, whatever Host it names.
    res = c.post("/api/downloads/clear", json={}, headers={
        **proxied, "Origin": f"http://localhost:{server.port}"})
    assert res.status_code == 403


def test_tailscale_funnel_is_refused(server):
    """Funnel would put the page on the internet; tailscale serve strips a client's own copy
    of this header, so only a real Funnel request carries it."""
    funnel = {"Tailscale-Funnel-Request": "?1"}
    assert client(server, TS, **funnel).get("/").status_code == 403
    assert login(client(server, TS, **funnel)).status_code == 403
    assert login(client(server, TS)).status_code == 200


def test_a_chunked_body_is_held_to_the_size_limit(server):
    from clipvault.server import MAX_BODY

    def chunks():
        yield b'{"password": "'
        for _ in range(MAX_BODY // 65536 + 2):
            yield b"x" * 65536
        yield b'"}'

    res = client(server).post("/api/login", content=chunks(),
                              headers={"Content-Type": "application/json"})
    assert res.status_code == 413
    assert login(client(server)).status_code == 200        # and it counted as no attempt
