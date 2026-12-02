"""media.py: ffprobe payloads → the Review page's MediaInfo, and the probe cache."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import pytest
from conftest import needs

from clipvault import media
from clipvault.schemas import MediaInfo

# Trimmed from real ffprobe output: a HandBrake HEVC MKV (no stream bitrates, as libavformat's
# muxer writes none) and an H.264 MP4 with two audio tracks.
MKV: dict[str, Any] = {
    "streams": [
        {"codec_type": "video", "codec_name": "hevc", "profile": "Main 10",
         "avg_frame_rate": "30000/1001", "r_frame_rate": "30000/1001",
         "tags": {"ENCODER": "Lavc61.3.100 hevc_videotoolbox"}},
        {"codec_type": "audio", "codec_name": "aac", "channels": 2, "channel_layout": "stereo",
         "tags": {"language": "eng"}},
        {"codec_type": "subtitle", "codec_name": "subrip"},
    ],
    "format": {"format_name": "matroska,webm", "bit_rate": "4200000",
               "tags": {"ENCODER": "Lavf61.1.100"}},
}
MP4: dict[str, Any] = {
    "streams": [
        {"codec_type": "video", "codec_name": "h264", "profile": "High",
         "avg_frame_rate": "60/1", "bit_rate": "8000000"},
        {"codec_type": "audio", "codec_name": "aac", "channels": 2, "channel_layout": "stereo",
         "bit_rate": "128000", "tags": {"language": "eng"}},
        {"codec_type": "audio", "codec_name": "ac3", "channels": 6, "channel_layout": "5.1(side)",
         "bit_rate": "384000", "tags": {"language": "und"}},
        {"codec_type": "video", "codec_name": "mjpeg", "disposition": {"attached_pic": 1}},
    ],
    "format": {"format_name": "mov,mp4,m4a,3gp,3g2,mj2", "bit_rate": "8600000"},
}


def test_an_mp4_with_two_audio_tracks():
    info = media.media_info(MP4, ".mp4")
    assert info is not None
    MediaInfo.model_validate(info)
    assert info == {
        "container": "MP4", "video_codec": "H.264", "video_profile": "High", "encoder": "",
        "fps": 60.0, "bitrate": 8_600_000, "video_bitrate": 8_000_000,
        "video_bitrate_estimated": False,
        "audio": [
            {"codec": "AAC", "channels": 2, "layout": "stereo", "bitrate": 128_000, "language": "eng"},
            {"codec": "AC-3", "channels": 6, "layout": "5.1(side)", "bitrate": 384_000, "language": ""},
        ],
    }


def test_an_mkv_without_stream_bitrates_has_no_video_bitrate():
    info = media.media_info(MKV, ".mkv")
    assert info is not None
    assert (info["container"], info["video_codec"], info["video_profile"]) == ("MKV", "HEVC", "Main 10")
    assert info["fps"] == 29.97
    assert info["encoder"] == "Lavf61.1.100"     # the container's tag before the stream's
    assert info["bitrate"] == 4_200_000
    # The audio bitrate is unknown too, so there's nothing to estimate from.
    assert info["video_bitrate"] is None and info["video_bitrate_estimated"] is False
    assert info["audio"] == [{"codec": "AAC", "channels": 2, "layout": "stereo", "bitrate": None,
                              "language": "eng"}]


def test_mkv_statistics_tags_give_the_bitrates():
    payload: dict[str, Any] = {
        "streams": [
            {"codec_type": "video", "codec_name": "hevc", "tags": {"BPS-eng": "3500000"}},
            {"codec_type": "audio", "codec_name": "eac3", "channels": 6, "tags": {"BPS": "640000"}},
        ],
        "format": {"format_name": "matroska,webm", "bit_rate": "4200000"},
    }
    info = media.media_info(payload, ".mkv")
    assert info is not None
    assert info["video_bitrate"] == 3_500_000 and not info["video_bitrate_estimated"]
    assert info["audio"][0]["codec"] == "E-AC-3" and info["audio"][0]["bitrate"] == 640_000


def test_the_video_bitrate_is_estimated_only_when_every_audio_bitrate_is_known():
    payload: dict[str, Any] = {
        "streams": [{"codec_type": "video", "codec_name": "h264"},
                    {"codec_type": "audio", "codec_name": "aac", "bit_rate": "160000"}],
        "format": {"format_name": "matroska,webm", "bit_rate": "2160000"},
    }
    info = media.media_info(payload, ".webm")
    assert info is not None
    assert info["container"] == "WebM"
    assert info["video_bitrate"] == 2_000_000 and info["video_bitrate_estimated"]


@pytest.mark.parametrize("payload", [
    {}, {"streams": [{"codec_type": "audio", "codec_name": "aac"}], "format": {}},
])
def test_no_video_stream_is_no_media_info(payload):
    assert media.media_info(payload) is None


def test_odd_values_are_left_empty_rather_than_failing():
    payload: dict[str, Any] = {
        "streams": [{"codec_type": "video", "codec_name": "weird", "avg_frame_rate": "0/0",
                     "r_frame_rate": "nonsense", "bit_rate": "N/A"}],
        "format": {"format_name": "avi", "bit_rate": "N/A"},
    }
    info = media.media_info(payload, ".avi")
    assert info is not None
    assert (info["container"], info["video_codec"], info["fps"], info["bitrate"],
            info["video_bitrate"], info["audio"]) == ("AVI", "WEIRD", None, None, None, [])


def test_the_cache_probes_a_file_once_until_it_changes(tmp_path: Path, monkeypatch):
    calls: list[Path] = []

    def probe(path: Path) -> dict[str, Any]:
        calls.append(path)
        return MP4

    monkeypatch.setattr(media.ffprobe_common, "probe", probe)
    cache = media.MediaCache()
    f = tmp_path / "a.mp4"
    f.write_bytes(b"x")
    assert cache.get(f) == cache.get(f) == media.media_info(MP4, ".mp4")
    assert len(calls) == 1
    f.write_bytes(b"xy")                          # a new size: probed again
    cache.get(f)
    assert len(calls) == 2


def test_a_failed_probe_is_remembered_and_a_missing_file_is_not_probed(tmp_path: Path, monkeypatch):
    calls: list[Path] = []

    def probe(path: Path) -> None:
        calls.append(path)

    monkeypatch.setattr(media.ffprobe_common, "probe", probe)
    cache = media.MediaCache()
    f = tmp_path / "broken.mkv"
    f.write_bytes(b"x")
    assert cache.get(f) is None and cache.get(f) is None
    assert len(calls) == 1
    gone = tmp_path / "unplugged" / "v.mkv"
    assert cache.get(gone) is None
    assert len(calls) == 1 and not gone.parent.exists()


def test_the_cache_keeps_only_the_newest_answers(tmp_path: Path, monkeypatch):
    monkeypatch.setattr(media.ffprobe_common, "probe", lambda path: MP4)
    cache = media.MediaCache(size=2)
    files = []
    for name in "abc":
        f = tmp_path / f"{name}.mp4"
        f.write_bytes(b"x")
        files.append(f)
        cache.get(f)
    assert [k[0] for k in cache._answers] == [str(files[1]), str(files[2])]


@needs("ffmpeg", "ffprobe")
def test_a_real_file(tmp_path: Path, make_video):
    f = make_video(tmp_path / "clip.mp4", "320x240", seconds=1)
    info = media.MediaCache().get(f)
    assert info is not None
    MediaInfo.model_validate(info)
    assert info["container"] == "MP4" and info["video_codec"] == "H.264"
    assert info["fps"] == 10.0
    assert info["bitrate"] and info["video_bitrate"]
    assert len(info["audio"]) == 1 and info["audio"][0]["channels"]
