"""The owner's yt-dlp options per site: reading, refusing, finding a site's."""

import pytest

from clipvault import fetcher
from clipvault.ytdlp_options import OptionError, for_site, parse


@pytest.mark.parametrize("text, options", [
    ("", []),
    ('--format "bv*[height<=1080]+ba/b" --retries 20', ["--format=bv*[height<=1080]+ba/b", "--retries=20"]),
    ("--extractor-args 'youtube:lang=en'\n--force-ipv4", ["--extractor-args=youtube:lang=en", "--force-ipv4"]),
    ("-f best -S res:1080 -4", ["--format=best", "--format-sort=res:1080", "--force-ipv4"]),
    ("--add-headers=Referer:https://x/ --netrc", ["--add-headers=Referer:https://x/", "--netrc"]),
])
def test_options_are_read_as_on_a_command_line(text, options):
    assert parse(text) == options


@pytest.mark.parametrize("text, why", [
    ("--exec 'rm -rf x'", "run programs"), ("--exec=ls", "run programs"),
    ("--exe ls", "run programs"),                        # yt-dlp takes the beginning of a name
    ("--netrc-cmd ls", "run programs"), ("--netrc-c ls", "run programs"),
    ("--downloader-args aria2c:x", "clipvault sets"), ("--external-downloader curl", "clipvault sets"),
    ("--config-location /tmp/x", "run programs"), ("--ppa ffmpeg:x", "run programs"),
    ("-o /tmp/x", "long name"), ("--output /tmp/x", "clipvault sets"),
    ("--print title", "being downloaded"),
    ("https://x/other", "belongs to no option"), ("--retries 3 https://x/other", "belongs to no option"),
    ("-- https://x/other", "long name"), ("--format 'best", "quote"),
    ("--force-ipv4 " * 21, "at most"),
])
def test_what_cant_be_used_is_refused_with_why(text, why):
    with pytest.raises(OptionError, match=why):
        parse(text)


def test_a_sites_options_cover_its_subdomains_and_the_nearest_wins():
    options = {"site.example": ["--a"], "cdn.site.example": ["--b"]}
    assert for_site("site.example", options) == ["--a"]
    assert for_site("video.site.example", options) == ["--a"]
    assert for_site("eu.cdn.site.example", options) == ["--b"]
    assert for_site("othersite.example", options) == for_site("", options) == []


def test_clipvaults_own_options_come_after_the_owners(tmp_path):
    plain = fetcher.build_command("https://x/a", tmp_path, "A", limit=5)
    cmd = fetcher.build_command("https://x/a", tmp_path, "A", limit=5, options=["--limit-rate=9"])
    assert cmd == ["yt-dlp", "--limit-rate=9", *plain[1:]]


def test_yt_dlp_itself_says_which_options_it_doesnt_know(tmp_path, monkeypatch):
    script = tmp_path / "yt-dlp"
    script.write_text("""#!/bin/sh
for a; do case "$a" in
  --ignore-config|--proxy=*|--netrc) ;;
  --format) echo "yt-dlp: error: --format option requires 1 argument" >&2; exit 2 ;;
  *) echo "yt-dlp: error: no such option: $a" >&2; exit 2 ;;
esac; done
echo "yt-dlp: error: You must provide at least one URL." >&2; exit 2
""")
    script.chmod(0o755)
    monkeypatch.setenv("PATH", f"{tmp_path}:/bin:/usr/bin")
    assert fetcher.check_options([]) == ""
    assert fetcher.check_options(["--proxy=x", "--netrc"]) == ""
    assert fetcher.check_options(["--formt=x"]) == "no such option: --formt=x"
    assert fetcher.check_options(["--format", "--proxy=x"]) == "--format option requires 1 argument"
    script.unlink()
    monkeypatch.setenv("PATH", str(tmp_path))
    assert fetcher.check_options(["--formt=x"]) == ""      # no yt-dlp to ask
