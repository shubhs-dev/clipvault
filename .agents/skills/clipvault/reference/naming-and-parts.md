# clipvault: naming (`naming.py`) and parts (`parts.py`, merging)

Both modules are pyright-strict and I/O-free. Their specs are fixtures:
`tests/fixtures/clipvault_titles.json` and `tests/fixtures/clipvault_parts.json`. Change a rule by
changing the code *and* the affected rows.

## From a page title to `People - Title - Collection`

- **Segments:** the title splits on a spaced dash (`-`, `–`, `—`) and `|`, never on a dash
  inside a word. Whatever follows the last `|` is marked `site` and guessed `skip`. Colons
  don't split: `Part 2: The Return` would come back as `Part 2 - The Return`.
- **Roles:** each segment has one. Any number can be people (split into names on
  `, & and x + ×`) or title (joined with `" - "` in their original order; `parse_name` reads
  every middle field back as one title, so a multi-segment title round-trips). There is one
  collection: `set_role` demotes the previous one to title.
- **Guessing** (`guess_roles`): the fields Clipper read off the page (`PageFields`)
  first (a segment that is its title, whose names are all its people, the last one holding its
  collection as whole words; never a segment skipped before, nor a page field the
  skips would drop), then the library (a segment whose names are *all* known people; the last
  segment that's a known collection), then remembered skips, then position, which guesses
  people or a collection only where the page gave none. ⚠️ Without the hints the split and the
  page's fields disagree: "Day 3 - Lakes" with the page's Alice/Lakes became people "Day 3"
  (then replaced) and title "Lakes" beside collection Lakes. `skip_changes` compares against
  a guess without hints, which is sound because hints never touch a skipped segment.
- **Matching is two-tier:** exact (`core.normalize`, as duplicate detection uses, or equal once
  every space is removed: `LemonadeStand` is `Lemonade Stand`) rewrites to the library's
  spelling without asking. Loose (`loose_key`: also accents, punctuation, every space) counts for
  the guess but only offers a suggestion; a loose key two library spellings share suggests
  nothing.
- **Accepted suggestions** (`accepted_spellings`, schema 9): clicking "did you mean"
  (`/api/name/accept`) remembers that text, keyed by `core.normalize` (only that spelling, not
  everything loosely like it), as the library's spelling, per kind. It is then an exact match,
  in every naming answer and in renames, while the library still has the spelling: a renamed
  person or collection makes it lapse, with nothing to clean up. The server accepts only the
  suggestion it would make for that text.
- `Draft.problems()` checks the result with `parse_name`, so naming and the library can't drift.

### Remembered skips (`skipped_segments`, schema 6)

Segments the user skips are remembered by `loose_key` (`Vocabulary.skips`) and guessed skip next
time, *after* known people and collections (a creator's name once skipped as a channel name is
still their name), and set aside before the position rules. Saving a name
(`/api/downloads`, `/api/downloads/<id>/name`) sends the segment roles; `naming.skip_changes`
compares them with a fresh guess: a segment skipped by hand is remembered, a remembered one
given a role is forgotten. `site` segments are never remembered: they're skipped by position,
not by choice. A skipped name is also left out of people (`Vocabulary.ignored`): among other
names in a people segment (`compose`; a segment that is the name alone, given people by hand,
keeps it) and in the people Clipper reads off the page on their own (`with_named`, which
also won't take a skipped collection), but never a person the library knows (a creator's name
once skipped as a channel name is still their name). Inside a title segment a remembered skip
comes out too, with the gap tidied as a pill's (`without_skips`, in `compose`; a segment that
would be left empty keeps it). Ignoring (on their pill) a person the library doesn't know takes them
out, remembers the skip and takes the name out of the Title (`/api/settings/naming/skip` with
`title` answers it without the name: `remove_from_title`). Settings lists them and forgets one
(`forget-skip`), as it does an accepted spelling (`forget-spelling`).

### The page's forms

- Segments are listed people → title → collection → skipped (the name's order), each role's in
  title order; roles are still sent indexed by title position.
- People and Collection hold their names as pills (`name-chip.tsx`), with the server's verdict
  ("new", "did you mean") on the pill. Collection is one name, so nothing typed in it splits it;
  going into the field opens its pill as text. A form always has the text typed so far, pill or not.
- **Pills** (`find_in_title`): whole-word runs of the title that are a known person or collection
  (exact or loose), longest first; the *first* mention of a person and the *last* of a
  collection, each with the title it leaves (`_without` tidies the gap: a dangling
  `&`/`and`/`with`/`ft.` goes, a field separator on either side survives once). Then
  remembered skips a typed Title still holds (kind `skip`, a "− name" pill that only takes it
  out), never a known person.
- ⚠️ The page applies `title_without` only from an answer for the title as it is *now*: a pill
  click disables every pill (in place, so the rows don't jump) until the fresh answer arrives,
  or a quick second click would put the first name back.
- The split's answer (`server.page_fields`: hints, then `with_named`) drops a collection the
  title repeats as a part of its own (`without_repeated_collection`: "Day 3 - Lakes",
  "Day 3 (Lakes)"; not inside a phrase such as "Lakes Tour", nor when nothing would be left).
- More pills take something out of a typed Title (the "−" pills): a name already in People
  or Collection (`repeat`) and a date (`date`: `20.02.2023`, `2023-02-20`, `1/2/24`,
  `20 Feb 2023`, `February 20th, 2023`). A date is never taken out unasked: it can be what
  tells parts apart.
- "Unknown" (any field) and "Clips" (collection) are fixed fill-ins in the page. Renaming
  fills every blank field with "Unknown" (`naming.fill_unknown`, in `Library.rename` and the
  rename preview via `fill_unknown: true`). The add form fills a blank People or Title with
  "Unknown" and a blank Collection with "Clips" (`naming.fill_download`, via
  `fill_download: true`), once any field is named: with all three blank the video keeps its
  own title. Its fields stay blank, with the fill-ins
  as placeholders, and the preview shows the filled name. `/api/name` takes `fill_download` too
  and answers `fields` (unfilled, what the form shows) beside the filled name, so a segment
  click is one answer: the form never swaps between two queries mid-click.
- Both naming answers carry `same_as`: library videos with the same match key, i.e. what
  duplicate detection would replace or park. For a download (`fill_download`, `/api/check`,
  `/api/check/batch`) `same_as` and `on_the_way` cover the tidied name too
  (`naming.tidied`: every `find_in_title` suggestion taken, so people out of the title, dates,
  remembered skips and repeats gone; `server.stems`), since that is the name the owner would
  end up with. A rename or Keep both checks only the name typed: there a match refuses, and a
  date may be all that tells two videos apart.

## Parts (`parts.py`)

Finds videos that are parts of one.

- The marker is read from the *title* only, at its start or end or as a `" - "` segment, in many
  spellings (`P1`, `Part1`, `Ep 2`, `Part II`, `Part Two`, `2/3`, `Part 1-5`). A
  sentence-opening marker followed by a small word is a title.
- Grouping ignores people and collection (crossovers) and the library's known names inside
  titles (a badly named file carries them): equal `loose_key` is *sure*, ≥80% shared words is
  *maybe*.
- A bare trailing number counts only in a set of two different numbers including 1: two copies
  of "Day 1" are one video twice.
- Dismissed sets live in `part_dismissals` (schema 4) and stay hidden until a new video joins.

## Merging (`Library.merge_plan` / `queue_merge`, `cli.run_merge`)

clipvault never joins anything itself. It runs the concatvid module
(`python -m toolboxcli.concatvid.cli`, so no `PATH` lookup) for its compatibility check,
normalization, length check and trashing of the parts; the merge screen's notes come from the
same `concatvid.core` checks.

- Merges queue on `PipelineStatus` (in memory) and run on the pipeline's thread between polls,
  so Pause/Stop now/`-H` apply and there's one heavy job at a time.
- The join is written to `_incoming/merge-<id>/` and moved into the root only once its parts are
  gone, i.e. concatvid's length check passed. Otherwise it stays there, `unverified`, for the
  page to discard.
- In the root it's `compressed` (sort only) when every part's status is in `DONE_STATUSES`, and
  new input otherwise. ⚠️ Not keyed on `backend`: rows recorded from folders have
  none, so keying on it would re-encode merges of already-compressed videos.
