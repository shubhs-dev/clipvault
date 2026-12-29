"""Turning a pasted page title into a People - Title - Collection name (no I/O).

The title is split into *segments* on " - " (also a spaced en/em dash) and "|". Each segment
gets a role — people, title, collection or skip — first guessed from the names the library
already knows and from position, then corrected by the user:

    DougDoug - Atrioc - The Conspiracy Episode - Part 1 - Lemonade Stand | YouTube
    people     people   title                    title    collection       skip
    → DougDoug, Atrioc - The Conspiracy Episode - Part 1 - Lemonade Stand

People segments are split into names on "," "&" "and" "x" "+"; title segments are joined
with " - " in their original order (core.parse_name reads every middle field back as one
title); there is one collection. The order of segments in the pasted title doesn't matter:
roles decide where each piece goes.

Names are matched against a Vocabulary two ways. An *exact* match (case and spaces, even
spaces missing or added: "LemonadeStand" is "Lemonade Stand") rewrites the name to the
library's spelling. A *loose* match (also ignoring
punctuation, inner spaces and accents: "Doug-Doug" ~ "DougDoug") only counts for guessing
roles and offers the library's spelling as a suggestion — it's never applied silently,
until the user accepts it: an accepted suggestion is remembered for the text as typed (exactly,
as `normalize` keys it) and that text is an exact match from then on, for as long as the
library still has the spelling.

The Vocabulary also holds the segments the user has skipped before (by loose key), so a
recurring "Official Video" or channel name is guessed skip next time (`skip_changes`).
"""

# toolbox has no py.typed marker, so strict mode rejects importing it; its code is annotated
# and pyright reads the types from source.

from __future__ import annotations

import re
import unicodedata
from collections.abc import Callable
from dataclasses import dataclass, field
from functools import lru_cache
from typing import Literal

from toolboxcli._common.pathsafe import sanitize_for_path

from clipvault.core import FIELD_SEP, VideoName, normalize, parse_name, parse_stem

Role = Literal["people", "title", "collection", "skip"]
ROLES: tuple[Role, ...] = ("people", "title", "collection", "skip")
MatchKind = Literal["exact", "loose", "new"]
NameKind = Literal["people", "collection"]

# " - " and its typographic cousins split anywhere they stand alone; "|" splits anywhere.
# A dash inside a word (Rent-a-Girlfriend, Day-1) is never a separator.
_DASH_SPLIT = re.compile(r"\s+[-–—]+\s+")
_PEOPLE_SPLIT = re.compile(r"\s*(?:,|&|\+|\band\b|\bx\b|×)\s*", re.IGNORECASE)


# ── Segments ─────────────────────────────────────────────────────────


@dataclass(frozen=True)
class Segment:
    text: str
    site: bool = False   # after the title's last "|": a site or channel name


def split_segments(title: str) -> list[Segment]:
    """The pasted title's segments, in order. Everything after the last "|" is marked site."""
    parts = title.split("|")
    segments: list[Segment] = []
    for i, part in enumerate(parts):
        site = len(parts) > 1 and i == len(parts) - 1
        for piece in _DASH_SPLIT.split(f" {part} "):
            text = re.sub(r"\s+", " ", piece).strip()
            if text:
                segments.append(Segment(text, site))
    return segments


def split_names(text: str) -> list[str]:
    """The people in a segment: "Alice, Bob and Carol x Dee" → [Alice, Bob, Carol, Dee]."""
    return [n.strip() for n in _PEOPLE_SPLIT.split(text) if n.strip()]


# ── Matching against the library ─────────────────────────────────────


def loose_key(text: str) -> str:
    """normalize() and then some: accents, punctuation and every space dropped."""
    decomposed = unicodedata.normalize("NFKD", text)
    plain = "".join(c for c in decomposed if not unicodedata.combining(c))
    return re.sub(r"[\W_]+", "", plain.casefold())


@dataclass(frozen=True)
class Match:
    kind: MatchKind
    spelling: str = ""   # the library's spelling, for exact and loose matches


def _spaceless(text: str) -> str:
    return re.sub(r"\s+", "", normalize(text))


class _Names:
    """One kind of name (people or collections): exact and loose lookups to a spelling, and
    the suggestions the user accepted (text as typed, `normalize`d → the library's spelling)."""

    def __init__(self, names: dict[str, str], accepted: dict[str, str] | None = None) -> None:
        self.exact = names
        self.accepted = accepted or {}
        # Names that differ only in where (or whether) there are spaces are the same name:
        # "LemonadeStand" is the library's "Lemonade Stand" — applied, not asked about.
        self.spaced: dict[str, str | None] = {}
        for spelling in names.values():
            key = _spaceless(spelling)
            existing = self.spaced.get(key, spelling)
            self.spaced[key] = spelling if existing == spelling else None
        self.loose: dict[str, str | None] = {}
        for spelling in names.values():
            key = loose_key(spelling)
            if not key:
                continue
            # Two library spellings sharing a loose key make it ambiguous: suggest neither.
            existing = self.loose.get(key, spelling)
            self.loose[key] = spelling if existing == spelling else None

    def match(self, name: str) -> Match:
        spelling = self.exact.get(normalize(name)) or self.spaced.get(_spaceless(name))
        if spelling is None and normalize(name) in self.accepted:
            # Only while the library still has it: a renamed person makes it lapse.
            spelling = self.exact.get(normalize(self.accepted[normalize(name)]))
        if spelling is not None:
            return Match("exact", spelling)
        loose = self.loose.get(loose_key(name))
        if loose is not None:
            return Match("loose", loose)
        return Match("new")

    def suggest(self, query: str, limit: int) -> list[str]:
        """Spellings containing *query* loosely, those starting with it first."""
        q = loose_key(query)
        if not q:
            return []
        hits = [s for s in self.exact.values() if q in loose_key(s)]
        hits.sort(key=lambda s: (not loose_key(s).startswith(q), s.casefold()))
        return hits[:limit]


@dataclass
class Vocabulary:
    """People and collections the library already uses: normalised key → spelling. And
    the segments the user has skipped before, by `loose_key`, and the suggestions they
    accepted (text as typed, normalised → spelling) for each kind."""

    people: dict[str, str] = field(default_factory=dict[str, str])
    collections: dict[str, str] = field(default_factory=dict[str, str])
    skips: frozenset[str] = frozenset()
    accepted_people: dict[str, str] = field(default_factory=dict[str, str])
    accepted_collections: dict[str, str] = field(default_factory=dict[str, str])

    def __post_init__(self) -> None:
        self._people = _Names(self.people, self.accepted_people)
        self._collections = _Names(self.collections, self.accepted_collections)

    @classmethod
    def from_spellings(cls, people: list[str], collections: list[str],
                       skipped: list[str] | None = None,
                       accepted: list[tuple[NameKind, str, str]] | None = None) -> Vocabulary:
        """From names as written; the first spelling of each key wins. *accepted* holds
        (kind, text as typed, spelling) for the suggestions the user accepted."""
        p: dict[str, str] = {}
        c: dict[str, str] = {}
        for name in people:
            if name.strip():
                p.setdefault(normalize(name), name.strip())
        for name in collections:
            if name.strip():
                c.setdefault(normalize(name), name.strip())
        skips = frozenset(k for k in map(loose_key, skipped or []) if k)
        taken: dict[NameKind, dict[str, str]] = {"people": {}, "collection": {}}
        for kind, text, spelling in accepted or []:
            taken[kind][normalize(text)] = spelling
        return cls(p, c, skips, taken["people"], taken["collection"])

    def person(self, name: str) -> Match:
        return self._people.match(name)

    def collection(self, name: str) -> Match:
        return self._collections.match(name)

    def skipped(self, text: str) -> bool:
        """The user has skipped this segment before."""
        key = loose_key(text)
        return bool(key) and key in self.skips

    def ignored(self, name: str) -> bool:
        """A name to leave out of people: skipped before, and not a person the library knows."""
        return self.skipped(name) and self.person(name).kind != "exact"

    def suggest(self, kind: Literal["people", "collections"], query: str,
                limit: int = 8) -> list[str]:
        names = self._people if kind == "people" else self._collections
        return names.suggest(query, limit)


# ── Guessing roles ───────────────────────────────────────────────────


def _all_known_people(text: str, vocab: Vocabulary) -> bool:
    names = split_names(text)
    return bool(names) and all(vocab.person(n).kind != "new" for n in names)


@dataclass(frozen=True)
class PageFields:
    """People, title and collection read off the page on their own (Clipper's
    selectors), as hints for the split: blank when the page had none."""

    people: str = ""
    title: str = ""
    collection: str = ""


def _contains(text: str, name: str) -> bool:
    """Whether *name* is a run of whole words in *text* (loosely)."""
    key = loose_key(name)
    return bool(key) and bool(_spans(text, lambda t: Match("exact", t) if loose_key(t) == key
                                     else Match("new")))


def guess_roles(segments: list[Segment], vocab: Vocabulary | None = None,
                page: PageFields | None = None) -> list[Role]:
    """A first guess at each segment's role, for the user to correct.

    - Site segments (after the last "|") are skipped.
    - With fields read off the page (`page`), segments that hold them take their roles
      first: the page's people, its title, the (last) segment holding its collection. A
      segment skipped before stays skipped. The page's fields then stand for those roles, so
      position no longer guesses people or a collection the page gave.
    - A segment whose names are all known people (exactly or loosely) is people.
    - A segment that is a known collection is the collection — the last one, if several.
    - A segment the user has skipped before is skipped. Known people and collections come
      first: a creator's name skipped where it was a channel name is still their name.
    - What's left goes by position, among the segments not skipped: the first is people if no segment was recognised as
      people, the last is the collection if none was recognised and at least three
      segments remain to share out, everything else is title. A lone segment is title.
    """
    vocab = vocab or Vocabulary()
    page = page or PageFields()
    # What with_named won't take from the page is no hint either.
    page = PageFields(", ".join(n for n in split_names(page.people) if not vocab.ignored(n)),
                      page.title, "" if vocab.skipped(page.collection) else page.collection)
    roles: list[Role | None] = [("skip" if s.site else None) for s in segments]
    hinted = [i for i, seg in enumerate(segments) if roles[i] is None and not vocab.skipped(seg.text)]
    page_people = {loose_key(n) for n in split_names(page.people)}
    for i in hinted:
        names = split_names(segments[i].text)
        if page.title.strip() and loose_key(segments[i].text) == loose_key(page.title):
            roles[i] = "title"
        elif names and page_people and all(loose_key(n) in page_people for n in names):
            roles[i] = "people"
    holding = [i for i in hinted if roles[i] is None and page.collection.strip()
               and _contains(segments[i].text, page.collection)]
    if holding:
        roles[holding[-1]] = "collection"
    for i, seg in enumerate(segments):
        if roles[i] is None and _all_known_people(seg.text, vocab):
            roles[i] = "people"
    collections = [i for i, seg in enumerate(segments)
                   if roles[i] is None and vocab.collection(seg.text).kind != "new"]
    if collections and "collection" not in roles:
        roles[collections[-1]] = "collection"
    for i, seg in enumerate(segments):
        if roles[i] is None and vocab.skipped(seg.text):
            roles[i] = "skip"

    rest = [i for i, r in enumerate(roles) if r is None]
    content = [i for i, r in enumerate(roles) if r != "skip"]
    if "people" not in roles and not page_people and len(content) >= 2 and rest:
        roles[rest.pop(0)] = "people"
    if ("collection" not in roles and not page.collection.strip() and len(content) >= 3
            and len(rest) >= 2):
        roles[rest.pop()] = "collection"
    return [r if r is not None else "title" for r in roles]


def skip_changes(segments: list[Segment], guessed: list[Role],
                 chosen: list[Role]) -> tuple[list[str], list[str]]:
    """What to remember and forget from the roles a name was saved with, against the guess:
    a segment the user skipped that wasn't guessed skip is remembered; one guessed skip
    (remembered before) that the user gave another role is forgotten. Site segments (after
    the last "|") are skipped by position, not by choice, so they're never remembered."""
    remember: list[str] = []
    forget: list[str] = []
    for seg, guess, role in zip(segments, guessed, chosen, strict=True):
        if seg.site:
            continue
        if role == "skip" and guess != "skip":
            remember.append(seg.text)
        elif role != "skip" and guess == "skip":
            forget.append(seg.text)
    return remember, forget


def set_role(roles: list[Role], index: int, role: Role) -> list[Role]:
    """*roles* with segment *index* changed to *role*. There's only one collection: choosing
    a new one turns the previous one into title."""
    updated: list[Role] = list(roles)
    if role == "collection":
        updated = [("title" if r == "collection" else r) for r in updated]
    updated[index] = role
    return updated


# ── Building the name ────────────────────────────────────────────────


def clean_field(text: str) -> str:
    """Safe inside one field of People - Title - Collection: no path characters, no " - ".
    A slash reads as a dash ("Part 2/3" → "Part 2-3") rather than vanishing."""
    text = sanitize_for_path(re.sub(r"\s*[/\\]\s*", "-", text))
    return re.sub(r"\s+[-–—]+\s+", " ", text).strip(" -")


def clean_title(text: str) -> str:
    """A title may hold " - " (several title segments); each part is cleaned on its own."""
    parts = (clean_field(p) for p in _DASH_SPLIT.split(f" {text} "))
    return FIELD_SEP.join(p for p in parts if p)


@dataclass(frozen=True)
class NamedPart:
    """A person or the collection as it'll be written, and how it matched the library."""

    text: str
    match: MatchKind = "new"
    suggestion: str = ""   # the library's spelling, offered for a loose match


@dataclass(frozen=True)
class Draft:
    people: tuple[NamedPart, ...]
    title: str
    collection: NamedPart | None

    @property
    def stem(self) -> str:
        """The filename without extension: People - Title - Collection, missing parts left out."""
        parts = [", ".join(p.text for p in self.people), self.title,
                 self.collection.text if self.collection else ""]
        return FIELD_SEP.join(p for p in parts if p)

    def problems(self) -> list[str]:
        """Why clipvault couldn't sort this name; empty when it can."""
        missing = [label for label, value in (
            ("people", self.people), ("title", self.title), ("collection", self.collection),
        ) if not value]
        if missing:
            return [f"no {', '.join(missing)} — clipvault won't be able to sort it"]
        assert self.collection is not None
        parsed = parse_name(self.stem)
        if (not parsed.complete or tuple(parsed.people) != tuple(p.text for p in self.people)
                or parsed.title != self.title or parsed.collection != self.collection.text):
            return ["clipvault would read this name differently"]
        return []

    @property
    def complete(self) -> bool:
        return not self.problems()


def _named(text: str, match: Match) -> NamedPart:
    if match.kind == "exact":
        return NamedPart(match.spelling, "exact")
    if match.kind == "loose":
        return NamedPart(text, "loose", match.spelling)
    return NamedPart(text, "new")


def _people_parts(names: list[str], vocab: Vocabulary) -> tuple[NamedPart, ...]:
    parts: list[NamedPart] = []
    seen: set[str] = set()
    for raw in names:
        name = clean_field(raw)
        if not name:
            continue
        part = _named(name, vocab.person(name))
        if normalize(part.text) not in seen:
            seen.add(normalize(part.text))
            parts.append(part)
    return tuple(parts)


def _collection_part(text: str, vocab: Vocabulary) -> NamedPart | None:
    name = clean_field(text)
    return _named(name, vocab.collection(name)) if name else None


def compose(segments: list[Segment], roles: list[Role],
            vocab: Vocabulary | None = None) -> Draft:
    """The name the segments' roles describe. A remembered skip among other names in a people
    segment ("Erin & SkipChannel") is left out, unless the library knows it as a person (a
    creator's name once skipped as a channel name is still their name); a segment that is one
    skipped name and was given people anyway keeps it (giving it a role is how a skip is
    forgotten)."""
    vocab = vocab or Vocabulary()
    people: list[str] = []
    titles: list[str] = []
    collection = ""
    for seg, role in zip(segments, roles, strict=True):
        if role == "people":
            names = split_names(seg.text)
            kept = [n for n in names if not vocab.ignored(n)]
            people.extend(kept if kept else names)
        elif role == "title":
            # Remembered skips inside a title segment go, as a skipped segment does.
            titles.append(without_skips(seg.text, vocab))
        elif role == "collection":
            collection = seg.text   # set_role keeps it to one; the last wins regardless
    return Draft(
        people=_people_parts(people, vocab),
        title=clean_title(FIELD_SEP.join(titles)),
        collection=_collection_part(collection, vocab),
    )


UNKNOWN = "Unknown"
# A new download's collection when none is given.
CLIPS = "Clips"


def fill_unknown(people: str, title: str, collection: str) -> tuple[str, str, str]:
    """Each blank field as "Unknown" — the user's own fill-in for a part they can't name
    yet, which still lets the video be sorted. Renaming applies it; a download doesn't."""
    def fill(field: str) -> str:
        return field if field.strip() else UNKNOWN
    return fill(people), fill(title), fill(collection)


def filled_from(kept: VideoName, others: list[VideoName]) -> tuple[str, str, str] | None:
    """The kept copy's name with what it lacks taken from the copies being discarded, the first
    that has it: a field that is Unknown or missing (a name that isn't complete has no fields),
    and the catch-all Clips collection. None when they have nothing to add.

    What they can't name either stays as it is, so an incomplete name keeps its text as
    the title when no other copy has one."""
    def known(name: str) -> bool:
        # Not loose_key: "!!!" is a title, though nothing is left of it there.
        return normalize(name) not in ("", normalize(UNKNOWN))

    def real(collection: str) -> bool:
        return known(collection) and normalize(collection) != normalize(CLIPS)

    complete = [o for o in others if o.complete]
    people, title, collection = list(kept.people), kept.title, kept.collection
    if not people or not all(map(known, people)):
        named: list[str] = []
        for o in complete:
            named = named or [p for p in o.people if known(p)]
        if named:
            people = list({normalize(p): p for p in [*filter(known, people), *named]}.values())
    if not kept.complete or not known(title):
        title = next((o.title for o in complete if known(o.title)), title)
    if not real(collection):
        collection = (next((o.collection for o in complete if real(o.collection)), "")
                      or collection or next((o.collection for o in complete), ""))
    if (tuple(people), title, collection) == (kept.people, kept.title, kept.collection):
        return None
    if not kept.complete and not (any(map(known, people)) or real(collection)):
        return None     # nothing real gained: Unknown and Clips are no better than it is
    return fill_unknown(", ".join(people), title, collection)


def with_named(people: str, title: str, collection: str, named_people: str, named_title: str,
               named_collection: str, vocab: Vocabulary) -> tuple[str, str, str]:
    """Fields read off the page on their own (Clipper's selectors) laid over the ones
    the title's split gave: each non-empty one wins. Remembered skips apply to them as to the
    title's segments: a skipped name is left out of the people (`Vocabulary.ignored`), a
    skipped collection isn't taken, and what's left (if anything) still wins."""
    names = [n for n in split_names(named_people) if not vocab.ignored(n)]
    if names:
        people = ", ".join(names)
    if named_title.strip():
        title = named_title.strip()
    if named_collection.strip() and not vocab.skipped(named_collection):
        collection = named_collection.strip()
    return people, title, collection


def accepted_rows(rows: list[tuple[str, str, str]]) -> list[tuple[NameKind, str, str]]:
    """The database's (kind, text, spelling) rows, those of a known kind."""
    out: list[tuple[NameKind, str, str]] = []
    for kind, text, spelling in rows:
        if kind == "people" or kind == "collection":
            out.append((kind, text, spelling))
    return out


def fill_download(people: str, title: str, collection: str) -> tuple[str, str, str]:
    """A new download's blanks: no people or title is "Unknown", no collection "Clips" (a
    loose clip). Only once something is named: with all three blank the video keeps its own
    title, and nothing is filled."""
    if not (people.strip() or title.strip() or collection.strip()):
        return people, title, collection
    return (people if people.strip() else UNKNOWN, title if title.strip() else UNKNOWN,
            collection if collection.strip() else CLIPS)


def from_fields(people: str, title: str, collection: str,
                vocab: Vocabulary | None = None) -> Draft:
    """The name from hand-edited fields (people separated as split_names reads them)."""
    vocab = vocab or Vocabulary()
    return Draft(
        people=_people_parts(split_names(people), vocab),
        title=clean_title(title),
        collection=_collection_part(collection, vocab),
    )


# ── Names hiding in a title ──────────────────────────────────────────

# What can be left dangling beside a name that's taken out of a title: a field separator
# (kept, once, if both sides had one) or a connector ("Alice & Bob", "with Carol" is left).
_JOIN = r"(?:[-–—|·:/]+|,|&|\+|×|\band\b|\bx\b|\bwith\b|\bfeat\b\.?|\bft\b\.?|\bfeaturing\b)"
_EDGE_SEP = re.compile(rf"(?:\s*{_JOIN})+\s*$", re.IGNORECASE)
_LEAD_SEP = re.compile(rf"^\s*(?:{_JOIN}\s*)+", re.IGNORECASE)
_FIELD_MARK = re.compile(r"[-–—|·:/]")
_WORD = re.compile(r"[^\W_][\w'’.]*", re.UNICODE)
_MAX_NAME_WORDS = 6


@dataclass(frozen=True)
class Found:
    """A known person or collection spotted in a title, or a remembered skip ("TrailTV"),
    and the title without it."""

    # people/collection: a known name to take (+); skip: a remembered skip, repeat: a name
    # already in People or Collection, date: a date, each to take out (−).
    kind: Literal["people", "collection", "skip", "repeat", "date"]
    name: str            # the library's spelling; otherwise as the title has it
    title_without: str


def _without(title: str, start: int, end: int) -> str:
    """*title* with [start:end) taken out, tidying the separators around the gap."""
    left, right = title[:start], title[end:]
    left_mark = _EDGE_SEP.search(left)
    right_mark = _LEAD_SEP.search(right)
    # "Day 1 with Alice - Lakes" → "Day 1 - Lakes": a field separator on either side stays.
    kept_sep = bool((left_mark and _FIELD_MARK.search(left_mark.group()))
                    or (right_mark and _FIELD_MARK.search(right_mark.group())))
    left = left[:left_mark.start()] if left_mark else left
    right = right[right_mark.end():] if right_mark else right
    left, right = left.strip(), right.strip()
    joiner = FIELD_SEP if kept_sep and left and right else " "
    text = joiner.join(part for part in (left, right) if part)
    text = re.sub(r"\(\s*\)|\[\s*\]", "", text)
    return re.sub(r"\s+", " ", text).strip(" -–—|,&:")


def _spans(title: str, lookup: Callable[[str], Match]) -> list[tuple[int, int, str]]:
    """(start, end, spelling) of every run of whole words in *title* that is one of
    *names*, exactly or loosely; longest first, never overlapping."""
    words = list(_WORD.finditer(title))
    taken: set[int] = set()
    found: list[tuple[int, int, str]] = []
    for size in range(min(_MAX_NAME_WORDS, len(words)), 0, -1):
        for i in range(len(words) - size + 1):
            if taken & set(range(i, i + size)):
                continue
            start, end = words[i].start(), words[i + size - 1].end()
            text = title[start:end].rstrip(".'’")
            match = lookup(re.sub(r"['’]s$", "", text, flags=re.IGNORECASE))
            if match.kind != "new":
                found.append((start, start + len(text), match.spelling))
                taken |= set(range(i, i + size))
    return sorted(found)


def find_in_title(title: str, vocab: Vocabulary, have_people: list[str] | None = None,
                  have_collection: str = "") -> list[Found]:
    """Known people and collections mentioned in *title*, as suggestions: a badly named file
    often has everything in its title. Names already in the People or Collection field are
    left out. Each comes with the title it leaves once taken out of it."""
    have = {normalize(p) for p in have_people or []}
    results: list[Found] = []
    seen: set[tuple[str, str]] = set()
    for kind, lookup in (("people", vocab.person), ("collection", vocab.collection)):
        spans = _spans(title, lookup)
        # A name mentioned twice: people usually lead a title and the collection ends it
        # ("… to the lakes (Lakes)"), so that's the mention to take out.
        if kind == "collection":
            spans.reverse()
        for start, end, spelling in spans:
            key = (kind, normalize(spelling))
            if key in seen:
                continue
            if kind == "people" and normalize(spelling) in have:
                continue
            if kind == "collection" and normalize(spelling) == normalize(have_collection):
                continue
            seen.add(key)
            results.append(Found("people" if kind == "people" else "collection", spelling,
                                 clean_title(_without(title, start, end))))
    for start, end, text in _spans(title, _skip_lookup(vocab)):
        if ("skip", normalize(text)) not in seen:
            seen.add(("skip", normalize(text)))
            results.append(Found("skip", text, clean_title(_without(title, start, end))))
    for name in [*(have_people or []), have_collection]:
        span = _last_span(title, name)
        if span and not vocab.ignored(name) and ("repeat", loose_key(name)) not in seen:
            seen.add(("repeat", loose_key(name)))
            left = clean_title(_without(title, *span))
            if left:
                results.append(Found("repeat", title[span[0]:span[1]], left))
    for match in _DATE.finditer(title):
        left = clean_title(_without(title, match.start(), match.end()))
        if left:
            results.append(Found("date", match.group(), left))
    order = {"people": 0, "collection": 1, "skip": 2, "repeat": 3, "date": 4}
    return sorted(results, key=lambda f: (order[f.kind], title.casefold().find(
        f.name.casefold())))


def tidied(people: str, title: str, collection: str,
           vocab: Vocabulary) -> tuple[str, str, str]:
    """The fields as they'd be with every suggestion `find_in_title` makes taken: known
    people moved from the title into People, a known collection out of it (into Collection
    when that's blank), remembered skips, names already given and dates taken out. The name
    the user usually ends up with, so duplicates are checked against it too (a library video
    is named after the tidying; a new page title isn't yet)."""
    names = split_names(people)
    for _ in range(20):   # each step takes one thing out of the title; a guard, not a limit
        step = next((f for f in find_in_title(title, vocab, names, collection)
                     if f.title_without.strip()
                     and (f.kind != "collection" or not collection.strip())), None)
        if step is None:
            break
        if step.kind == "people":
            names.append(step.name)
        elif step.kind == "collection":
            collection = step.name
        title = step.title_without
    return ", ".join(names), title, collection


def _skip_lookup(vocab: Vocabulary) -> Callable[[str], Match]:
    """For `_spans`: a run of words that is a remembered skip (`Vocabulary.ignored`)."""
    def lookup(text: str) -> Match:
        return Match("exact", text) if vocab.ignored(text) else Match("new")
    return lookup


def without_skips(text: str, vocab: Vocabulary) -> str:
    """*text* with every remembered skip in it taken out ("Night Market ft. TrailTV" →
    "Night Market"), the gaps tidied as a name taken out of a title is. A text that is only
    skips stays as it is: given a role by hand, it's wanted."""
    out = text
    while True:
        spans = _spans(out, _skip_lookup(vocab))
        if not spans:
            break
        start, end, _ = spans[0]
        out = _without(out, start, end)
    return out if out.strip() else text


# A date in a title ("Day 3 / 20.02.2023", "2023-02-20", "20 Feb 2023", "Feb 20, 2023"):
# offered as a pill to take out, never taken out unasked (it can be what tells parts apart).
_MONTH = (r"(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?")
_DATE = re.compile(
    rf"(?<![\w.])(?:\d{{1,2}}[./-]\d{{1,2}}[./-](?:\d{{4}}|\d{{2}})"
    rf"|\d{{4}}[./-]\d{{1,2}}[./-]\d{{1,2}}"
    rf"|\d{{1,2}}(?:st|nd|rd|th)?\s+{_MONTH},?\s+\d{{4}}"
    rf"|{_MONTH}\s+\d{{1,2}}(?:st|nd|rd|th)?,?\s+\d{{4}})(?![\w]|[./-]\d)",
    re.IGNORECASE)


def _last_span(title: str, name: str) -> tuple[int, int] | None:
    """The last whole-word mention of *name* in *title* (loosely), or None."""
    key = loose_key(name)
    if not key:
        return None
    spans = _spans(title, lambda t: Match("exact", t) if loose_key(t) == key else Match("new"))
    return (spans[-1][0], spans[-1][1]) if spans else None


# What bounds a part of a title on its own: its ends, a field separator or a bracket.
_PART_EDGE = re.compile(r"(?:^|[-–—|·:/(\[])\s*$")
_PART_EDGE_AFTER = re.compile(r"^\s*(?:$|[-–—|·:/)\]])")


def without_repeated_collection(title: str, collection: str) -> str:
    """*title* without *collection* where it stands as a part of its own ("Day 3 - Lakes",
    "Day 3 (Lakes)"): the split's title repeating the collection. A mention inside a phrase
    ("Lakes Tour") stays, and so does a title that is only the collection."""
    span = _last_span(title, collection)
    if not span:
        return title
    start, end = span
    if not (_PART_EDGE.search(title[:start]) and _PART_EDGE_AFTER.search(title[end:])):
        return title
    left = clean_title(_without(title, start, end))
    return left or title


def remove_from_title(title: str, name: str) -> str:
    """*title* without the first whole-word mention of *name* (as a person's × takes them out
    of the people), tidied; unchanged when it isn't there."""
    key = loose_key(name)
    def lookup(text: str) -> Match:
        return Match("exact", text) if key and loose_key(text) == key else Match("new")
    spans = _spans(title, lookup)
    if not spans:
        return title
    start, end, _ = min(spans)
    return clean_title(_without(title, start, end))


# ── Names that are probably the same video ───────────────────────────

# What sites add to a title about the file, not the video: "(Official Video)", "[4K HDR]".
_NOISE = re.compile(r"(?:official|video|full|hd|uhd|fhd|hdr|hq|remastered|\d{3,4}p(?:\d{2})?|[248]k"
                    r"|\d{2,3}\s?fps|[\s,/|+&-])+", re.IGNORECASE)
_BRACKETS = re.compile(r"\(([^()]*)\)|\[([^\[\]]*)\]")
# Words that number a video within a series rather than say what it is.
_SERIAL = {"day", "part", "pt", "episode", "ep", "vol", "volume", "chapter", "week", "season",
           "the", "and", "with", "clip", "video", "vlog", "live", "unknown", "untitled"}
_DISTINCT_BYTES = 6
# The same note without brackets counts only when it says "official … video": "full" or "live"
# alone can be part of a title.
_OFFICIAL = re.compile(r"\bofficial\s+(?:(?:full|u?hd|[248]k|music|lyrics?)\s+)*video\b", re.IGNORECASE)
_SHORT_SERIAL = {"pt": "part", "ep": "episode", "vol": "volume"}
_NUMBERED = re.compile(r"\b(day|part|pt|episode|ep|vol|volume|chapter|week|season)[\s.#]*0*(?=\d)",
                       re.IGNORECASE)


def _title_key(title: str) -> str:
    """loose_key for a title, with the ways of writing one thing made one: "&" and "and",
    "Pt. 02" and "Part 2". Other numbers keep their zeros ("1.05" isn't "1.5")."""
    def numbered(m: re.Match[str]) -> str:
        word = m[1].casefold()
        return f"{_SHORT_SERIAL.get(word, word)} "
    return loose_key(_NUMBERED.sub(numbered, title.replace("&", " and ")))


@dataclass(frozen=True)
class LooseName:
    """A video's name for `alike`: loose keys, with a filled-in blank (Unknown, Clips) blank
    again."""
    people: frozenset[str]
    title: str
    bare_title: str     # without a note about the file ("(4K)", "Official Video")
    collection: str
    distinct: bool      # the title says enough to go by on its own ("Day 2" doesn't)
    guessed: bool = False   # who's in it is a guess (two_part_names)
    name_words: frozenset[frozenset[str]] = frozenset()   # each person's name, in words


@lru_cache(maxsize=65536)
def loose_name(stem: str) -> LooseName:
    name = parse_name(stem)
    return _loose(name.people, name.title, name.collection)


@lru_cache(maxsize=65536)
def two_part_names(stem: str) -> tuple[LooseName, ...]:
    """The ways to read a library name with two parts, which core.parse_name leaves unread: People
    - Title or Title - Collection. Only for `alike`, where a wrong guess costs a warning."""
    fields = parse_stem(stem).fields
    if len(fields) != 2:
        return ()
    first, last = fields
    return (_loose(tuple(split_names(first)), last, "", guessed=True), _loose((), first, last))


def _loose(people: tuple[str, ...], title: str, video_collection: str,
           guessed: bool = False) -> LooseName:
    blank = {loose_key(UNKNOWN), loose_key(CLIPS)}
    bare = _BRACKETS.sub(lambda m: " " if _NOISE.fullmatch(m[1] or m[2] or " ") else m[0], title)
    without_note = _OFFICIAL.sub(" ", bare)
    if loose_key(without_note):   # a title that is only the note keeps it
        bare = without_note
    words = [w for w in re.findall(r"[^\W\d_]+", normalize(bare)) if w not in _SERIAL]
    collection = loose_key(video_collection)
    named = [p for p in people if loose_key(p) not in ("", loose_key(UNKNOWN))]
    return LooseName(
        frozenset(map(loose_key, named)),
        _title_key(title), _title_key(bare), "" if collection in blank else collection,
        # Bytes, so a short title in a script that packs a word into a character counts too.
        len("".join(words).encode()) >= _DISTINCT_BYTES, guessed,
        frozenset(frozenset(w for w in map(loose_key, re.split(r"[\s.\-]+", p)) if w)
                  for p in named))


def _someone_shared(a: LooseName, b: LooseName) -> bool:
    """Whether anybody could be in both: the same name, or one name with more to it than the
    other ("Alice" and "Alice Smith"), but not two with different surnames."""
    return bool(a.people & b.people) or any(
        x <= y or y <= x for x in a.name_words for y in b.name_words)


def alike(a: LooseName, b: LooseName) -> Literal["same", "near"] | None:
    """Whether two names are the same but for punctuation, accents, spaces and
    spellings of one thing ("Pt 2", "Part 02": _title_key) (`same`), or
    have the same title and could be one video (`near`): nobody in common rules it out, and a
    title that only numbers a video needs a person to agree, and the collection unless either has
    none (a site often doesn't say). For warning
    about; what replaces a file goes by the exact key (`core.VideoName.key`)."""
    if not a.bare_title or a.bare_title != b.bare_title:
        return None
    if (a.title == b.title and a.people and a.people == b.people
            and a.collection and a.collection == b.collection):
        return "same"
    shared = _someone_shared(a, b)
    if not shared and (a.guessed or b.guessed or (a.people and b.people)):
        return None
    if shared and (not a.collection or not b.collection or a.collection == b.collection):
        return "near"
    return "near" if a.distinct else None
