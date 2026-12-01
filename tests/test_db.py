"""clipvault's library identity rules (core) and its SQLite database (db)."""

from __future__ import annotations

from pathlib import Path

import pytest

from clipvault import core
from clipvault.db import (
    DB_NAME,
    SCHEMA_VERSION,
    Download,
    LibraryDB,
    Video,
    is_ignored,
    legacy_db_conflict,
)

# ── Identity rules ─────────────────────────────────────────────────────


@pytest.mark.parametrize("field, people", [
    ("Alice", ["Alice"]),
    ("Alice, Bob", ["Alice", "Bob"]),
    ("Alice,Bob ,  Carol", ["Alice", "Bob", "Carol"]),
    ("Alice and Bob", ["Alice", "Bob"]),
    ("Alice, Bob And Carol", ["Alice", "Bob", "Carol"]),
    ("Alice & Bob", ["Alice", "Bob"]),
    ("Andrew and Sandy", ["Andrew", "Sandy"]),  # "and" only as a whole word
    ("Brandon", ["Brandon"]),
    ("", []),
])
def test_split_people(field, people):
    assert core.split_people(field) == people


@pytest.mark.parametrize("a, b", [
    ("Alice, Bob - Day 1 - Lakes", "Bob, Alice - Day 1 - Lakes"),
    ("Alice, Bob - Day 1 - Lakes", "bob and ALICE - day 1 - lakes"),
    ("Alice, Bob and Carol - Day 1 - Lakes", "Carol & Alice, Bob - Day 1 - Lakes"),
    ("Alice - Day 1 - Lakes [720p]", "Alice - Day 1 - Lakes [1080p 10bit Sub]"),  # tags ignored
    ("Alice -  Day  1 - Lakes", "Alice - Day 1 - Lakes"),
    ("Alice - Day 1 - Lakes - Sub", "Alice - Day 1 - Lakes"),  # addsub -u's marker
    ("Alice, Alice - Day 1 - Lakes", "Alice - Day 1 - Lakes"),
])
def test_same_video(a, b):
    assert core.parse_name(a).key == core.parse_name(b).key


@pytest.mark.parametrize("a, b", [
    ("Alice - Day 1 - Lakes", "Alice - Day 2 - Lakes"),          # different title
    ("Alice - Day 1 - Lakes", "Alice - Day 1 - Peaks"),          # different collection
    ("Alice - Day 1 - Lakes", "Alice, Bob - Day 1 - Lakes"),     # different people
    ("Alice - Day 1 - Lakes", "Alice - Day 1"),                  # no collection
])
def test_different_video(a, b):
    assert core.parse_name(a).key != core.parse_name(b).key


@pytest.mark.parametrize("stem, title", [
    ("Movie - Director's Cut", "Movie - Director's Cut"),   # no person called "Movie"
    ("Alice - Swim [720p]", "Alice - Swim"),
    ("Just a clip [1080p]", "Just a clip"),
    ("IMG_1234", "IMG_1234"),
    (" - Title - Lakes", "- Title - Lakes"),                # empty People field
    ("Alice -  - Lakes", "Alice -  - Lakes"),               # empty Title field
])
def test_names_not_following_the_convention_are_not_split(stem, title):
    name = core.parse_name(stem)
    assert name.people == () and name.collection == "" and not name.complete
    assert core.normalize(name.title) == core.normalize(title)
    assert name.key is None


def test_parse_name_fields():
    name = core.parse_name("Alice and Bob - Day 1 - Part 2 - Lakes [Restored 1080p]")
    assert name.people == ("Alice", "Bob")
    assert name.title == "Day 1 - Part 2"
    assert name.collection == "Lakes"
    assert name.tags == ("Restored", "1080p")
    assert core.parse_name("Just a title") == core.VideoName((), "Just a title", "", ())


# ── Database ───────────────────────────────────────────────────────────


@pytest.fixture
def db(tmp_path):
    with LibraryDB.open(tmp_path) as database:
        yield database


def _library(db: LibraryDB) -> None:
    for path, height, status in [
        ("Lakes/Alice, Bob - Day 1 - Lakes [1080p].mp4", 1080, "sorted"),
        ("Lakes/Bob and Alice - Day 1 - Lakes [720p].mp4", 720, "sorted"),   # duplicate
        ("Lakes/Carol - Swim - Lakes [720p Restored].mp4", 720, "sorted"),
        ("Peaks/alice - Summit - Peaks [2160p 10bit].mkv", 2160, "sorted"),
        ("Gone - Old - Lakes [480p].mp4", 480, "missing"),
    ]:
        db.upsert(Video(path=path, height=height, status=status))


def test_upsert_and_get_round_trip(db):
    db.upsert(Video(path="Lakes/Alice - Day 1 - Lakes [1080p].mp4", height=1080,
                    has_sub=True, duration=12.5, size=100, mtime=5.0, backend="amd"))
    video = db.get("Lakes/Alice - Day 1 - Lakes [1080p].mp4")
    assert video is not None
    assert (video.height, video.has_sub, video.duration, video.backend) == (1080, True, 12.5, "amd")
    assert video.resolution == "1080p" and video.name.collection == "Lakes"
    assert video.updated_at  # stamped on write

    video.status = "review"
    db.upsert(video)
    again = db.get(video.path)
    assert again is not None and again.status == "review"
    assert len(db.all()) == 1


def test_search_filters(db):
    _library(db)
    paths = lambda videos: sorted(v.filename for v in videos)  # noqa: E731
    assert paths(db.search(person="ALICE")) == [
        "Alice, Bob - Day 1 - Lakes [1080p].mp4",
        "Bob and Alice - Day 1 - Lakes [720p].mp4",
        "alice - Summit - Peaks [2160p 10bit].mkv",
    ]
    assert paths(db.search(person="car")) == ["Carol - Swim - Lakes [720p Restored].mp4"]
    assert len(db.search(resolution="720")) == 2
    assert len(db.search(resolution="720P")) == 2
    assert len(db.search(collection="lakes")) == 3          # the missing one is excluded
    assert paths(db.search(tag="restored")) == ["Carol - Swim - Lakes [720p Restored].mp4"]
    assert paths(db.search(person="alice", resolution="720p")) == [
        "Bob and Alice - Day 1 - Lakes [720p].mp4"]
    assert db.search(person="nobody") == []
    assert db.search(person="%") == []                      # LIKE wildcards are literal


def test_duplicates_ignore_people_order_case_and_tags(db):
    _library(db)
    groups = db.duplicate_groups()
    assert [sorted(v.filename for v in g) for g in groups] == [[
        "Alice, Bob - Day 1 - Lakes [1080p].mp4",
        "Bob and Alice - Day 1 - Lakes [720p].mp4",
    ]]
    copies = db.same_video("Alice and Bob - day 1 - LAKES [Sub]")
    assert len(copies) == 2
    one = db.same_video("Alice, Bob - Day 1 - Lakes", exclude_path=copies[0].path)
    assert [v.path for v in one] == [copies[1].path]


def test_same_video_finds_copies_in_any_folder(db):
    db.upsert(Video(path="Lakes/Alice - Day 1 - Lakes [720p].mp4", height=720))
    db.upsert(Video(path="Staging/Alice - Day 1 - Lakes.mp4", height=1080))
    assert len(db.same_video("Alice - Day 1 - Lakes")) == 2


def test_move_keeps_the_row_and_reindexes_the_name(db):
    db.upsert(Video(path="Alice - Day 1.mp4", height=720, size=5, mtime=1.0))
    db.move("Alice - Day 1.mp4", "Lakes/Alice - Day 1 - Lakes [720p].mp4")
    assert db.get("Alice - Day 1.mp4") is None
    moved = db.get("Lakes/Alice - Day 1 - Lakes [720p].mp4")
    assert moved is not None and moved.size == 5 and moved.name.collection == "Lakes"
    assert len(db.search(collection="lakes")) == 1


def test_same_file_matches_size_and_mtime(db):
    db.upsert(Video(path="A - B - C.mp4", size=1234, mtime=1700000000.123456))
    assert len(db.same_file(1234, 1700000000.123456)) == 1
    assert db.same_file(1234, 1700000001.0) == []
    assert db.same_file(1235, 1700000000.123456) == []


def test_people_are_stored_once_and_unlinked_on_remove(db):
    db.upsert(Video(path="Alice - X - C.mp4"))
    db.upsert(Video(path="alice, Bob - Y - C.mp4"))
    people = {r["key"] for r in db.conn.execute("SELECT key FROM people")}
    assert people == {"alice", "bob"}
    db.remove("Alice - X - C.mp4")
    links = db.conn.execute("SELECT count(*) FROM video_people").fetchone()[0]
    assert links == 2


def test_unnamed_files_are_listable_but_never_duplicates(db):
    db.upsert(Video(path="Holiday [720p].mp4", height=720))
    db.upsert(Video(path="Old/Holiday [1080p].mp4", height=1080))
    db.upsert(Video(path="Movie - Director's Cut.mp4"))
    db.upsert(Video(path="Lakes/Alice - Day 1 - Lakes.mp4"))
    assert db.duplicate_groups() == []
    assert db.same_video("Holiday") == []
    assert sorted(v.filename for v in db.search(unnamed=True)) == [
        "Holiday [1080p].mp4", "Holiday [720p].mp4", "Movie - Director's Cut.mp4"]
    people = {r["key"] for r in db.conn.execute("SELECT key FROM people")}
    assert people == {"alice"}                                  # no "movie"


def test_upgrading_a_v1_database_re_derives_names_and_drops_junk_people(tmp_path):
    # A database written by the first version, which split every " - " name into fields.
    with LibraryDB.open(tmp_path) as db:
        db.upsert(Video(path="Lakes/Alice - Day 1 - Lakes.mp4"))
        db.upsert(Video(path="Movie - Director's Cut.mp4"))
        cut = db.conn.execute("SELECT id FROM videos WHERE path LIKE 'Movie%'").fetchone()[0]
        db.conn.execute("UPDATE videos SET people_key='movie', title_key=\"director's cut\" "
                        "WHERE id = ?", (cut,))
        db.conn.execute("INSERT INTO people (name, key) VALUES ('Movie', 'movie')")
        db.conn.execute("INSERT INTO video_people SELECT ?, id FROM people WHERE key='movie'",
                        (cut,))
        db.conn.execute("DROP TABLE downloads")              # added in schema 3
        db.conn.execute("DROP TABLE part_dismissals")        # added in schema 4
        db.conn.execute("DROP TABLE skipped_segments")       # added in schema 6
        db.conn.execute("PRAGMA user_version = 1")
        db.conn.commit()

    with LibraryDB.open(tmp_path) as db:
        assert db.conn.execute("PRAGMA user_version").fetchone()[0] == SCHEMA_VERSION
        row = db.conn.execute("SELECT people_key, title, title_key FROM videos "
                              "WHERE path LIKE 'Movie%'").fetchone()
        assert tuple(row) == ("", "Movie - Director's Cut", "")
        people = {r["key"] for r in db.conn.execute("SELECT key FROM people")}
        assert people == {"alice"}
        assert len(db.search(person="alice")) == 1



def test_upgrading_adds_the_downloads_table(tmp_path):
    with LibraryDB.open(tmp_path) as db:
        db.conn.execute("DROP TABLE downloads")
        db.conn.execute("DROP TABLE part_dismissals")
        db.conn.execute("DROP TABLE skipped_segments")
        db.conn.execute("PRAGMA user_version = 2")
        db.conn.commit()
    with LibraryDB.open(tmp_path) as db:
        saved = db.save_download(Download("https://x/a", "Alice - Day 1 - Lakes"))
        assert saved.id is not None and saved.added_at
        assert db.conn.execute("PRAGMA user_version").fetchone()[0] == SCHEMA_VERSION


def test_upgrading_a_v5_database_adds_the_skipped_segments(tmp_path):
    with LibraryDB.open(tmp_path) as db:
        db.conn.execute("DROP TABLE skipped_segments")
        db.conn.execute("PRAGMA user_version = 5")
        db.conn.commit()
    with LibraryDB.open(tmp_path) as db:
        db.remember_skips([("officialvideo", "Official Video"), ("promo", "Promo")])
        db.remember_skips([("officialvideo", "official video")])   # same key: new spelling
        assert sorted(db.skipped_segments()) == ["Promo", "official video"]
        db.forget_skips(["promo"])
        assert db.skipped_segments() == ["official video"]


def test_downloads_round_trip_and_feed_the_spellings(tmp_path):
    with LibraryDB.open(tmp_path) as db:
        db.upsert(Video(path="Lakes/Alice, Bob - Day 1 - Lakes.mp4"))
        dl = db.save_download(Download("https://x/a", "Carol - Hike - Peaks"))
        db.save_download(Download("https://x/b", "Untitled thing"))
        dl.status, dl.error = "failed", "HTTP 403"
        db.save_download(dl)
        assert [(d.url, d.status, d.error) for d in db.downloads()] == [
            ("https://x/a", "failed", "HTTP 403"), ("https://x/b", "queued", "")]
        people, collections = db.spellings()
        assert people == ["Alice", "Bob", "Carol"] and collections == ["Lakes", "Peaks"]
        db.delete_download(dl.id)
        assert [d.url for d in db.downloads()] == ["https://x/b"]

def test_reopening_keeps_data_and_rejects_a_newer_schema(tmp_path):
    with LibraryDB.open(tmp_path) as db:
        db.upsert(Video(path="A - B - C.mp4"))
    with LibraryDB.open(tmp_path) as db:
        assert len(db.all()) == 1
        db.conn.execute("PRAGMA user_version = 99")
    with pytest.raises(RuntimeError, match="newer clipvault"):
        LibraryDB.open(tmp_path)


# ── The database's old names ──────────────────────────────────────────

OLD_NAMES = [".vidlib.db"]


def _old_db(root, old):
    """A database as an earlier version left it: under its old name, with an unflushed WAL."""
    with LibraryDB.open(root) as db:
        db.upsert(Video(path="A - B - C.mp4"))
    (root / DB_NAME).rename(root / old)
    (root / f"{old}-wal").write_bytes(b"")
    (root / f"{old}-shm").write_bytes(b"")


@pytest.mark.parametrize("old", OLD_NAMES)
def test_an_old_named_database_is_renamed_on_first_open(tmp_path, old):
    _old_db(tmp_path, old)
    with LibraryDB.open(tmp_path, rename_old=True) as db:
        assert [v.path for v in db.all()] == ["A - B - C.mp4"]
    for suffix in ("", "-wal", "-shm"):
        assert not (tmp_path / f"{old}{suffix}").exists()
    assert (tmp_path / DB_NAME).is_file()


@pytest.mark.parametrize("old", OLD_NAMES)
def test_a_dry_run_reads_the_old_database_without_renaming_it(tmp_path, old):
    _old_db(tmp_path, old)
    with LibraryDB.open(tmp_path, in_memory=True) as db:
        assert len(db.all()) == 1
    assert (tmp_path / old).is_file() and not (tmp_path / DB_NAME).exists()


def test_a_dry_run_renames_nothing_else_either(tmp_path):
    _old_db(tmp_path, ".vidlib.db")
    (tmp_path / ".vidlib-cache" / "thumbs").mkdir(parents=True)
    with LibraryDB.open(tmp_path, in_memory=True):
        pass
    assert (tmp_path / ".vidlib-cache").is_dir() and not (tmp_path / ".clipvault-cache").exists()


@pytest.mark.parametrize("old", OLD_NAMES)
def test_with_both_databases_the_old_one_is_left_alone(tmp_path, old):
    _old_db(tmp_path, old)
    with LibraryDB.open(tmp_path, rename_old=True):               # adopts it
        pass
    (tmp_path / old).write_bytes(b"stale")
    assert legacy_db_conflict(tmp_path) == old
    with LibraryDB.open(tmp_path, rename_old=True) as db:
        assert len(db.all()) == 1
    assert (tmp_path / old).read_bytes() == b"stale"


def test_the_cache_folder_is_renamed_on_open_unless_the_new_one_exists(tmp_path):
    (tmp_path / ".vidlib-cache" / "thumbs").mkdir(parents=True)
    (tmp_path / ".vidlib-cache" / "thumbs" / "a.jpg").write_bytes(b"x")
    with LibraryDB.open(tmp_path, rename_old=True):
        pass
    assert (tmp_path / ".clipvault-cache" / "thumbs" / "a.jpg").is_file()
    assert not (tmp_path / ".vidlib-cache").exists()

    (tmp_path / ".vidlib-cache").mkdir()
    with LibraryDB.open(tmp_path, rename_old=True):
        pass
    assert (tmp_path / ".vidlib-cache").is_dir()                  # both: the old is left alone


def test_without_rename_old_the_old_database_is_used_where_it_is(tmp_path):
    """A report, query or -A holds no lock, so an old vidlib may be running on the database:
    it's opened (and written) under its old name, and nothing is renamed."""
    _old_db(tmp_path, ".vidlib.db")
    (tmp_path / ".vidlib-cache").mkdir()
    with LibraryDB.open(tmp_path) as db:
        assert db.path.name == ".vidlib.db"
        db.upsert(Video(path="D - E - F.mp4"))
    assert not (tmp_path / DB_NAME).exists() and not (tmp_path / ".clipvault-cache").exists()
    with LibraryDB.open(tmp_path, rename_old=True) as db:
        assert sorted(v.path for v in db.all()) == ["A - B - C.mp4", "D - E - F.mp4"]


@pytest.mark.parametrize("fail_at", [1, 2])
def test_an_interrupted_rename_never_strands_the_wal(tmp_path, monkeypatch, fail_at):
    """The -wal moves before the main file: wherever the renames stop, the old name is still
    the database until the main file moves, and the next open finishes the job. (Main file
    first could leave `.clipvault.db` without the WAL holding its latest commits.)"""
    with LibraryDB.open(tmp_path) as db:
        db.upsert(Video(path="A - B - C.mp4"))
    (tmp_path / DB_NAME).rename(tmp_path / ".vidlib.db")
    # A WAL holding a commit the main file hasn't had yet, as a crash leaves it.
    keep = LibraryDB(tmp_path / ".vidlib.db")
    keep.conn.execute("PRAGMA wal_autocheckpoint = 0")
    keep.upsert(Video(path="G - H - I.mp4"))
    wal = (tmp_path / ".vidlib.db-wal").read_bytes()
    shm = (tmp_path / ".vidlib.db-shm").read_bytes()
    keep.close()   # checkpoints and removes the WAL: put it back as a crash would leave it
    (tmp_path / ".vidlib.db-wal").write_bytes(wal)
    (tmp_path / ".vidlib.db-shm").write_bytes(shm)

    real_rename = Path.rename
    calls: list[str] = []

    def interrupted(self, target):
        calls.append(self.name)
        if len(calls) == fail_at:
            raise OSError("interrupted")
        return real_rename(self, target)

    monkeypatch.setattr(Path, "rename", interrupted)
    with pytest.raises(OSError):
        LibraryDB.open(tmp_path, rename_old=True)
    monkeypatch.setattr(Path, "rename", real_rename)

    assert (tmp_path / ".vidlib.db").is_file() and not (tmp_path / DB_NAME).exists()
    with LibraryDB.open(tmp_path, rename_old=True) as db:
        assert sorted(v.path for v in db.all()) == ["A - B - C.mp4", "G - H - I.mp4"]
    assert not (tmp_path / ".vidlib.db").exists()


def test_both_ignore_markers_take_a_folder_out_of_the_library(tmp_path):
    for name in (".clipvault-ignore", ".vidlib-ignore"):
        folder = tmp_path / name
        folder.mkdir()
        (folder / name).write_text("")
        assert is_ignored(folder)
    (tmp_path / "plain").mkdir()
    assert not is_ignored(tmp_path / "plain")


# ── fingerprints and duplicate sets ────────────────────────────────────

SAME = ",".join(f"{0x0F0F0F0F0F0F0F0F + i:016x}" for i in range(12))
OTHER = ",".join(f"{~(0x0F0F0F0F0F0F0F0F + i) & (2**64 - 1):016x}" for i in range(12))


def test_upgrading_a_v6_database_adds_fingerprints(tmp_path):
    with LibraryDB.open(tmp_path) as db:
        db.upsert(Video(path="Lakes/A - B - Lakes.mp4"))
        db.conn.execute("ALTER TABLE videos DROP COLUMN fingerprint")
        db.conn.execute("DROP TABLE duplicate_dismissals")
        db.conn.execute("PRAGMA user_version = 6")
        db.conn.commit()
    with LibraryDB.open(tmp_path) as db:
        row = db.get("Lakes/A - B - Lakes.mp4")
        assert row is not None and row.fingerprint == ""
        assert db.conn.execute("PRAGMA user_version").fetchone()[0] == SCHEMA_VERSION
        assert db.duplicate_dismissals() == []


def test_a_fingerprint_is_only_stored_for_the_file_it_was_made_from(tmp_path):
    with LibraryDB.open(tmp_path) as db:
        db.upsert(Video(path="A - B - C.mp4", size=100, mtime=5.0))
        assert not db.set_fingerprint("A - B - C.mp4", 101, 5.0, SAME)    # changed since
        assert db.set_fingerprint("A - B - C.mp4", 100, 5.0, SAME)
        db.move("A - B - C.mp4", "C/A - B - C.mp4")                       # follows the file
        row = db.get("C/A - B - C.mp4")
        assert row is not None and row.fingerprint == SAME


def test_duplicate_sets_by_name_by_picture_and_both(tmp_path):
    with LibraryDB.open(tmp_path) as db:
        def add(path, fp="", duration=600.0):
            db.upsert(Video(path=path, duration=duration, fingerprint=fp))
        # Same name, same picture, plus a third copy under another name with that picture.
        add("Lakes/Alice - Day 1 - Lakes [1080p].mp4", SAME)
        add("Old/Alice - Day 1 - Lakes [720p].mp4", SAME, 601.0)
        add("Misc/Alice at the lake.mp4", SAME)
        # Only the picture matches.
        add("Peaks/Bob - Hike - Peaks.mp4", OTHER)
        add("Downloads/bob hike.mp4", OTHER, 600.5)
        # Same name, different pictures: two videos that need telling apart.
        add("Hills/Carol - Run - Hills.mp4", SAME, 300.0)
        add("Hills2/Carol - Run - Hills.mp4", OTHER, 300.0)
        # Same name, no fingerprints yet.
        add("Dunes/Dan - Ski - Dunes.mp4")
        add("Dunes2/Dan - Ski - Dunes.mp4")
        sets = {why: [v.path for v in g] for why, g in db.duplicate_sets()}
    assert sets == {
        "name+picture": ["Lakes/Alice - Day 1 - Lakes [1080p].mp4",
                         "Misc/Alice at the lake.mp4",
                         "Old/Alice - Day 1 - Lakes [720p].mp4"],
        "picture": ["Downloads/bob hike.mp4", "Peaks/Bob - Hike - Peaks.mp4"],
        "name, different picture": ["Hills/Carol - Run - Hills.mp4",
                                    "Hills2/Carol - Run - Hills.mp4"],
        "name": ["Dunes/Dan - Ski - Dunes.mp4", "Dunes2/Dan - Ski - Dunes.mp4"],
    }


def test_a_dismissed_picture_match_stays_hidden_until_another_video_joins(tmp_path):
    with LibraryDB.open(tmp_path) as db:
        db.upsert(Video(path="a.mp4", duration=600.0, fingerprint=SAME))
        db.upsert(Video(path="b.mp4", duration=600.0, fingerprint=SAME))
        ids = db.video_ids(["a.mp4", "b.mp4"])
        db.dismiss_duplicates(list(ids.values()))
        assert db.duplicate_sets() == []
        db.upsert(Video(path="c.mp4", duration=600.0, fingerprint=SAME))
        assert [[v.path for v in g] for _why, g in db.duplicate_sets()] == [
            ["a.mp4", "b.mp4", "c.mp4"]]


def test_a_moved_row_keeps_its_id(tmp_path):
    with LibraryDB.open(tmp_path) as db:
        db.upsert(Video(path="A - B - C.mp4"))
        db.upsert(Video(path="C/X - Y - C.mp4"))
        before = db.video_id("A - B - C.mp4")
        db.move("A - B - C.mp4", "C/A - B - C.mp4")
        assert db.video_id("C/A - B - C.mp4") == before
        assert db.path_of(before) == "C/A - B - C.mp4"
        assert db.get("C/A - B - C.mp4").name.people == ("A",)
        assert db.video_id("A - B - C.mp4") is None
