"""The web API's answers as Pydantic models, so `/openapi.json` describes them and a typed
client can be generated from it (the React page, step 3).

They describe the dicts the manager, the pipeline status and the library already build; the
routes return those dicts and FastAPI checks them against these. `extra="allow"` keeps any key
a model doesn't name yet, so adding a field to a dict never silently drops it from the page.
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class Model(BaseModel):
    model_config = ConfigDict(extra="allow")


class PendingVideo(BaseModel):
    id: int
    path: str
    filename: str


class PendingEdit(BaseModel):
    """A library edit made while the library's disk was away, waiting to be applied."""

    id: int
    kind: Literal["rename", "trash", "decide", "merge"]
    at: str
    error: str                 # why the last try to apply it failed; '' = not tried, or fine
    videos: list[PendingVideo]    # a decision's: the parked file, then the copy it replaces; a merge's: the parts, in order
    name: str                  # the file name it would get ('' for a trash)
    decision: Literal["new", "old", "both"] | None
    keep: str | None           # the copy that stays, when it's in favour of one


class ErrorOut(BaseModel):
    """Every refusal: the status code says what kind, `error` says why, for the page. With
    `pending`, the request would drop these pending edits: send it again with their ids in
    `drop` to go ahead."""

    error: str
    pending: list[PendingEdit] | None = None


class OkOut(Model):
    ok: bool


class EditOut(Model):
    """An edit that was made, or (`queued`) put on the pending list: the disk is away."""

    ok: bool
    queued: bool


class PendingOut(Model):
    edits: list[PendingEdit]


class AppliedOut(Model):
    applied: int
    failed: int


class PendingState(Model):
    """`revision` changes whenever the list does: read it again then."""

    count: int
    revision: int


class TrashResult(Model):
    """What became of one video asked to go to the Trash."""

    id: int
    path: str
    ok: bool
    error: str
    queued: bool        # on the pending list: the disk is away


class TrashManyOut(Model):
    """One result per id asked (each id once, in the order asked)."""

    results: list[TrashResult]
    renamed: str | None = None      # the kept copy's new file name, when `rename` was asked for
    rename_error: str = ""          # why it kept its name, the others being in the Trash


# ── state (GET /api/state, and every /api/events message) ────────────


class DownloadRow(Model):
    id: int
    url: str
    name: str
    page_title: str
    status: Literal["naming", "queued", "paused", "downloading", "downloaded", "imported",
                    "failed", "cancelled"]
    error: str
    file: str
    library_path: str
    added_at: str
    fetching: bool
    # Always sent; defaulted so the page's test fixtures written before them stay valid.
    retries: int = 0            # automatic retries so far (AutoRetry); 0 after a retry by hand
    retry_waiting: bool = False  # failed, waiting out the delay before it rejoins the queue
    pausing: bool = False        # asked to pause: `paused` once its yt-dlp has stopped
    position: int = 0            # its place in the queue: the page lists the waiting ones by it
    site: str = ""               # its lane (lanes.site_key): the In progress tab groups by it
    held: bool = False           # kept out of the queue while it's held (State.hold), still queued
    # Its encode in the Mac download folder while the disk is away (db.ENCODE_STATES), and why
    # it was skipped or failed, or what the encode did.
    encode: Literal["", "encoding", "encoded", "skipped", "failed"] = ""
    encode_note: str = ""
    percent: float
    speed: str
    eta: str


class Overall(Model):
    total: int
    done: int
    running: int
    queued: int
    paused: int = 0
    failed: int
    naming: int
    percent: float
    speed: float


class SitePace(Model):
    """One site's lane: its downloads share the line (`line`), are held back by the site
    (`site`: they get slots beyond the line's), or aren't known yet."""
    site: str
    running: int
    waiting: int
    speed: float                # bytes/s per running download, smoothed
    # "class" is a Python keyword: the field is klass, sent as "class".
    klass: Literal["unknown", "line", "site"] = Field(alias="class")
    max: int                    # the most at once from it


class SiteMax(Model):
    site_max: int
    site_maxes: dict[str, int]


class YtdlpOptions(Model):
    sites: dict[str, str]       # site → its extra yt-dlp options, as typed
    command: str                # what clipvault runs without any


class Pace(Model):
    """How many downloads run at once, and why: adapting to their total speed (`auto`), or
    fixed by a cap on it (`limited`)."""

    count: int                  # how many may run at once now
    ceiling: int                # the most (-j/--jobs)
    mode: Literal["auto", "limited"]
    speed: float                # total speed of the running downloads, bytes/s, 30 s average
    limit_mbps: float | None    # the cap, MB/s (decimal, as the page shows speeds); None = none
    sites: list[SitePace] = []  # each site with downloads running or waiting (lanes.py)
    site_max: int = 3           # the most at once from one site…
    site_maxes: dict[str, int] = {}   # … and per-site exceptions


class AutoRetry(Model):
    """Whether a failed download goes back in the queue by itself: after `delay` seconds,
    at its end, up to `max_retries` times before it stays failed."""

    on: bool
    max_retries: int
    delay: float


class CurrentFile(Model):
    file: str
    step: str
    preset: str
    encoder: str
    percent: float
    eta: float | None
    started: float


class RecentFile(Model):
    file: str
    status: str
    reason: str
    path: str
    original_size: int
    compressed_size: int
    at: float


class MergeJob(Model):
    id: int
    paths: list[str]
    name: str
    state: Literal["queued", "running", "done", "failed", "unverified", "stopped", "discarded"]
    detail: str
    output: str


class PipelineSettings(Model):
    """The flags the page shows (it can't change them); empty when the pipeline was started
    without them."""

    interval: int | None = None
    hours: str | None = None
    max_load: float | None = None
    gpu: str | None = None
    on_duplicate: str | None = None
    bit_depth: str | None = None


class Pipeline(Model):
    state: str
    detail: str
    paused: bool
    batch_total: int
    batch_done: int
    current: CurrentFile | None
    waiting: list[str]
    recent: list[RecentFile]
    next_poll: float | None
    settings: PipelineSettings
    merges: list[MergeJob]


class IndexProgress(Model):
    total: int
    done: int
    current: str


class Disk(Model):
    """A disk clipvault writes to, sampled every 30 s."""
    label: str              # the library's name, or Downloads for the download folder
    path: str
    total: int              # bytes
    used: int
    free: int
    level: Literal["ok", "low", "critical"]


class DiskWarn(Model):
    """When free space warns: `low` under either low limit, `critical` under either critical one."""
    low_percent: float
    low_gb: float
    critical_percent: float
    critical_gb: float


class DiskState(Model):
    disks: list[Disk]       # a disk that can't be read (unplugged) isn't listed
    warn: DiskWarn


class CopyPreference(Model):
    """Which of several copies the page ticks and suggests."""
    prefer: Literal["quality", "size"]


class SentLink(Model):
    """What the Add form does with a link sent while it holds another."""
    choice: Literal["ask", "replace", "keep"]


class KeepScreenOn(Model):
    """Whether the Mac's screen stays on while something downloads."""
    on: bool


class CopyFacts(Model):
    """One copy of the library's database, to choose between two (backup.CopyFacts)."""
    schema_version: int = Field(alias="schema")   # its schema; newer than this clipvault's can't be kept
    videos: int
    downloads: int
    last_change: str        # the latest change any row records (ISO time), '' = none
    writer: Literal["", "backup", "disk"]   # what gave it its token: a backup, or a clipvault working on the disk's copy; '' = unknown (an older clipvault)
    writer_host: str        # the Mac that did
    written_at: str         # when (ISO time), '' = unknown
    modified: float         # the file's mtime, seconds since the epoch


class Conflict(Model):
    """This Mac's copy and the disk's disagree: nothing runs until the owner keeps one."""
    reason: str
    mac: CopyFacts
    disk: CopyFacts
    found_at: float


class Storage(Model):
    """Where the library's database is, and its backup on the disk (backup.py)."""
    mode: Literal["disk", "mac"]
    database: str                     # the database's path
    backed_up: float | None           # when the last backup to the disk was written (this run)
    backup_error: str                 # why the last backup or preview copy failed, '' = it didn't
    conflict: Conflict | None
    resolving: Literal["mac", "disk"] | None   # the pick being carried out
    switching: Literal["mac", "disk"] | None   # where the database is being moved to


class DownloadFolderOut(Model):
    download_folder: str | None   # the folder as stored, or None: none


class State(Model):
    version: int
    library: str
    library_name: str
    target: str                       # where a download started now is saved: the Mac download folder while the disk is away and there is one, else the library
    library_disk: Literal["present", "missing", "foreign", "unidentified"] = "present"   # always sent; the library disk's state (store.DiskState)
    download_folder: str | None = None   # the library's Mac download folder; always sent
    downloads: list[DownloadRow]
    overall: Overall
    pace: Pace
    auto_retry: AutoRetry | None = None   # always sent; defaulted as DownloadRow's retries
    pipeline: Pipeline | None
    review_count: int
    index: IndexProgress | None
    disk: DiskState | None = None    # always sent
    copy_preference: Literal["quality", "size"] = "quality"    # always sent
    sent_link: Literal["ask", "replace", "keep"] = "ask"       # always sent
    keep_screen_on: bool = False     # the Mac's, while downloading; always sent
    storage: Storage | None = None   # always sent
    pending: PendingState | None = None   # always sent
    hold: list[str] = []             # why the download queue is held ("db_conflict", "reopening", "disk_away"); always sent


# ── the login ────────────────────────────────────────────────────────


class AcceptedSpelling(Model):
    kind: Literal["people", "collection"]
    text: str            # as typed
    spelling: str        # the library's spelling it stands for


class Remembered(Model):
    """What naming has learnt: suggestions accepted and segments skipped, newest first."""
    spellings: list[AcceptedSpelling]
    skips: list[str]


class About(Model):
    version: str
    library: str
    config_dir: str


class Me(Model):
    logged_in: bool
    local: bool


# ── naming ───────────────────────────────────────────────────────────


class NamedPart(Model):
    text: str
    match: Literal["exact", "loose", "new"]
    suggestion: str


class Found(Model):
    kind: Literal["people", "collection", "skip", "repeat", "date"]
    name: str
    title_without: str


class InProgress(Model):
    """A video on its way into the library, not in it yet: in the download queue
    (`queued`, `paused`, `downloading`), downloaded elsewhere waiting to be imported
    (`downloaded`), or in the library root for the pipeline (`waiting`, `encoding`)."""
    name: str                       # the name it will be filed under (no extension)
    stage: Literal["queued", "paused", "downloading", "downloaded", "waiting", "encoding"]
    percent: float | None           # downloading or encoding: how far along
    download_id: int | None         # the download it is, while it's in the queue


class InProgressList(Model):
    items: list[InProgress]


class Draft(Model):
    people: list[NamedPart]
    title: str
    collection: NamedPart | None
    stem: str
    problems: list[str]
    complete: bool
    same_as: list[str]
    similar: list[str] = []     # a download's: other library videos that could be the same one
    on_the_way: list[InProgress] = []    # videos on their way in with the same match key
    found: list[Found]


class Segment(Model):
    text: str
    site: bool
    role: Literal["people", "title", "collection", "skip"]


class Fields(Model):
    people: str
    title: str
    collection: str


class NameOut(Draft):
    segments: list[Segment]
    # The fields as the segments (and any named fields) give them, before `fill_download`
    # fills blanks: what the add form shows, while the rest is the name it will save.
    fields: Fields


class SkipOut(Model):
    ok: bool
    title: str | None    # the title asked about, without the skipped name; None if none asked


class Suggestions(Model):
    suggestions: list[str]


# ── downloads ────────────────────────────────────────────────────────


class Seen(Model):
    added_at: str
    name: str
    status: str
    where: str          # where it is now, or was last
    present: bool
    # imported, but still in the library's root: waiting for its encode, or being encoded
    stage: Literal["waiting", "encoding"] | None = None


class Active(Model):
    """A download of the same video not in the library yet: in the queue, or downloaded and
    waiting for (or in) the pipeline's encode."""
    status: Literal["naming", "queued", "paused", "downloading", "waiting", "encoding"]
    name: str


class CheckOut(Model):
    """What clipvault knows about a page, for the browser extension (`/api/check`)."""
    library_name: str       # the library that answers: the one running, of several
    name: str               # the name the page's title (and fields) would make; '' for none
    same_as: list[str]      # library videos with that name, but for punctuation and accents
    # Others that could be the same video (naming.alike): library paths, then the names of any
    # on their way in, marked so.
    similar: list[str] = []
    seen: list[Seen]        # earlier downloads of the link, newest first
    active: list[Active]    # downloads of the link not in the library yet
    on_the_way: list[InProgress] = []   # any video on its way in with that name


class CheckItem(Model):
    """One link of a listing page, for the extension's badge next to it."""
    url: str
    # library: in it, or downloaded and still in it; naming…encoding: a download of the link
    # on its way in; on_the_way: another video with that name is; similar: a video in the
    # library or on its way in could be the same one; gone: downloaded before, no longer in the
    # library, and nothing similar is; new: nothing known.
    state: Literal["library", "naming", "queued", "downloading", "waiting", "encoding",
                   "on_the_way", "gone", "similar", "new"]
    detail: str     # library, similar: a path (or a name on its way in); on its way: its name; gone: its name or where it went
    name: str       # the name the link's text would make; '' without one


class CheckBatchOut(Model):
    library_name: str          # as CheckOut's
    items: list[CheckItem]     # in the order asked


class ExtensionToken(Model):
    created: str | None     # when the current token was made; None when there's none


class NewToken(Model):
    token: str              # shown once; only its hash is kept


class SeenOut(Model):
    seen: list[Seen]


class Created(Model):
    id: int


class Added(Model):
    added: int


class LimitOut(Model):
    limit_mbps: float | None
    restarted: int              # running downloads restarted under the new share
    requeued: int               # running downloads beyond the cap's count, back in the queue


class Retried(Model):
    retried: int                # failed downloads put back in the queue


class Paused(Model):
    count: int                  # downloads paused, or resumed


class AutoRetryOut(Model):
    on: bool
    failed: int                 # downloads that were waiting for a retry, now failed


class Removed(Model):
    removed: int


class ClearedOut(Model):
    downloads: int              # finished downloads removed (imported, cancelled)
    results: int                # encode results removed (failed ones stay)
    merges: int                 # finished merges removed (failed ones stay)


class Imported(Model):
    moved: int
    problems: list[str]


# ── the library ──────────────────────────────────────────────────────


class AudioTrack(Model):
    codec: str
    channels: int | None
    layout: str
    bitrate: int | None
    language: str


class MediaInfo(Model):
    """What ffprobe reads from the file (`media.py`): the Review page's extra facts. Bitrates
    are bits/s; `video_bitrate` is estimated (overall less audio) when the file doesn't say."""

    container: str
    video_codec: str
    video_profile: str
    encoder: str
    fps: float | None
    bitrate: int | None
    video_bitrate: int | None
    video_bitrate_estimated: bool
    audio: list[AudioTrack]


class Video(Model):
    """A library video. `id` is its identity across routes: it stays the same when the
    video is renamed or moved, and every route that takes a `path` takes an `id` too."""

    id: int | None
    path: str
    filename: str
    folder: str
    people: list[str]
    title: str
    collection: str
    tags: list[str]
    complete: bool
    status: str
    resolution: str
    height: int
    bit_depth: int
    duration: float
    size: int
    has_sub: bool
    reason: str
    compared_with: str
    updated_at: str
    # The file's mtime (Unix seconds; 0 when unknown): what the "added" sort orders by.
    added: float
    # Review items, their library copies and a parked video's detail only (ffprobe).
    media: MediaInfo | None = None


class MediaOut(Model):
    media: MediaInfo | None     # None: the disk is away, or ffprobe can't read the file


class RenamedVideo(Video):
    queued: bool        # the rename is on the pending list (the disk is away): still the old name


class Facet(Model):
    """A person or collection, for the Library's filters."""
    name: str
    count: int                      # its videos in the whole library
    # While filters are set: how many of the videos they leave have it (for a collection, all
    # the filters but the collection's own, so each says what picking it would list).
    matching: int | None = None


class LibrarySize(Model):
    videos: int
    size: int


class LibraryPage(Model):
    total: int
    offset: int
    videos: list[Video]
    sort: str
    desc: bool
    people: list[Facet]
    collections: list[Facet]
    library: LibrarySize


class VideoDetail(Video):
    link: str           # what it was downloaded from; '' when clipvault didn't download it
    # A parked (review) video only: the library copy it was compared with.
    library_copy: Video | None = None


Fact = Literal["resolution", "bit_depth", "length", "size", "subtitles", "frame_rate",
               "video_bitrate", "audio"]


class Judgement(Model):
    """Which of several copies to keep, under the copy preference (`core.judge`). Advice for
    the page: nothing acts on it."""
    suggested: int | None        # the id of the copy to keep; None: it isn't clear
    why: str                     # why that one, or what stands in the way
    best: list[list[Fact]]       # for each copy, in their order, the facts it's best on


class NameFill(Model):
    """The name a copy could have if it's kept: what it lacks (Unknown, missing, Clips) taken
    from the copies that go. The fields go back in trash-many's `rename`."""
    people: str
    title: str
    collection: str
    filename: str


class CompareOut(Model):
    """Library videos to judge side by side (GET /api/library/compare)."""
    videos: list[Video]          # in the order asked, with their ffprobe facts
    same_picture: bool | None    # their content fingerprints agree; None: can't tell
    judgement: Judgement
    fills: list[NameFill | None]     # for each copy, in their order; None: nothing to add


class DuplicateSet(Model):
    ids: list[int]
    why: Literal["name", "picture", "name+picture", "name, different picture"]
    why_text: str
    videos: list[Video]
    judgement: Judgement         # from the database's facts alone; /compare adds ffprobe's
    frees: int                   # bytes freed by keeping the suggested copy, else the largest
    fills: list[NameFill | None]     # for each copy, in their order; None: nothing to add


class DuplicatesOut(Model):
    """A page of duplicate sets (GET /api/library/duplicates)."""
    total: int                   # sets found, on every page
    frees: int                   # and the bytes they'd free together
    offset: int
    sort: Literal["space", "name"]
    sets: list[DuplicateSet]


class ReviewItem(Video):
    library_copy: Video | None
    judgement: Judgement | None  # of this file, then the library's copy; None without one


class ReviewOut(Model):
    items: list[ReviewItem]


class MergeName(Model):
    people: str
    title: str
    collection: str


class PartMember(Video):
    first: int
    last: int
    total: int | None


class PartGroup(Model):
    sure: bool
    gaps: list[int]
    doubled: list[int]
    ids: list[int]
    name: MergeName
    members: list[PartMember]


class PartsOut(Model):
    groups: list[PartGroup]


class MergeNote(Model):
    level: Literal["ok", "info", "warn", "block"]
    text: str


class MergePlan(Model):
    ids: list[int]
    members: list[Video]
    name: MergeName
    ext: str
    notes: list[MergeNote]
    blocking: bool
    waits: bool         # the disk is away: merging now puts it on the pending list


class MergeOut(Model):
    """The merge queued on the pipeline, or (`queued`, no `job`) put on the pending list."""

    queued: bool
    job: MergeJob | None
