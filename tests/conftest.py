"""Shared helpers for the test suite.

Unit tests import `clipvault` directly. Integration tests run the real command as a
subprocess (`python -m clipvault.cli`) against throwaway folders. Anything either sends to the
Trash lands in the test's tmp dir (`own_trash`), never in the real one.
"""

from __future__ import annotations

import importlib.util
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

FIXTURES = Path(__file__).parent / "fixtures"
OWN_TRASH = Path(__file__).parent / "own_trash"


def load_fixture(name: str) -> list[dict]:
    return json.loads((FIXTURES / name).read_text(encoding="utf-8"))


@pytest.fixture(autouse=True)
def private_config(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """clipvault's config folder (password, sessions, hosts) and data folder (databases kept on
    the Mac) inside the test's tmp dir: no test may read or write the real
    ~/Library/Application Support/clipvault."""
    folder = tmp_path / "config"
    monkeypatch.setenv("CLIPVAULT_CONFIG_DIR", str(folder))
    monkeypatch.delenv("CLIPVAULT_HOSTS", raising=False)
    # Libraries keeping their database on the Mac keep it here, not under the real folder.
    monkeypatch.setenv("CLIPVAULT_DATA_DIR", str(tmp_path / "mac-data"))
    return folder


@pytest.fixture(autouse=True)
def own_trash(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """The Trash of this test: a folder in its tmp dir, for the test itself and for every
    process it starts (`own_trash/send2trash.py`, ahead of the real package on PYTHONPATH)."""
    trash = tmp_path / "own-trash"
    monkeypatch.setenv("CLIPVAULT_TEST_TRASH", str(trash))
    monkeypatch.setenv("PYTHONPATH", str(OWN_TRASH))
    spec = importlib.util.spec_from_file_location("own_send2trash", OWN_TRASH / "send2trash.py")
    assert spec and spec.loader
    stand_in = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(stand_in)
    monkeypatch.setattr("send2trash.send2trash", stand_in.send2trash)
    return trash


@pytest.fixture
def rate_ytdlp(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """The shared fake yt-dlp (`fake_ytdlp.py`: downloads at a speed, under the rate limit
    it's given) first on PATH. Returns the log of its starts, one JSON line each."""
    bin_dir = tmp_path / "rate-bin"
    bin_dir.mkdir()
    script = bin_dir / "yt-dlp"
    fake = Path(__file__).parent / "fake_ytdlp.py"
    script.write_text(f'#!/bin/sh\nexec "{sys.executable}" "{fake}" "$@"\n')
    script.chmod(0o755)
    log = tmp_path / "yt-dlp-starts.jsonl"
    monkeypatch.setenv("PATH", f"{bin_dir}{os.pathsep}{os.environ['PATH']}")
    monkeypatch.setenv("FAKE_YTDLP_LOG", str(log))
    return log


def fake_starts(log: Path) -> list[dict]:
    """What the rate_ytdlp fake was started with, in order."""
    if not log.exists():
        return []
    return [json.loads(line) for line in log.read_text(encoding="utf-8").splitlines()]


@pytest.fixture
def built_app(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """A stand-in for the built web app (`pnpm run build` makes the real one), so the server
    tests need no Node."""
    folder = tmp_path / "app"
    (folder / "assets").mkdir(parents=True)
    (folder / "index.html").write_text("<!doctype html><title>clipvault</title>"
                                       '<div id="root"></div>')
    (folder / "assets" / "index-abc.js").write_text("console.log('app')")
    (folder.parent / "secret.txt").write_text("not for the web")
    monkeypatch.setattr("clipvault.server.app_dir", lambda: folder)
    return folder


@pytest.fixture
def web_password(private_config: Path) -> str:
    """A password for the web page, so a `clipvault` run in a test may start it."""
    from clipvault import config
    password = "test password"
    config.set_password(password, private_config)
    return password


def session_cookie(server) -> dict[str, str]:
    """A logged-in session on a ClipvaultServer, as the Cookie header a browser sends."""
    from clipvault.auth import COOKIE
    return {"Cookie": f"{COOKIE}={server.auth.sessions.create()}"}


def needs(*tools: str):
    """Skip a test when an external binary it shells out to isn't installed."""
    missing = [t for t in tools if shutil.which(t) is None]
    return pytest.mark.skipif(bool(missing), reason=f"not installed: {', '.join(missing)}")


@pytest.fixture
def sandbox_env(tmp_path: Path) -> dict[str, str]:
    """Environment for a command run: HOME/XDG dirs inside tmp_path, and no colour codes so
    output can be matched as plain text."""
    home = tmp_path / "home"
    home.mkdir()
    env = dict(os.environ)
    env.update(
        HOME=str(home),
        USERPROFILE=str(home),
        XDG_DATA_HOME=str(home / ".local" / "share"),
        NO_COLOR="1",
        TERM="dumb",
        COLUMNS="200",
        PYTHONUTF8="1",
    )
    return env


@pytest.fixture
def run_cli(sandbox_env):
    """Run a command's module in a subprocess: run_cli("clipvault", [...]). Toolbox's
    commands (concatvid, ...) run from the toolbox package clipvault depends on."""

    def run(script: str, args: list[str], cwd: Path | None = None,
            env_extra: dict[str, str] | None = None,
            stdin: str | None = None) -> subprocess.CompletedProcess:
        module = script.replace("-", "")
        package = "clipvault" if module == "clipvault" else f"toolboxcli.{module}"
        env = dict(sandbox_env, **(env_extra or {}))
        return subprocess.run(
            [sys.executable, "-m", f"{package}.cli", *args],
            cwd=cwd, env=env, input=stdin if stdin is not None else "",
            capture_output=True, text=True, encoding="utf-8", timeout=300,
        )

    return run


@pytest.fixture
def make_video():
    """Generate a tiny real video with ffmpeg: make_video(path, "1280x720", bit10=False)."""

    def make(path: Path, size: str = "1280x720", seconds: int = 2, bit10: bool = False,
             subtitle: bool = False) -> Path:
        path.parent.mkdir(parents=True, exist_ok=True)
        cmd = ["ffmpeg", "-v", "error", "-y",
               "-f", "lavfi", "-i", f"testsrc=size={size}:rate=10",
               "-f", "lavfi", "-i", "anoisesrc"]
        if subtitle:
            srt = path.with_suffix(".tmp.srt")
            srt.write_text("1\n00:00:00,000 --> 00:00:01,000\nhi\n", encoding="utf-8")
            cmd += ["-i", str(srt), "-c:s", "mov_text"]
        cmd += ["-t", str(seconds), "-shortest"]
        if bit10:
            cmd += ["-c:v", "libx265", "-pix_fmt", "yuv420p10le", "-x265-params", "log-level=none"]
        cmd.append(str(path))
        subprocess.run(cmd, check=True, capture_output=True)
        if subtitle:
            srt.unlink()
        return path

    return make


# Four test patterns that fingerprint unlike each other on every frame.
SOURCES = {
    "testsrc2": "testsrc2=s={size}:d={d}",
    "mandelbrot": "mandelbrot=s={size},trim=duration={d}",
    "life": "life=s={size}:ratio=0.3:seed=4,trim=duration={d}",
    "cellauto": "cellauto=s={size}:rule=110:seed=5,trim=duration={d}",
}


@pytest.fixture
def clip():
    """clip(path, source, size="320x180", seconds=12): a short video of a test pattern."""

    def make(path: Path, source: str, size: str = "320x180", seconds: int = 12) -> Path:
        path.parent.mkdir(parents=True, exist_ok=True)
        subprocess.run(
            ["ffmpeg", "-v", "error", "-y", "-f", "lavfi",
             "-i", SOURCES[source].format(size=size, d=seconds),
             "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
             "-t", str(seconds), str(path)], check=True)
        return path
    return make
