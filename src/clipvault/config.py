"""clipvault's own settings, kept in a config folder on the Mac rather than on the library disk:
the web page must keep working while the disk is unplugged, and the library's files shouldn't
hold anything about who may open the page.

The folder is `CLIPVAULT_CONFIG_DIR` when set, else `~/Library/Application Support/clipvault`
on macOS (`$XDG_CONFIG_HOME/clipvault` elsewhere). It
holds `config.json` (the web page's password hash, the browser extension's token hash, extra
host names, the download limits, when free space warns and which copies to prefer) and
`sessions.json` (`auth.py`), both written only by clipvault and readable only by its owner.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import secrets
import sys
import tempfile
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from clipvault import core, lanes
from clipvault.ytdlp_options import OptionError, parse as parse_options

CONFIG_DIR_ENV = "CLIPVAULT_CONFIG_DIR"
HOSTS_ENV = "CLIPVAULT_HOSTS"
CONFIG_FILE = "config.json"
LIMIT_KEY = "download_limit_mbps"
AUTO_RETRY_KEY = "download_auto_retry"
MIN_PASSWORD = 8

# scrypt's cost: 32 MiB and about a tenth of a second per check on an M-series Mac. Kept in
# each stored hash, so raising it later leaves older hashes readable.
SCRYPT_N, SCRYPT_R, SCRYPT_P = 2**15, 8, 1
_SCRYPT_MAXMEM = 64 * 1024 * 1024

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


# ── the download speed limit ─────────────────────────────────────────


def download_limit(folder: Path | None = None) -> float | None:
    """The cap on the total download speed, in MB/s, as the page last set it; None = none."""
    value: Any = load(folder).get(LIMIT_KEY)
    if value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, (int, float)) or value < 0:
        raise ConfigError(f'"{LIMIT_KEY}" in {CONFIG_FILE} must be a number of MB/s, or null')
    return float(value) or None


def set_download_limit(mbps: float | None, folder: Path | None = None) -> Path:
    """Store the cap (None clears it), keeping the other settings."""
    data = load(folder)
    data[LIMIT_KEY] = mbps
    return save(data, folder)


# ── retrying failed downloads automatically ──────────────────────────


def auto_retry(folder: Path | None = None) -> bool:
    """Whether a failed download goes back in the queue by itself, as the page last set it.
    Anything but `true` in config.json means off: a stray value shouldn't stop clipvault
    starting over a convenience."""
    return load(folder).get(AUTO_RETRY_KEY) is True


def set_auto_retry(on: bool, folder: Path | None = None) -> Path:
    """Store the auto-retry switch, keeping the other settings."""
    data = load(folder)
    data[AUTO_RETRY_KEY] = on
    return save(data, folder)


# ── downloads at once per site ───────────────────────────────────────

SITE_MAX_KEY = "download_site_max"
SITE_MAXES_KEY = "download_site_maxes"


def _site_count(value: Any) -> int | None:
    if isinstance(value, int) and not isinstance(value, bool) and 1 <= value <= lanes.SITE_MAX_CEILING:
        return value
    return None


def site_max(folder: Path | None = None) -> tuple[int, dict[str, int]]:
    """The most downloads at once from one site, and per-site exceptions (lanes.py). A stray
    value is left out: a limit shouldn't stop clipvault starting."""
    data = load(folder)
    default = _site_count(data.get(SITE_MAX_KEY)) or lanes.SITE_MAX
    given: Any = data.get(SITE_MAXES_KEY)
    sites: dict[str, int] = {}
    if isinstance(given, dict):
        for site, value in given.items():  # pyright: ignore[reportUnknownVariableType]
            count = _site_count(value)
            if isinstance(site, str) and site and count is not None:
                sites[site] = count
    return default, sites


def set_site_max(default: int, sites: dict[str, int], folder: Path | None = None) -> Path:
    data = load(folder)
    data[SITE_MAX_KEY] = default
    data[SITE_MAXES_KEY] = dict(sorted(sites.items()))
    return save(data, folder)


# ── the owner's yt-dlp options per site ──────────────────────────────

YTDLP_OPTIONS_KEY = "ytdlp_options"


def ytdlp_options(folder: Path | None = None) -> dict[str, str]:
    """Site → the options as typed (ytdlp_options.py). A stray value, or one that can't be used,
    is left out: it shouldn't stop clipvault starting."""
    given: Any = load(folder).get(YTDLP_OPTIONS_KEY)
    sites: dict[str, str] = {}
    if isinstance(given, dict):
        for site, text in given.items():  # pyright: ignore[reportUnknownVariableType]
            if isinstance(site, str) and site and isinstance(text, str) and text.strip():
                try:
                    parse_options(text)
                except OptionError:
                    continue
                sites[site] = text
    return sites


def set_ytdlp_options(sites: dict[str, str], folder: Path | None = None) -> Path:
    data = load(folder)
    data[YTDLP_OPTIONS_KEY] = dict(sorted(sites.items()))
    return save(data, folder)


# ── warning about free disk space ────────────────────────────────────

DISK_WARN_KEY = "disk_warn"


def disk_warn(folder: Path | None = None) -> core.DiskWarn:
    """When the page warns about free space (`core.DiskWarn`'s defaults for what isn't set).
    A stray value falls back to the default: a warning's limits shouldn't stop clipvault."""
    value: Any = load(folder).get(DISK_WARN_KEY)
    default = core.DiskWarn()
    if not isinstance(value, dict):
        return default
    given: dict[str, Any] = value  # pyright: ignore[reportUnknownVariableType]
    fields: dict[str, float] = {}
    for name in ("low_percent", "low_gb", "critical_percent", "critical_gb"):
        number: Any = given.get(name)
        if isinstance(number, (int, float)) and not isinstance(number, bool) and number >= 0:
            fields[name] = float(number)
        else:
            fields[name] = float(getattr(default, name))
    return core.DiskWarn(**fields)


def set_disk_warn(warn: core.DiskWarn, folder: Path | None = None) -> Path:
    """Store the limits, keeping the other settings."""
    data = load(folder)
    data[DISK_WARN_KEY] = {"low_percent": warn.low_percent, "low_gb": warn.low_gb,
                           "critical_percent": warn.critical_percent,
                           "critical_gb": warn.critical_gb}
    return save(data, folder)


# ── which of several copies to prefer ────────────────────────────────

COPY_PREFERENCE_KEY = "copy_preference"


def copy_preference(folder: Path | None = None) -> str:
    """What the page goes by when it compares copies of a video (`core.PREFERENCES`). It only
    changes what's ticked and suggested, so a stray value falls back to the default."""
    value: Any = load(folder).get(COPY_PREFERENCE_KEY)
    return value if value in core.PREFERENCES else core.PREFER_QUALITY


def set_copy_preference(prefer: str, folder: Path | None = None) -> Path:
    """Store the preference, keeping the other settings."""
    data = load(folder)
    data[COPY_PREFERENCE_KEY] = prefer
    return save(data, folder)


# ── the Mac's screen while downloading ───────────────────────────────

KEEP_SCREEN_ON_KEY = "keep_screen_on"


def keep_screen_on(folder: Path | None = None) -> bool:
    """Whether the Mac's screen stays on while something downloads. Anything but `true` is off."""
    return load(folder).get(KEEP_SCREEN_ON_KEY) is True


def set_keep_screen_on(on: bool, folder: Path | None = None) -> Path:
    """Store the switch, keeping the other settings."""
    data = load(folder)
    data[KEEP_SCREEN_ON_KEY] = on
    return save(data, folder)


# ── a link sent while the Add form is busy ───────────────────────────

SENT_LINK_KEY = "sent_link"
SENT_LINK_CHOICES = ("ask", "replace", "keep")


def sent_link(folder: Path | None = None) -> str:
    """What the Add form does with a link the browser extension sends while it holds another
    (`SENT_LINK_CHOICES`). A convenience, so a stray value falls back to asking."""
    value: Any = load(folder).get(SENT_LINK_KEY)
    return value if value in SENT_LINK_CHOICES else "ask"


def set_sent_link(choice: str, folder: Path | None = None) -> Path:
    """Store the choice, keeping the other settings."""
    data = load(folder)
    data[SENT_LINK_KEY] = choice
    return save(data, folder)


# ── the web page's password ──────────────────────────────────────────


def _b64(data: bytes) -> str:
    return base64.b64encode(data).decode("ascii")


def hash_password(password: str) -> str:
    """`scrypt$N$r$p$salt$hash`, salt and hash in base64."""
    salt = secrets.token_bytes(16)
    digest = hashlib.scrypt(password.encode(), salt=salt, n=SCRYPT_N, r=SCRYPT_R, p=SCRYPT_P,
                            maxmem=_SCRYPT_MAXMEM, dklen=32)
    return f"scrypt${SCRYPT_N}${SCRYPT_R}${SCRYPT_P}${_b64(salt)}${_b64(digest)}"


def verify_password(password: str, stored: str) -> bool:
    try:
        kind, n, r, p, salt, digest = stored.split("$")
        if kind != "scrypt":
            return False
        expected = base64.b64decode(digest)
        got = hashlib.scrypt(password.encode(), salt=base64.b64decode(salt), n=int(n),
                             r=int(r), p=int(p), maxmem=_SCRYPT_MAXMEM, dklen=len(expected))
    except (ValueError, TypeError):
        return False
    return hmac.compare_digest(got, expected)


# The browser extension's token (Clipper's checks, `/api/check`): random, so a plain
# SHA-256 of it is enough to store (no guessing to slow down, unlike a password).
EXTENSION_KEY = "extension_token"


def _token_digest(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def new_extension_token(folder: Path | None = None) -> str:
    """A fresh token, replacing any earlier one; only its hash is kept."""
    token = secrets.token_urlsafe(32)
    data = load(folder)
    data[EXTENSION_KEY] = {"sha256": _token_digest(token),
                           "created": datetime.now(UTC).isoformat(timespec="seconds")}
    save(data, folder)
    return token


def extension_token_created(folder: Path | None = None) -> str | None:
    """When the current token was made, or None when there's none."""
    stored: Any = load(folder).get(EXTENSION_KEY)
    if not isinstance(stored, dict):
        return None
    created: Any = stored.get("created")
    return created if isinstance(created, str) else ""


def revoke_extension_token(folder: Path | None = None) -> None:
    data = load(folder)
    if data.pop(EXTENSION_KEY, None) is not None:
        save(data, folder)


def extension_token_valid(token: str, folder: Path | None = None) -> bool:
    stored: Any = load(folder).get(EXTENSION_KEY)
    if not token or not isinstance(stored, dict):
        return False
    digest: Any = stored.get("sha256")
    return isinstance(digest, str) and hmac.compare_digest(digest, _token_digest(token))


def password_hash(folder: Path | None = None) -> str | None:
    stored: Any = load(folder).get("password")
    return stored if isinstance(stored, str) and stored else None


def set_password(password: str, folder: Path | None = None) -> Path:
    """Store *password*'s hash, keeping the other settings."""
    if len(password) < MIN_PASSWORD:
        raise ConfigError(f"use at least {MIN_PASSWORD} characters")
    data = load(folder)
    data["password"] = hash_password(password)
    return save(data, folder)
