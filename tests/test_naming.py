"""Naming a download from a pasted page title (clipvault/naming.py).

tests/fixtures/vidlib_titles.json pins how page titles are split into segments, which role
each segment is guessed to have, and the name that makes. To change a rule, change the code
and update the affected rows — the file is the spec.
"""

from __future__ import annotations

import pytest
from conftest import load_fixture

from clipvault import naming
from clipvault.core import parse_name
from clipvault.naming import Vocabulary, compose, guess_roles, split_segments

FIXTURE = load_fixture("vidlib_titles.json")
VOCAB = Vocabulary.from_spellings(FIXTURE["known"]["people"], FIXTURE["known"]["collections"],
                                  FIXTURE["known"]["skipped"])
CASES = FIXTURE["cases"]


@pytest.mark.parametrize("case", CASES, ids=[c["title"] for c in CASES])
def test_split_segments(case):
    assert [s.text for s in split_segments(case["title"])] == case["segments"]


@pytest.mark.parametrize("case", CASES, ids=[c["title"] for c in CASES])
def test_guess_roles(case):
    assert guess_roles(split_segments(case["title"]), VOCAB) == case["roles"]


@pytest.mark.parametrize("case", CASES, ids=[c["title"] for c in CASES])
def test_compose(case):
    segments = split_segments(case["title"])
    draft = compose(segments, guess_roles(segments, VOCAB), VOCAB)
    assert draft.stem == case["name"]


@pytest.mark.parametrize("case", CASES, ids=[c["title"] for c in CASES])
def test_a_complete_name_reads_back_as_composed(case):
    segments = split_segments(case["title"])
    draft = compose(segments, guess_roles(segments, VOCAB), VOCAB)
    if draft.complete:
        parsed = parse_name(draft.stem)
        assert parsed.people == tuple(p.text for p in draft.people)
        assert parsed.title == draft.title
        assert draft.collection is not None and parsed.collection == draft.collection.text


def test_dashes_inside_words_and_unspaced_dashes_dont_split():
    assert [s.text for s in split_segments("Rent-a-Girlfriend Day-1 -Lakes")] == [
        "Rent-a-Girlfriend Day-1 -Lakes"]


def test_only_what_follows_the_last_pipe_is_the_site():
    segments = split_segments("A | B - C | Site")
    assert [(s.text, s.site) for s in segments] == [
        ("A", False), ("B", False), ("C", False), ("Site", True)]


def test_the_users_order_of_segments_doesnt_matter():
    segments = split_segments("Lemonade Stand - The Episode - DougDoug")
    draft = compose(segments, ["collection", "title", "people"])
    assert draft.stem == "DougDoug - The Episode - Lemonade Stand"


def test_several_title_segments_keep_their_order_and_dash():
    segments = split_segments("A - Part 1 - B - The Return - C")
    draft = compose(segments, ["people", "title", "people", "title", "collection"])
    assert draft.stem == "A, B - Part 1 - The Return - C"
    assert parse_name(draft.stem).title == "Part 1 - The Return"


def test_there_is_only_one_collection():
    roles = naming.set_role(["people", "title", "collection"], 1, "collection")
    assert roles == ["people", "collection", "title"]
    assert naming.set_role(roles, 0, "skip") == ["skip", "collection", "title"]


def test_exact_matches_take_the_library_spelling_and_loose_ones_only_suggest():
    draft = naming.from_fields("dougdoug, Doug Doug2, Atri-oc, Zed", "Ep", "lemonade-stand", VOCAB)
    assert [(p.text, p.match, p.suggestion) for p in draft.people] == [
        ("DougDoug", "exact", ""), ("Doug Doug2", "new", ""),
        ("Atri-oc", "loose", "Atrioc"), ("Zed", "new", "")]
    assert draft.collection == naming.NamedPart("lemonade-stand", "loose", "Lemonade Stand")


def test_accents_match_loosely():
    assert VOCAB.person("jose") == naming.Match("loose", "José")
    assert VOCAB.person("JOSÉ") == naming.Match("exact", "José")


def test_an_ambiguous_loose_key_suggests_nothing():
    vocab = Vocabulary.from_spellings(["Doug Doug", "DougDoug"], [])
    assert vocab.person("doug-doug").kind == "new"
    assert vocab.person("dougdoug") == naming.Match("exact", "DougDoug")


def test_an_accepted_suggestion_is_an_exact_match_while_the_library_has_it():
    accepted: list[tuple[naming.NameKind, str, str]] = [
        ("people", "Atri-oc", "Atrioc"), ("collection", "lemonade-stand", "Lemonade Stand")]
    vocab = Vocabulary.from_spellings(["Atrioc"], ["Lemonade Stand"], accepted=accepted)
    assert vocab.person("atri-oc") == naming.Match("exact", "Atrioc")
    assert vocab.collection("Lemonade-Stand") == naming.Match("exact", "Lemonade Stand")
    # Only the text accepted: another loose spelling still asks.
    assert vocab.person("Atri oc!") == naming.Match("loose", "Atrioc")
    # Accepted for people, not for collections.
    assert vocab.collection("Atri-oc").kind == "new"
    # Gone from the library (renamed): it lapses.
    renamed = Vocabulary.from_spellings(["Atrioc2"], [], accepted=accepted)
    assert renamed.person("Atri-oc").kind == "new"


def test_a_new_downloads_blanks_are_unknown_and_clips_once_anything_is_named():
    assert naming.fill_download("", "Day 1", " ") == ("Unknown", "Day 1", "Clips")
    assert naming.fill_download("Alice", "Day 1", "Lakes") == ("Alice", "Day 1", "Lakes")
    assert naming.fill_download("", "", "") == ("", "", "")
    assert naming.fill_download("Alice", " ", "") == ("Alice", "Unknown", "Clips")
    assert naming.fill_download("", "", "Lakes") == ("Unknown", "Unknown", "Lakes")


def test_remembered_skips_come_out_of_title_segments_but_not_known_people():
    vocab = Vocabulary.from_spellings(["Bob"], [], skipped=["TrailTV", "Official Video", "Bob"])
    assert naming.without_skips("Night Market ft. TrailTV", vocab) == "Night Market"
    assert naming.without_skips("Lakes Tour (Official Video)", vocab) == "Lakes Tour"
    assert naming.without_skips("Day 1 with Bob", vocab) == "Day 1 with Bob"    # Bob is known
    assert naming.without_skips("TrailTV", vocab) == "TrailTV"     # all skip: given a role by hand
    found = naming.find_in_title("Ski with TrailTV", vocab)
    assert [(f.kind, f.name, f.title_without) for f in found] == [("skip", "TrailTV", "Ski")]


def test_a_name_comes_out_of_a_title_tidied():
    assert naming.remove_from_title("Ski with Erin - Alps", "erin") == "Ski - Alps"
    assert naming.remove_from_title("Ski - Alps", "Erin") == "Ski - Alps"


def test_named_fields_win_over_the_split_less_remembered_skips():
    vocab = Vocabulary.from_spellings([], [], skipped=["TravelChannel42", "Official Channel"])
    split = ("Erin", "Tokyo Alleys", "City Walks")
    assert naming.with_named(*split, "Sam & travelchannel42", "", "", vocab) == (
        "Sam", "Tokyo Alleys", "City Walks")
    # All of them skipped, or the collection skipped: the split's stays.
    assert naming.with_named(*split, "TravelChannel42", "Day 1", "official channel", vocab) == (
        "Erin", "Day 1", "City Walks")
    assert naming.with_named(*split, "", "", "Peaks", vocab) == ("Erin", "Tokyo Alleys", "Peaks")


def test_duplicate_people_are_dropped():
    draft = naming.from_fields("Alice, alice and ALICE", "T", "C", VOCAB)
    assert [p.text for p in draft.people] == ["Alice"]


def test_suggestions_contain_the_query_loosely_prefix_first():
    vocab = Vocabulary.from_spellings(["Bob", "Alice", "Mary Jane", "Jane Doe"], ["Lakes"])
    assert vocab.suggest("people", "jane") == ["Jane Doe", "Mary Jane"]
    assert vocab.suggest("people", "") == []
    assert vocab.suggest("collections", "LAK") == ["Lakes"]


@pytest.mark.parametrize("people, title, collection, problem", [
    ("", "Day 1", "Lakes", "no people"),
    ("Alice", "Day 1", "", "no collection"),
    ("Alice", "", "", "no title, collection"),
])
def test_problems_name_what_clipvault_would_miss(people, title, collection, problem):
    assert naming.from_fields(people, title, collection).problems()[0].startswith(problem)


def test_fields_are_made_safe_for_the_convention():
    draft = naming.from_fields("Alice and Bob", "Day 1 - Part 2/3: the end?", "Lakes | Peaks - X")
    assert [p.text for p in draft.people] == ["Alice", "Bob"]
    assert draft.title == "Day 1 - Part 2-3 the end"         # " - " is allowed in a title
    assert draft.collection is not None and draft.collection.text == "Lakes Peaks X"
    assert draft.complete


# ── Names hiding in a title (the forms' pills) ─────────────────────────

FIND_VOCAB = Vocabulary.from_spellings(["Alice", "Bob", "Mary Jane", "DougDoug"],
                                       ["Lakes", "Lemonade Stand"])


@pytest.mark.parametrize("title, have, expected", [
    # The title a known name leaves behind, separators tidied.
    ("Alice & Bob hike to the lakes (Lakes)", [], [
        ("people", "Alice", "Bob hike to the lakes (Lakes)"),
        ("people", "Bob", "Alice hike to the lakes (Lakes)"),
        ("collection", "Lakes", "Alice & Bob hike to the lakes")]),     # the last mention
    ("Day 1 - Alice - Lakes", [], [
        ("people", "Alice", "Day 1 - Lakes"), ("collection", "Lakes", "Day 1 - Alice")]),
    ("Sunset with Bob", [], [("people", "Bob", "Sunset")]),
    ("dougdoug's Lemonade Stand finale", [], [
        ("people", "DougDoug", "Lemonade Stand finale"),
        ("collection", "Lemonade Stand", "dougdoug's finale")]),
    # A name already in People is offered to take out (−), not to add.
    ("Mary Jane and Alice swim", ["alice"], [("people", "Mary Jane", "Alice swim"),
                                             ("repeat", "Alice", "Mary Jane swim")]),
    ("Bobby goes home", [], []),                                  # whole words only
])
def test_known_names_are_found_in_a_title(title, have, expected):
    found = naming.find_in_title(title, FIND_VOCAB, have)
    assert [(f.kind, f.name, f.title_without) for f in found] == expected


def test_a_collection_already_chosen_is_offered_only_to_take_out():
    found = naming.find_in_title("Alice at the Lakes", FIND_VOCAB, [], "lakes")
    assert [(f.kind, f.name) for f in found] == [("people", "Alice"), ("repeat", "Lakes")]


@pytest.mark.parametrize("title, date, without", [
    ("Day 3 / 20.02.2023", "20.02.2023", "Day 3"),
    ("Day 3-20.02.2023", "20.02.2023", "Day 3"),
    ("2023-02-20 - Lakes walk", "2023-02-20", "Lakes walk"),
    ("Lakes walk (20 Feb 2023)", "20 Feb 2023", "Lakes walk"),
    ("Lakes walk, February 20th, 2023", "February 20th, 2023", "Lakes walk"),
    ("Lakes walk 1/2/24", "1/2/24", "Lakes walk"),
])
def test_a_date_in_a_title_is_offered_to_take_out(title, date, without):
    found = [f for f in naming.find_in_title(title, Vocabulary()) if f.kind == "date"]
    assert [(f.name, f.title_without) for f in found] == [(date, without)]


def test_a_title_that_is_only_a_date_or_a_number_offers_nothing():
    assert naming.find_in_title("20.02.2023", Vocabulary()) == []
    assert naming.find_in_title("Part 2.5 of 10", Vocabulary()) == []


@pytest.mark.parametrize("title, collection, expected", [
    ("Day 3 - Lakes", "Lakes", "Day 3"),
    ("Day 3 (Lakes)", "lakes", "Day 3"),
    ("Lakes Tour", "Lakes", "Lakes Tour"),          # inside a phrase: stays
    ("Lakes", "Lakes", "Lakes"),                    # nothing left: stays
    ("Day 3 - Lakes", "", "Day 3 - Lakes"),
])
def test_a_collection_standing_alone_in_the_title_comes_out(title, collection, expected):
    assert naming.without_repeated_collection(title, collection) == expected


def test_the_pages_own_fields_guide_the_split():
    vocab = Vocabulary()
    segs = naming.split_segments("Day 3 - Lakes | DevTube")
    # Without the page's fields the first segment would be guessed people.
    assert naming.guess_roles(segs, vocab) == ["people", "title", "skip"]
    page = naming.PageFields(people="Alice", collection="Lakes")
    assert naming.guess_roles(segs, vocab, page) == ["title", "collection", "skip"]
    # The segment holding the page's collection, and the page's people, take their roles.
    segs = naming.split_segments("Alice x Bob - Day 3 - Lakes Channel")
    page = naming.PageFields(people="Bob, Alice", collection="Lakes")
    assert naming.guess_roles(segs, vocab, page) == ["people", "title", "collection"]
    # A page collection skipped before is no hint: position guesses as without one.
    skipping = Vocabulary.from_spellings([], [], skipped=["TrailTV"])
    segs = naming.split_segments("Dan - Ski - Alps")
    assert naming.guess_roles(segs, skipping, naming.PageFields(collection="trail-tv")) == [
        "people", "title", "collection"]


def test_a_difference_only_in_spaces_takes_the_library_spelling_without_asking():
    vocab = Vocabulary.from_spellings(["DougDoug", "Mary Jane"], ["Lemonade Stand"])
    assert vocab.collection("LemonadeStand") == naming.Match("exact", "Lemonade Stand")
    assert vocab.collection("lemonade   stand") == naming.Match("exact", "Lemonade Stand")
    assert vocab.person("Doug Doug") == naming.Match("exact", "DougDoug")
    assert vocab.person("maryjane") == naming.Match("exact", "Mary Jane")
    assert vocab.collection("Lemonade-Stand").kind == "loose"      # punctuation still asks
    draft = naming.from_fields("doug doug", "Ep", "lemonadestand", vocab)
    assert draft.stem == "DougDoug - Ep - Lemonade Stand"


def test_skip_changes_remembers_choices_and_forgets_reversals():
    segments = split_segments("Official Video - Carol - Hike - Peaks - Promo | YouTube")
    guessed = guess_roles(segments, VOCAB)
    assert guessed == ["skip", "people", "title", "title", "collection", "skip"]
    # The user skips "Hike" and gives the remembered "Official Video" a role. "YouTube" is a
    # site segment, skipped by position rather than by choice, so it isn't remembered.
    chosen: list[naming.Role] = ["title", "people", "skip", "title", "collection", "skip"]
    remember, forget = naming.skip_changes(segments, guessed, chosen)
    assert remember == ["Hike"]
    assert forget == ["Official Video"]


TIDY_VOCAB = Vocabulary.from_spellings(["Alice", "Bob"], ["Lakes", "Peaks"], skipped=["TrailTV"])


@pytest.mark.parametrize("fields, expected", [
    # Known people out of the title into People; a date and a remembered skip out of it.
    (("Alice", "Sunset Paddle with Bob 12.05.2024 TrailTV", "Lakes"),
     ("Alice, Bob", "Sunset Paddle", "Lakes")),
    # A known collection out of the title into a blank Collection; a repeated name out.
    (("Alice", "Alice - Day 1 - Peaks", ""), ("Alice", "Day 1", "Peaks")),
    # A collection already given stays; another known one in the title is left there.
    (("Alice", "Day 1 at Peaks", "Lakes"), ("Alice", "Day 1 at Peaks", "Lakes")),
    # Nothing to take: as it was. Nothing is taken that would leave no title.
    (("Alice", "Sunset", "Lakes"), ("Alice", "Sunset", "Lakes")),
    (("", "Bob", "Lakes"), ("", "Bob", "Lakes")),
])
def test_tidied_takes_every_suggestion(fields, expected):
    assert naming.tidied(*fields, TIDY_VOCAB) == expected


@pytest.mark.parametrize("a, b, how", [
    ("Alice, Bob - Café Hopping! - Lakes", "bob & Alice - Cafe hopping - Lakes [1080p]", "same"),
    ("Alice - Day 2 - Lakes", "Alice, Bob - Day 2 - Lakes", "near"),       # a person missing
    ("Alice - Day 2 - Lakes", "Alice - Day 2 - Peaks", None),              # a number says too little
    ("Unknown - Day 2 - Clips", "Alice - Day 2 - Lakes", None),
    ("Unknown - Sunset Paddle - Clips", "Alice - Sunset Paddle - Lakes", "near"),
    ("Alice - Sunset Paddle [4K HDR] - Lakes", "Alice - Sunset Paddle - Lakes", "near"),
    ("Alice - Sunset Paddle (Part 2) - Lakes", "Alice - Sunset Paddle - Lakes", None),
    ("Alice - Sunset Paddle - Lakes", "Carol - Sunset Paddle - Lakes", None),   # nobody in common
    ("Alice - !!! - Lakes", "Alice - ??? - Lakes", None),
    # One thing written two ways.
    ("Alice - Fire & Ice - Lakes", "Alice - Fire and Ice - Lakes", "same"),
    ("Alice - Ridge Walk Pt. 2 - Lakes", "Alice - Ridge Walk Part 2 - Lakes", "same"),
    ("Alice - Day 1 - Lakes", "Alice - Day 01 - Lakes", "same"),
    ("Alice - Ridge Walk Ep03 - Lakes", "Alice - Ridge Walk Episode 3 - Lakes", "same"),
    ("Alice - Sunset Paddle Official Video - Lakes", "Alice - Sunset Paddle - Lakes", "near"),
    ("Alice - Sunset Paddle (Official Music Video) - Lakes", "Alice - Sunset Paddle - Lakes", "near"),
    # No collection on one side ("Clips" fills the blank): the person and the title are enough.
    ("Alice - Day 2 - Clips", "Alice - Day 2 - Lakes", "near"),
    ("Alice - Dusk - Clips", "Alice - Dusk - Lakes", "near"),
    ("Bob - Day 2 - Clips", "Alice - Day 2 - Lakes", None),
    # One person's name written shorter, or the other way round.
    ("Alice Smith - Sunset Paddle - Lakes", "Alice - Sunset Paddle - Lakes", "near"),
    ("Smith Alice - Day 2 - Lakes", "Alice Smith - Day 2 - Lakes", "near"),
    ("Alice M. Smith, Bob - Day 2 - Clips", "Alice Smith - Day 2 - Lakes", "near"),
    ("Alice Smith - Sunset Paddle - Lakes", "Alice Jones - Sunset Paddle - Lakes", None),
    ("Al - Sunset Paddle - Lakes", "Alice - Sunset Paddle - Lakes", None),
    # Still different videos.
    ("Alice - Ridge Walk Pt 1 - Lakes", "Alice - Ridge Walk Part 2 - Lakes", None),
    ("Alice - Day 1 - Lakes", "Alice - Day 10 - Lakes", None),
    ("Alice - Lap 1.05 - Lakes", "Alice - Lap 1.5 - Lakes", None),
    ("Alice - Full Moon Video - Lakes", "Alice - Moon - Lakes", None),
    ("Alice - Official Video - Lakes", "Alice - Sunset Paddle - Lakes", None),
])
def test_names_that_are_probably_one_video(a, b, how):
    x, y = naming.loose_name(a), naming.loose_name(b)
    assert naming.alike(x, y) == naming.alike(y, x) == how


@pytest.mark.parametrize("kept, others, filled", [
    # Each field that's Unknown, and only those.
    ("Unknown - Day 1 - Lakes", ["Alice, Bob - Sunset - Peaks"], ("Alice, Bob", "Day 1", "Lakes")),
    ("Alice - unknown - Lakes", ["Bob - Sunset - Peaks"], ("Alice", "Sunset", "Lakes")),
    ("Alice - Day 1 - Unknown", ["Bob - Sunset - Peaks"], ("Alice", "Day 1", "Peaks")),
    ("Alice, Unknown - Day 1 - Lakes", ["alice, Bob - Day 1 - Lakes"],
     ("alice, Bob", "Day 1", "Lakes")),
    # The catch-all collection, but never for another catch-all.
    ("Alice - Day 1 - Clips", ["Alice - Day 1 - Lakes"], ("Alice", "Day 1", "Lakes")),
    ("Alice - Day 1 - Clips", ["Alice - Day 1 - Unknown"], None),
    ("Alice - Day 1 - Unknown", ["Alice - Day 1 - Clips"], None),
    # A name with no fields takes the whole of another's, or what there is of it.
    ("MVI_0042 [720p]", ["Alice - Day 1 - Lakes [1080p]"], ("Alice", "Day 1", "Lakes")),
    ("MVI_0042", ["Alice - Unknown - Clips"], ("Alice", "MVI_0042", "Clips")),
    ("MVI_0042", ["Unknown - Unknown - Unknown"], None),
    # The first of the others that has it; an incomplete one has no fields to give.
    ("Unknown - Day 1 - Clips", ["Odd name", "Unknown - Day 1 - Lakes", "Bob - Day 1 - Peaks"],
     ("Bob", "Day 1", "Lakes")),
    ("Alice - Day 1 - Lakes", ["Bob - Sunset - Peaks"], None),
    ("Unknown - Day 1 - Lakes", ["Odd name"], None),
    ("Alice - !!! - Lakes", ["Alice - Day 1 - Lakes"], None),       # a title, if an odd one
])
def test_a_kept_copys_name_is_filled_from_the_ones_discarded(kept, others, filled):
    assert naming.filled_from(parse_name(kept), [parse_name(o) for o in others]) == filled
