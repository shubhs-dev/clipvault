"""`clipvault -u`: finding a release's wheel and handing it to uv. No network, no real uv."""

from __future__ import annotations

import io
import json
import subprocess
import urllib.error

import pytest

from clipvault import update

WHEEL = "https://github.com/shubhs-dev/clipvault/releases/download/v0.2.0/clipvault-0.2.0-py3-none-any.whl"
RELEASE = {"tag_name": "v0.2.0", "assets": [
    {"name": "clipvault-0.2.0.tar.gz", "browser_download_url": "https://x/sdist"},
    {"name": "clipvault-0.2.0-py3-none-any.whl", "browser_download_url": WHEEL}]}


class Reply(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


@pytest.fixture
def github(monkeypatch):
    """Records the URLs asked for; `replies` maps a URL suffix to a release (or an error)."""
    asked: list[str] = []
    replies: dict[str, object] = {"/latest": RELEASE, "/tags/v0.2.0": RELEASE}

    def urlopen(request, timeout=None):
        asked.append(request.full_url)
        for suffix, reply in replies.items():
            if request.full_url.endswith(suffix):
                if isinstance(reply, Exception):
                    raise reply
                return Reply(json.dumps(reply).encode())
        raise urllib.error.HTTPError(request.full_url, 404, "Not Found", {}, None)

    monkeypatch.setattr(update.urllib.request, "urlopen", urlopen)
    github = type("Github", (), {})()
    github.asked, github.replies = asked, replies
    return github


@pytest.fixture
def uv(monkeypatch):
    calls: list[list[str]] = []
    code = {"value": 0}

    def run(cmd, **kwargs):
        calls.append(cmd)
        return subprocess.CompletedProcess(cmd, code["value"])

    monkeypatch.setattr(update.subprocess, "run", run)
    monkeypatch.setattr("shutil.which", lambda name: f"/usr/bin/{name}")
    return type("Uv", (), {"calls": calls, "code": code})()


def everything(capsys) -> str:
    seen = capsys.readouterr()
    return seen.out + seen.err


def test_tag_for():
    assert update.tag_for("0.2.0") == "v0.2.0"
    assert update.tag_for("v0.2.0") == "v0.2.0"
    assert update.tag_for(" Latest ") == "latest"


def test_the_latest_release_is_installed_from_its_wheel(github, uv, capsys):
    update.update()
    assert github.asked == ["https://api.github.com/repos/shubhs-dev/clipvault/releases/latest"]
    assert uv.calls == [["uv", "tool", "install", "--managed-python", "--force", WHEEL]]
    assert "Restart clipvault" in everything(capsys)


def test_a_given_version_is_looked_up_by_its_tag(github, uv):
    update.update("0.2.0")
    assert github.asked[0].endswith("/releases/tags/v0.2.0")
    assert uv.calls[0][-1] == WHEEL


def test_an_unknown_version_is_an_error(github, uv, capsys):
    with pytest.raises(SystemExit):
        update.update("9.9.9")
    assert "No release v9.9.9" in everything(capsys)
    assert uv.calls == []


def test_a_release_without_a_wheel_is_an_error(github, uv, capsys):
    github.replies["/latest"] = {"tag_name": "v0.3.0", "assets": []}
    with pytest.raises(SystemExit):
        update.update()
    assert "no wheel" in everything(capsys)
    assert uv.calls == []


def test_no_network_is_an_error(github, uv, capsys):
    github.replies["/latest"] = urllib.error.URLError("offline")
    with pytest.raises(SystemExit):
        update.update()
    assert "Can't reach GitHub" in everything(capsys)


def test_a_failed_install_is_an_error(github, uv, capsys):
    uv.code["value"] = 2
    with pytest.raises(SystemExit):
        update.update()
    assert "uv tool install failed" in everything(capsys)


def test_without_uv_nothing_is_asked(github, monkeypatch, capsys):
    monkeypatch.setattr("shutil.which", lambda name: None)
    with pytest.raises(SystemExit):
        update.update()
    assert github.asked == []


def test_version_flag(capsys):
    from clipvault.cli import build_parser
    with pytest.raises(SystemExit) as exit_:
        build_parser().parse_args(["-V"])
    assert exit_.value.code == 0
    assert everything(capsys).startswith("clipvault ")


@pytest.mark.parametrize("asset", [
    {"name": "clipvault-0.2.0-py3-none-any.whl",
     "browser_download_url": "https://evil.example/clipvault-0.2.0-py3-none-any.whl"},
    {"name": "clipvault-0.2.0-py3-none-any.whl",
     "browser_download_url": "https://github.com/someone-else/clipvault/releases/download/"
                             "v0.2.0/clipvault-0.2.0-py3-none-any.whl"},
    {"name": "clipvault-0.2.0-py3-none-any.whl",
     "browser_download_url": "https://github.com/shubhs-dev/clipvault/releases/download/"
                             "../../../evil/x.whl"},
    {"name": "clipvault-0.2.0-py3-none-any.whl", "browser_download_url": "file:///tmp/x.whl"},
])
def test_a_wheel_from_anywhere_else_is_never_installed(github, uv, capsys, asset):
    github.replies["/latest"] = {"tag_name": "v0.2.0", "assets": [asset]}
    with pytest.raises(SystemExit):
        update.update()
    assert "no wheel" in everything(capsys)
    assert uv.calls == []


@pytest.mark.parametrize("reply", [[], "v0.2.0", {"tag_name": "v0.2.0", "assets": "x"},
                                   {"tag_name": "v0.2.0", "assets": ["x"]}])
def test_an_odd_answer_is_an_error_not_a_crash(github, uv, capsys, reply):
    github.replies["/latest"] = reply
    with pytest.raises(SystemExit):
        update.update()
    assert uv.calls == []


@pytest.mark.parametrize("requested", ["../../evil", "0.2", "v0.2.0/../x", "beta"])
def test_only_a_version_is_looked_up(github, uv, capsys, requested):
    with pytest.raises(SystemExit):
        update.update(requested)
    assert "Not a version" in everything(capsys)
    assert github.asked == [] and uv.calls == []
