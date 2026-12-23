"""The owner's own yt-dlp options for a site, added to clipvault's (fetcher.build_command).

Typed in Settings as on a command line. Each is turned into `--name` or `--name=value`, so no
part of the text can be read as a link or as another option's value.

⚠️ The page can be open on other devices (Tailscale), so an option that makes yt-dlp run a
program or load code or settings from elsewhere is refused: a login must not be worth a shell on
the Mac. So is one that would break what clipvault relies on: the file's name and folder, the
progress lines, aria2c, one run per download.
"""

from __future__ import annotations

import shlex
from collections.abc import Mapping

MAX_OPTIONS = 20

# The short options people know, by their long names; the rest are asked for by the long one.
_SHORT = {"-f": "--format", "-S": "--format-sort", "-N": "--concurrent-fragments",
          "-R": "--retries", "-r": "--limit-rate", "-u": "--username", "-p": "--password",
          "-n": "--netrc", "-4": "--force-ipv4", "-6": "--force-ipv6"}

_RUNS_CODE = ("it can run programs, or load code or settings from elsewhere", (
    "--exec", "--exec-before-download", "--netrc-cmd", "--plugin-dirs", "--js-runtimes",
    "--remote-components", "--ffmpeg-location", "--avconv-location", "--config-locations",
    "--alias", "--preset-alias", "--use-postprocessor", "--postprocessor-args", "--ppa",
    "--load-info-json", "--batch-file", "--enable-file-urls", "--update", "--update-to"))
_CLIPVAULTS = ("clipvault sets that itself, or depends on it", (
    "--output", "--paths", "--id", "--downloader", "--downloader-args", "--external-downloader",
    "--external-downloader-args", "--newline", "--quiet", "--no-quiet", "--progress",
    "--no-progress", "--progress-template", "--progress-delta", "--console-title",
    "--download-archive", "--force-write-archive", "--force-download-archive",
    "--write-pages", "--rm-cache-dir"))
_NO_DOWNLOAD = ("it stops the video being downloaded", (
    "--simulate", "--skip-download", "--no-download", "--print", "--print-to-file",
    "--dump-json", "--dump-single-json", "--dump-pages", "--dump-intermediate-pages", "--dump-user-agent", "--list-formats",
    "--list-subs", "--list-thumbnails", "--list-extractors", "--list-impersonate-targets",
    "--extractor-descriptions", "--ap-list-mso", "--get-url", "--get-title", "--get-id",
    "--get-thumbnail", "--get-description", "--get-duration", "--get-filename", "--get-format",
    "--help", "--version"))
_REFUSED = {name: reason for reason, names in (_RUNS_CODE, _CLIPVAULTS, _NO_DOWNLOAD)
            for name in names}
# Options of their own whose name begins a refused one's.
_WHOLE = {"--netrc"}


class OptionError(ValueError):
    """Options that can't be used, with why."""


def _refusal(name: str) -> str:
    """Why *name* isn't allowed ('' = it is). yt-dlp takes any unambiguous beginning of a name
    for the whole one, so the beginning of a refused name is refused too."""
    if name in _WHOLE:
        return ""
    return next((reason for refused, reason in _REFUSED.items() if refused.startswith(name)), "")


def parse(text: str) -> list[str]:
    """*text* (options separated by spaces or lines, quotes as in a shell) as arguments, each
    `--name` or `--name=value`. Raises OptionError. Whether yt-dlp knows them is its own to say
    (fetcher.check_options)."""
    try:
        words = shlex.split(text)
    except ValueError as exc:
        raise OptionError("a quote isn't closed") from exc
    if any("\0" in w for w in words):
        raise OptionError("that isn't text")
    options: list[str] = []
    for word in words:
        if not word.startswith("-"):
            if not options or "=" in options[-1]:
                raise OptionError(f"“{word}” belongs to no option; put quotes around a value "
                                  "with spaces in it")
            options[-1] += f"={word}"
            continue
        name, equals, value = word.partition("=")
        name = _SHORT.get(name, name)
        if not name.startswith("--") or len(name) < 4:
            raise OptionError(f"write {name} by its long name (--…)")
        if reason := _refusal(name):
            raise OptionError(f"{name} can't be used here: {reason}")
        options.append(f"{name}{equals}{value}")
    if len(options) > MAX_OPTIONS:
        raise OptionError(f"at most {MAX_OPTIONS} options")
    return options


def for_site(site: str, options: Mapping[str, list[str]]) -> list[str]:
    """The options for a link on *site* (lanes.site_key): its own, else those of the nearest
    domain it's under ("cdn.site.example" → "site.example")."""
    while site:
        if site in options:
            return options[site]
        site = site.partition(".")[2]
    return []
