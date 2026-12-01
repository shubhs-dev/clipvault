"""`clipvault -u/--update [VERSION]`: install a release's wheel from GitHub.

Releases are built by CI (`.github/workflows/release.yml`) with the web app inside the wheel,
so an install needs no Node. The repository is public: the releases API takes no token.
"""

from __future__ import annotations

import json
import subprocess
import urllib.error
import urllib.request
from importlib.metadata import PackageNotFoundError, version

from toolboxcli._common.console import die, info, ok
from toolboxcli._common.tooling import require_tool

REPO = "shubhs-dev/clipvault"
API = f"https://api.github.com/repos/{REPO}/releases"
TIMEOUT = 20


def current_version() -> str:
    try:
        return version("clipvault")
    except PackageNotFoundError:  # run from a checkout that was never installed
        return "unknown"


def tag_for(requested: str) -> str:
    """`0.1.0` and `v0.1.0` both name the tag `v0.1.0`; `latest` stays `latest`."""
    requested = requested.strip()
    if requested.lower() == "latest":
        return "latest"
    return requested if requested.startswith("v") else f"v{requested}"


def find_wheel(release: dict) -> str | None:
    """The browser download URL of the release's wheel."""
    for asset in release.get("assets", []):
        if str(asset.get("name", "")).endswith(".whl"):
            return str(asset["browser_download_url"])
    return None


def fetch_release(tag: str) -> dict:
    url = f"{API}/latest" if tag == "latest" else f"{API}/tags/{tag}"
    request = urllib.request.Request(url, headers={"Accept": "application/vnd.github+json",
                                                   "User-Agent": "clipvault-update"})
    try:
        with urllib.request.urlopen(request, timeout=TIMEOUT) as response:
            return json.load(response)
    except urllib.error.HTTPError as exc:
        if exc.code == 404:
            die("No such release" if tag == "latest" else f"No release {tag}")
        die(f"GitHub answered {exc.code} for {url}")
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as exc:
        die(f"Can't reach GitHub: {exc}")


def update(requested: str = "latest") -> None:
    require_tool("uv", "https://docs.astral.sh/uv/")
    tag = tag_for(requested)
    release = fetch_release(tag)
    wheel = find_wheel(release)
    if wheel is None:
        die(f"Release {release.get('tag_name', tag)} has no wheel attached")
    name = release.get("tag_name", tag)
    info(f"clipvault {current_version()} -> {name}")
    result = subprocess.run(["uv", "tool", "install", "--managed-python", "--force", wheel])
    if result.returncode != 0:
        die(f"uv tool install failed (exit {result.returncode})")
    ok(f"Installed {name}. Restart clipvault in its terminal (Ctrl+C, then run it again) "
       "to use it.")
