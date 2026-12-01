"""clipvault's own settings, kept in a config folder on the Mac rather than on the library disk:
the web page must keep working while the disk is unplugged, and the library's files shouldn't
hold anything about who may open the page.

The folder is `CLIPVAULT_CONFIG_DIR` when set, else `~/Library/Application Support/clipvault`
on macOS (`%APPDATA%\\clipvault` on Windows, `$XDG_CONFIG_HOME/clipvault` elsewhere). It
holds `config.json`, written only by clipvault and readable only by its owner.
"""

from __future__ import annotations

import json
import os
import sys
import tempfile
from pathlib import Path
from typing import Any

CONFIG_DIR_ENV = "CLIPVAULT_CONFIG_DIR"
HOSTS_ENV = "CLIPVAULT_HOSTS"
CONFIG_FILE = "config.json"

# Always allowed: the Mac itself. Any other name the page answers to (the Mac's Tailscale
# name, `<mac>.<tailnet>.ts.net`) comes from configuration.
LOCAL_HOSTS = frozenset({"localhost", "127.0.0.1"})


class ConfigError(Exception):
    """A setting that can't be used; the message says why."""


def config_dir() -> Path:
    override = os.environ.get(CONFIG_DIR_ENV)
    if override:
        return Path(override).expanduser()
    home = Path.home()
    if sys.platform == "darwin":
        return home / "Library" / "Application Support" / "clipvault"
    if sys.platform == "win32":
        return Path(os.environ.get("APPDATA") or home / "AppData" / "Roaming") / "clipvault"
    return Path(os.environ.get("XDG_CONFIG_HOME") or home / ".config") / "clipvault"


def ensure_dir(folder: Path) -> Path:
    """The config folder, created (owner-only) if it isn't there yet. It's on the Mac's own
    disk, never the library's, so creating its parents is safe."""
    folder.mkdir(parents=True, exist_ok=True, mode=0o700)
    return folder


def write_private(path: Path, text: str) -> None:
    """Replace *path* with *text* in one step, readable only by its owner."""
    ensure_dir(path.parent)
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=f".{path.name}.", suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(text)
        os.chmod(tmp, 0o600)
        os.replace(tmp, path)
    except BaseException:
        Path(tmp).unlink(missing_ok=True)
        raise


def load(folder: Path | None = None) -> dict[str, Any]:
    path = (folder or config_dir()) / CONFIG_FILE
    try:
        data: Any = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return {}
    except (OSError, ValueError) as exc:
        raise ConfigError(f"can't read {path}: {exc}") from exc
    if not isinstance(data, dict):
        raise ConfigError(f"{path} isn't a JSON object")
    return data  # pyright: ignore[reportUnknownVariableType]


def save(data: dict[str, Any], folder: Path | None = None) -> Path:
    path = (folder or config_dir()) / CONFIG_FILE
    write_private(path, json.dumps(data, indent=2) + "\n")
    return path


def normalize_host(name: str) -> str:
    """A host name as the Host header carries it, without port: `Mac.Tail1.ts.net.` →
    `mac.tail1.ts.net`."""
    host = name.strip().lower().rstrip(".")
    if not host or any(c in host for c in "/:@ \t") or host.startswith("."):
        raise ConfigError(f"not a host name: {name!r} (give the bare name, e.g. "
                          "mac.tailnet.ts.net — no scheme, port or path)")
    return host


def allowed_hosts(flag: list[str] | None = None, folder: Path | None = None) -> list[str]:
    """The names the web page answers to besides localhost: the -E flag, else
    CLIPVAULT_HOSTS (comma- or space-separated), else config.json's "hosts"."""
    if flag:
        names = flag
    elif os.environ.get(HOSTS_ENV, "").strip():
        names = os.environ[HOSTS_ENV].replace(",", " ").split()
    else:
        configured: Any = load(folder).get("hosts", [])
        if not isinstance(configured, list) or not all(isinstance(h, str) for h in configured):  # pyright: ignore[reportUnknownVariableType]
            raise ConfigError(f'"hosts" in {CONFIG_FILE} must be a list of host names')
        names = configured  # pyright: ignore[reportUnknownVariableType]
    return sorted({normalize_host(n) for n in names} - LOCAL_HOSTS)  # pyright: ignore[reportUnknownArgumentType]
