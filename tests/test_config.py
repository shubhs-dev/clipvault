"""clipvault's config folder: where it is, and the names the web page answers to."""

from __future__ import annotations

import json
import stat
import sys

import pytest

from clipvault import config


def test_the_folder_comes_from_the_environment_in_tests(private_config):
    assert config.config_dir() == private_config


def test_hosts_come_from_the_flag_then_the_environment_then_the_file(private_config, monkeypatch):
    assert config.allowed_hosts() == []
    config.save({"hosts": ["Mac.Tail1.ts.net."]})
    assert config.allowed_hosts() == ["mac.tail1.ts.net"]
    monkeypatch.setenv(config.HOSTS_ENV, "a.ts.net, b.ts.net")
    assert config.allowed_hosts() == ["a.ts.net", "b.ts.net"]
    assert config.allowed_hosts(["c.ts.net", "localhost"]) == ["c.ts.net"]


@pytest.mark.parametrize("bad", ["https://mac.ts.net", "mac.ts.net:443", "mac.ts.net/x", ""])
def test_a_host_must_be_a_bare_name(bad):
    with pytest.raises(config.ConfigError):
        config.allowed_hosts([bad])


def test_a_broken_file_is_an_error_not_an_empty_list(private_config):
    private_config.mkdir()
    (private_config / config.CONFIG_FILE).write_text("{nope")
    with pytest.raises(config.ConfigError, match="can't read"):
        config.allowed_hosts()
    (private_config / config.CONFIG_FILE).write_text(json.dumps({"hosts": "mac.ts.net"}))
    with pytest.raises(config.ConfigError, match="list"):
        config.allowed_hosts()


@pytest.mark.skipif(sys.platform == "win32", reason="POSIX permissions")
def test_the_file_is_private(private_config):
    path = config.save({"hosts": []})
    assert stat.S_IMODE(path.stat().st_mode) == 0o600
    assert stat.S_IMODE(private_config.stat().st_mode) == 0o700
