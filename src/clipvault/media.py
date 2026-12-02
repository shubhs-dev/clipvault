"""What a video file holds, read with ffprobe for the Review page: container, codec, frame rate,
bitrates and audio tracks — the facts the database doesn't store.

`media_info` turns one ffprobe payload into the `MediaInfo` dict (`schemas.MediaInfo`) and does
no I/O, so it's tested on canned payloads. `MediaCache` runs ffprobe and remembers each answer,
failures included, by (path, size, mtime): a Review page load reruns nothing that hasn't
changed, and a broken file isn't probed again and again. A file that's gone (an unplugged disk)
or that ffprobe can't read has no media facts; that's never an error for the caller.
"""

from __future__ import annotations

import threading
from collections import OrderedDict
from fractions import Fraction
from pathlib import Path
from typing import Any

from toolboxcli._common import ffprobe as ffprobe_common

# ffprobe's codec names as people write them; anything else is shown upper-cased.
_CODECS = {
    "h264": "H.264", "hevc": "HEVC", "av1": "AV1", "vp9": "VP9", "vp8": "VP8",
    "mpeg4": "MPEG-4", "mpeg2video": "MPEG-2", "mpeg1video": "MPEG-1", "prores": "ProRes",
    "aac": "AAC", "ac3": "AC-3", "eac3": "E-AC-3", "dts": "DTS", "truehd": "TrueHD",
    "opus": "Opus", "vorbis": "Vorbis", "flac": "FLAC", "mp3": "MP3", "mp2": "MP2", "alac": "ALAC",
}
# ffprobe names a container by every format its demuxer reads ("mov,mp4,m4a,3gp,3g2,mj2",
# "matroska,webm"), so the file's extension picks among them (`_container`).
CACHE_SIZE = 256


def _int(value: Any) -> int | None:
    try:
        n = int(float(value))
    except (TypeError, ValueError):
        return None
    return n if n > 0 else None


def _tag(tags: dict[str, Any], *names: str) -> str:
    """A tag by name, ignoring case (MKV writes ENCODER, MP4 encoder)."""
    lower = {str(k).lower(): v for k, v in tags.items()}
    for name in names:
        if lower.get(name):
            return str(lower[name]).strip()
    return ""


def _bitrate(stream: dict[str, Any]) -> int | None:
    """A stream's bitrate; MKV usually leaves `bit_rate` out and only mkvmerge-style
    statistics tags (`BPS`, `BPS-eng`) carry it."""
    return _int(stream.get("bit_rate")) or _int(_tag(stream.get("tags") or {}, "bps", "bps-eng"))


def _codec(name: str) -> str:
    if name.startswith("pcm_"):
        return "PCM"
    return _CODECS.get(name, name.upper())


def _fps(stream: dict[str, Any]) -> float | None:
    for key in ("avg_frame_rate", "r_frame_rate"):
        try:
            rate = Fraction(str(stream.get(key) or ""))
        except (ValueError, ZeroDivisionError):
            continue
        if rate > 0:
            return round(float(rate), 3)
    return None


def _container(fmt: dict[str, Any], suffix: str) -> str:
    names = str(fmt.get("format_name") or "").split(",")
    if "matroska" in names:
        return "WebM" if suffix.lower() == ".webm" else "MKV"
    if "mov" in names:
        return "MOV" if suffix.lower() == ".mov" else "MP4"
    return names[0].upper()


def media_info(payload: dict[str, Any], suffix: str = "") -> dict[str, Any] | None:
    """The `MediaInfo` dict for one ffprobe `-show_streams -show_format` payload, or None when
    it has no video stream. `suffix` is the file's extension, to name the container.

    The video bitrate is the stream's own, or its BPS tag; failing both it's estimated as the
    overall bitrate less every audio track's, only when each of those is known
    (`video_bitrate_estimated`), and otherwise left None."""
    streams: list[dict[str, Any]] = payload.get("streams") or []
    fmt: dict[str, Any] = payload.get("format") or {}
    video = next((s for s in streams if s.get("codec_type") == "video"
                  and not (s.get("disposition") or {}).get("attached_pic")), None)
    if video is None:
        return None
    audio = [{
        "codec": _codec(str(s.get("codec_name") or "")),
        "channels": _int(s.get("channels")),
        "layout": str(s.get("channel_layout") or ""),
        "bitrate": _bitrate(s),
        "language": "" if (lang := _tag(s.get("tags") or {}, "language")) == "und" else lang,
    } for s in streams if s.get("codec_type") == "audio"]
    overall = _int(fmt.get("bit_rate"))
    video_bitrate = _bitrate(video)
    estimated = False
    if video_bitrate is None and overall and all(a["bitrate"] for a in audio):
        rest = overall - sum(a["bitrate"] for a in audio)
        if rest > 0:
            video_bitrate, estimated = rest, True
    return {
        "container": _container(fmt, suffix),
        "video_codec": _codec(str(video.get("codec_name") or "")),
        "video_profile": str(video.get("profile") or ""),
        "encoder": _tag(fmt.get("tags") or {}, "encoder") or _tag(video.get("tags") or {}, "encoder"),
        "fps": _fps(video),
        "bitrate": overall,
        "video_bitrate": video_bitrate,
        "video_bitrate_estimated": estimated,
        "audio": audio,
    }


class MediaCache:
    """ffprobe answers by (path, size, mtime), at most `CACHE_SIZE` of them (oldest dropped).

    One probe runs at a time: a second page load asking for the same file waits and then
    finds it cached, and ffprobe runs never pile up. Callers mustn't hold the library's lock
    while asking, since a probe can take a while."""

    def __init__(self, size: int = CACHE_SIZE) -> None:
        self._size = size
        self._answers: OrderedDict[tuple[str, int, int], dict[str, Any] | None] = OrderedDict()
        self._lock = threading.Lock()

    def get(self, file: Path) -> dict[str, Any] | None:
        """The file's `MediaInfo` dict, or None when it's missing or unreadable. Only reads:
        nothing is created, so an unplugged library disk stays unplugged."""
        try:
            st = file.stat()
        except OSError:
            return None
        key = (str(file), st.st_size, st.st_mtime_ns)
        with self._lock:
            if key in self._answers:
                self._answers.move_to_end(key)
                return self._answers[key]
            payload = ffprobe_common.probe(file)
            info = media_info(payload, file.suffix) if isinstance(payload, dict) else None
            self._answers[key] = info
            while len(self._answers) > self._size:
                self._answers.popitem(last=False)
            return info
