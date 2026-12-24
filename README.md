# clipvault

A video library: download videos into it from a web page, optimise new videos to 1080p, tag
them with their resolution and sort them into trip folders. Built to run continuously next to
the library. It started life as `vidlib` in [toolbox](https://github.com/shubhs-dev/toolbox)
and depends on that package for its shared modules (HandBrake, ffprobe, Trash, `concatvid`).

## Installation

Needs [uv](https://docs.astral.sh/uv/) (`brew install uv`), git (the toolbox dependency is
fetched from GitHub) and these tools on `PATH`:

| Tool | Used for |
|------|----------|
| `ffmpeg`, `ffprobe` | probing, previews, fingerprints, merging |
| `HandBrakeCLI` | encoding |
| `yt-dlp`, `aria2c` | downloads |
| `addsub` (from toolbox; optional) | merging subtitle files |

**From a release** (what runs on the server Mac; no Node needed, the web app is inside the wheel).
The first install names the wheel of a [release](https://github.com/shubhs-dev/clipvault/releases):

```bash
uv tool install --managed-python https://github.com/shubhs-dev/clipvault/releases/download/v0.1.1/clipvault-0.1.1-py3-none-any.whl
```

Before the first run, set the web page's password: `clipvault -k` (asked twice; clipvault won't
serve the page without one). Then start it on the library: `clipvault /Volumes/Media/Library`.

After that, `clipvault -u` installs the latest release (`clipvault -u 0.1.0` a given one, which
is also how you roll back), and `clipvault -V` shows what is installed. Updating changes the
installed program only: restart a running clipvault in its terminal (Ctrl+C, then run it again)
to use it. ⚠️ A release that upgrades the library database can't be rolled back past: an older
clipvault refuses a database a newer one has written (0.11.0 and 0.12.0 each upgrade it, so
after 0.12.0, `-u 0.11.0` won't open the library).

**From a checkout** (development): the web app is built with Node and pnpm (`corepack enable`
gives the pnpm version `frontend/package.json` names), into the package, before the page works:

```bash
git clone git@github.com:shubhs-dev/clipvault.git
cd clipvault
(cd frontend && pnpm install && pnpm run build)
uv tool install --managed-python -e .
```

Source edits take effect at once; after a change to `pyproject.toml` run the install again with
`--reinstall`, and after a change to `frontend/` run `pnpm run build` again. Without the build,
the page says the app isn't built (the API still works). See [AGENTS.md](AGENTS.md) for development.

## Usage

A video library: download videos into it from a web page, optimise new videos to 1080p, tag
them with their resolution and sort them into trip folders. Built to run continuously next to
the library — the pipeline is HandBrake encoding and sorting welded into one unattended process.

```bash
clipvault /Volumes/Media/Library         # watch, poll every 30s, serve the web page
clipvault -W                             # just the pipeline, no web page
clipvault -I                             # make every preview and fingerprint now
clipvault . -A ~/Desktop/clip.mp4        # add a video as is: tagged and filed, never encoded
clipvault -P 9000 -b                     # web page on port 9000, don't open a browser
clipvault -E mac.tailnet.ts.net          # also answer to the Mac's Tailscale name
clipvault -k                             # set the web page's password
clipvault -u                             # install the latest release (then restart clipvault)
clipvault -O                             # process what's there, then exit
clipvault -n                             # dry run: show what would happen
clipvault -r                             # report sub-1080p files and the review queue
clipvault -l                             # list every video in the library, alphabetically
clipvault -l library.txt                 # write that list to library.txt instead
clipvault -a alice                       # everything with Alice in it
clipvault -R 720p -c Lakes               # filters combine: 720p videos in Lakes
clipvault -T Restored                    # by [tag]
clipvault -U                             # files not named People - Title - Collection
clipvault -D                             # videos the library holds more than once
clipvault -s                             # merge waiting subtitles only, then exit
clipvault -H 01:00-07:00 -L 4            # only encode off-hours, and back off under load
```

For every video that appears **directly in the library root**:

1. **Transcode** — the `hw-720` preset for ≤720p sources, `hw-1080` otherwise. Neither preset
   upscales. Every audio track is kept and encoded to stereo AAC 160k. The result is kept only
   when it's smaller than the original; the original goes to the Recycle Bin, never deleted
   outright.
2. **Tag** — `People - Title - Trip` → `People - Title - Trip [1080p].mp4`, plus `10bit` when
   the file is 10-bit (`[1080p 10bit]`; 8-bit carries no token, since it's the norm). Tags you
   added yourself survive, and the managed tokens are replaced rather than duplicated, so
   `[Restored 720p]` becomes `[Restored 1080p]` after an external upscale. The tag always
   describes the finished file — if a transcode is discarded for being larger, it reverts.
3. **Deduplicate** — a copy of the same video anywhere in the library is found: the same people,
   title and collection, whatever the order or case and whatever the tags, so
   `Alice, Bob - Day 1 - Lakes [1080p]` and `bob and alice - day 1 - lakes` are one video.
   People may be separated by commas, `&` or `and`. Only names with all three parts take part:
   a file named any other way (`Movie - Director's Cut`, `IMG_1234`) is never matched as a
   duplicate, and `-U` lists those files so you can rename them. A higher-resolution or more complete copy
   replaces the one already in the library (the old one goes to the Recycle Bin). Anything
   ambiguous — higher res but shorter, longer but lower res — is parked in `_review/` rather
   than decided unattended. So is a same-named file whose **picture** differs from the
   library's copy (see *Fingerprints* below): two videos that only share a name never replace
   each other. A file whose picture matches a video under *another* name is reported (and
   listed under Duplicates), but filed as usual.
4. **Sort** — moved into the folder named by the **Trip** field, the last `' - '`-separated part
   of the name. A name without all three fields is tagged, left in root and reported.

Subfolders are never scanned, so trip folders and any folder you use to stage files by hand are
left completely alone.

**Progress** — while a batch runs, the current file's encode bar sits above an overall bar
pinned to the bottom of the screen: files done and left (`Overall 3/10 · 7 left`), a running
tally (`✓ 3 done  1 skipped`), elapsed time and an ETA. The overall bar advances during each
encode rather than only when a file finishes, so the ETA is meaningful even with a few long
files.

**Subtitles** — on every poll, clipvault also looks for subtitle files sitting in the root
and matches each one to a video by the first rule that finds one, ignoring language/flag suffixes
(`.en`, `.pt-BR`, `.forced`) and the video's `[tags]`:

1. the same name — same people (any order), title and collection, as duplicate detection reads names;
2. the same base name;
3. the video's title appearing in the subtitle's name, ignoring case and punctuation (`alice.day.1.lakes.srt` matches `Alice - Day 1 - Lakes`);
4. the video's first `' - '` field appearing in the subtitle's name (clip codes like `A001C003`).

Only an unambiguous 1:1 match is merged — a subtitle matching more than one video, or a video
claimed by more than one subtitle, is left alone and retried next poll rather than guessed at.
The skip warning names the candidate videos, so you know what to rename. A match is merged in with `addsub` and tagged `[... Sub]` in the
bracket group instead of getting `addsub -u`'s `" - Sub"` filename suffix. This works whether
the subtitle is already there when the video is first processed, or dropped in later for a
video that's already been optimised and filed into a trip folder — the video is found wherever
it currently lives. Requires the `addsub` command; if it's missing, subtitle merging is silently
disabled rather than blocking the rest of the pipeline. Disable it with `-S/--no-subs`, or run
*only* this step with `-s/--subs-only` — one merging pass, then exit, encoding and sorting
nothing. It needs just `addsub` and `ffprobe`, and is dispatched before the HandBrake check and
the encoder probe, so it stays quick and works on a machine that can't encode at all.

**Fingerprints** — every video gets a content fingerprint: twelve frames from across it, each
shrunk to a 9×8 greyscale picture and turned into a 64-bit difference hash, which survives
re-encoding, a change of resolution or codec, and renaming. One ffmpeg pass per video makes it
together with the Library tab's thumbnail and hover preview. While the web page runs this
happens in the background, one video at a time at low priority, for every video still missing
something (the Library tab shows how far it's got, and new videos are done as they're filed);
`-I/--index` does the whole library in one go and exits, printing how much space the cache
takes. The images live in `.clipvault-cache/thumbs/` at the library root — roughly 0.1–0.3 MB a
video, mostly the hover filmstrip — named after the file's size and modified time rather than
its path, so renaming or filing a video keeps them; images of videos that have gone are
deleted. Two videos count as the same picture when their lengths are within 2 seconds (or 2%)
and at least 80% of the frames both can compare are within a few bits; flat frames (black, a
single-colour title card) are left out. Copies of different lengths — an extra intro, a cut
ending — can't be compared this way and are left to their names. Fingerprints are used to stop
a same-named but different video replacing yours, and to list same-picture videos under
Duplicates (`-D`, and the page, where **Keep both** hides a wrong match). They never
move or trash anything on their own.

**Querying** — `-l/--list` prints the library's videos as a table (file, resolution, bit depth,
folder), alphabetically, and exits. Unlike the pipeline this covers the *whole* library, trip
folders included; `_review/` and files that have gone are left out. Narrow it with any mix of:

- `-a/--person NAME` — videos with that person (`-a ali` finds Alice)
- `-c/--collection NAME` — videos in that collection
- `-R/--resolution RES` — videos at that resolution (`720p` or just `720`)
- `-T/--tag TAG` — videos carrying that `[tag]`
- `-U/--unnamed` — videos whose names don't follow `People - Title - Collection`. They get no
  people or collection, so person/collection searches and duplicate matching skip them; the
  `-r` report says how many there are

All are case-insensitive, and every text filter matches part of a value. A filter on its own
implies `-l`, so `clipvault -a alice` is enough. Pass a filename (`-l library.txt`) to write the
matching names there, one per line, instead of printing a table; you're asked before an existing
file is overwritten.

`-D/--duplicates` lists every video the library holds more than once — the same people, title and
collection, in any order or case and whatever the tags — with each copy's resolution, duration,
size and folder. It's a report only: nothing is moved or deleted.

| Flag | Default | Purpose |
|------|---------|---------|
| `-t, --interval` | `30` | Seconds between scans |
| `-O, --once` | off | Process existing files and exit |
| `-n, --dry-run` | off | Show planned rename, destination and duplicate verdict; change nothing |
| `-r, --report` | off | List files below 1080p and the review queue, then exit |
| `-l, --list` | off | List the library's videos as a table, then exit; with a `FILE` argument, write their names there instead |
| `-a, --person` | — | With `-l`: only videos with this person (case-insensitive, partial) |
| `-c, --collection` | — | With `-l`: only videos in this collection (case-insensitive, partial) |
| `-R, --resolution` | — | With `-l`: only videos at this resolution, e.g. `720p` or `720` |
| `-T, --tag` | — | With `-l`: only videos carrying this `[tag]` (case-insensitive, partial) |
| `-U, --unnamed` | off | With `-l`: only videos not named `People - Title - Collection` |
| `-D, --duplicates` | off | List videos the library holds more than once — by name, or by picture where fingerprinted — then exit (report only) |
| `-I, --index` | off | Make every video's thumbnail, hover preview and fingerprint now, then exit (the web page does it in the background) |
| `-A, --adopt` | — | Add these videos without encoding them: moved into the root, then tagged, deduplicated and filed (give `ROOT` first) |
| `-F, --force` | off | Re-process files the library database already knows as done |
| `-g, --gpu` | `auto` | `auto`/`nvidia`/`amd`/`apple`/`intel`/`cpu`; env `CLIPVAULT_GPU` |
| `-Q, --quality` | preset's | Override the preset's quality value |
| `-B, --bit-depth` | `auto` | `auto` matches the source (10-bit stays 10-bit, 8-bit isn't inflated); `8`/`10` force it |
| `-H, --hours` | none | Only start encodes inside e.g. `01:00-07:00` |
| `-L, --max-load` | none | Skip a scan while the 1-min load average exceeds this (POSIX) |
| `-d, --on-duplicate` | `auto` | `auto` (replace on a clear win, park anything ambiguous) \| `review` (park every duplicate) \| `ignore` (file both copies) |
| `-N, --no-nice` | off | Don't de-prioritise the encoder process |
| `-p, --preset-1080` | `hw-1080` | Preset for sources above 720p |
| `-q, --preset-720` | `hw-720` | Preset for sources at 720p or below |
| `-S, --no-subs` | off | Don't scan for or merge matching subtitle files |
| `-s, --subs-only` | off | Merge waiting subtitle files and exit; encode and sort nothing |
| `-W, --no-web` | off | Run the pipeline without the web page (and so without downloads) |
| `-P, --port` | `8642` | Port for the web page on 127.0.0.1 |
| `-E, --host` | — | Another name the web page answers to besides localhost, e.g. the Mac's Tailscale name (repeatable); env `CLIPVAULT_HOSTS`, else `"hosts"` in the config folder's `config.json` |
| `-u, --update` | — | Install the latest release from GitHub with uv (`-u 0.1.0`: that version), then exit; restart clipvault to use it. (`-U` is `--unnamed`) |
| `-V, --version` | — | Show the installed version and exit |
| `-k, --set-password` | — | Set the web page's password (asked twice), log every device out, and exit |
| `-b, --no-browser` | off | Don't open the web page in a browser on start |
| `-j, --jobs` | `4` | The most downloads to run at once; how many below that adapts to their total speed |
| `-m, --limit` | — | Cap the total download speed at this many MB/s for this run, fixing how many run at once; `0` for none. Default: what the Downloads page last set (`config.json`) |

The library root defaults to env `CLIPVAULT_LIBRARY`, else the current folder.

**Downloads (the web page)** — while clipvault watches, it serves a page at
`http://localhost:8642/` and opens it in your browser. Its pages are **Add**, **Downloads**,
**Encoding**, **Library** and **Review**; the sidebar shows the downloads' and the encode's
progress under their names while they run (a percent on the icons on a phone), and so does
the tab's title. The broom button beside **Add** in the sidebar clears all finished work at once
(finished downloads, encoding results and merges, after a confirm with the counts); failed items
stay. On **Add**, paste a URL and the page's title; the
title is split into segments on ` - ` (or a spaced `–`/`—`) and `|`, and each segment gets a
role — **P**eople, **T**itle, **C**ollection or skip — which you can change with a click:

```
DougDoug - Atrioc - The Conspiracy Episode - Part 1 - Lemonade Stand | YouTube
P          P        T                        T        C                 ×
→ DougDoug, Atrioc - The Conspiracy Episode - Part 1 - Lemonade Stand.mp4
```

Any number of segments can be people (each split into names on `,` `&` `and` `x` `+`) or
title (kept in order, joined with ` - `); there's one collection; the part after the last `|`
is usually the site's name and starts out skipped. The order in the title doesn't matter. The
first guess comes from the people and collections the library already has: a name written
differently only in case or spacing takes the library's spelling, and one that's close
(`Doug-Doug`, `Jose`) offers it — "did you mean DougDoug?" — without changing anything until you
click. The People and Collection boxes autocomplete from the library too. Each person is a pill: a
comma or Enter finishes one, × takes them out, and clicking a name corrects it. **Add to queue** is
only enabled once the name has people, a title and a collection; "Download anyway" is there for
the odd video you'll name later.

Under each field are pills. Known people and collections that the title mentions are offered
there: clicking one moves the name out of the title and into its field, which makes short
work of a badly named file whose whole name is its title. The fill-ins **Unknown** (every field)
and **Clips** (collection) are there for a field you can't name yet. Both the Add form and the
Library's rename form have them, and both warn when the name is one the library already has: duplicate
detection would then treat the two files as the same video and keep only the better copy —
so two different clips can't both be `Unknown - Unknown - Clips`. The Add form also says when a video
is *possibly* in the library: the same title, but other punctuation, a person or the collection
missing, or a note like "(Official 4K)". That's only a warning; both files would be kept. When renaming from the Library,
a field left blank is taken as **Unknown**.

Downloads run a few at a time (yt-dlp with aria2c): the count starts at 2 and adapts to their
total speed, up to `-j`. A cap on the total speed (MB/s, on the Downloads page or `-m`) fixes it
at one download per 2 MB/s, each with an equal share; changing the cap restarts the running
downloads, which resume where they were (any beyond the new count wait in the queue). Each runs in its own folder under `_incoming/`,
which the pipeline never looks in. A finished download is moved into the root, where the
pipeline picks it up like any other new file; a name that's already taken there waits on the
page instead of overwriting anything. The page shows each download's progress, speed and time
left, and Retry / Cancel / Remove on the **Downloads** page; **Edit and re-add** opens a
cancelled or failed one in the Add form to change it and add it again. **Retry all** in the
Failed tab retries every failed download; with **Auto retry** on (In progress tab, kept across
restarts and devices) a failed download waits 30 seconds and goes back to the end of the queue,
up to 5 times before it stays failed. **Settings → Downloads → yt-dlp options per site** adds your
own yt-dlp options (a format, cookies, a proxy…) for one site's downloads, after which a **Retry**
uses them; ones that run other programs, or that clipvault depends on, are refused. **Paste many links**
fetches each one's title and lists them under *Needs a name*; **Name** opens each in the Add
form. The queue is kept in the library
database, so quitting mid-download resumes next time. Paste a link you've downloaded before
— even written differently, like `youtu.be/…` for a `youtube.com/watch?v=…` — and the form says
when, under which name, and where that video is now (or that it's gone).

**Logging in** — the page asks for a password, on the Mac too. Set it once with
`clipvault -k` (asked twice); until there is one, `clipvault` won't start the page and says so.
The password's scrypt hash and the sessions live in the config folder,
`~/Library/Application Support/clipvault` (or `CLIPVAULT_CONFIG_DIR`), not on the library
disk, so logging in works while the disk is unplugged. A login lasts 30 days from its last
use; **Log out** in the header ends it, and setting a new password logs every device out.
After five wrong passwords each further one makes the next attempt wait longer (up to five
minutes). The page listens on `127.0.0.1` only and refuses requests from other websites, even
in a browser that's logged in.

**From your other devices (Tailscale)** — set up once:

1. Install [Tailscale](https://tailscale.com/download) on the Mac and on each phone or laptop
   that should reach clipvault, signed in to the same tailnet.
2. In the tailnet's admin console (DNS page), turn on **MagicDNS** and **HTTPS
   certificates**.
3. On the Mac: `tailscale serve --bg 8642`. It publishes clipvault at
   `https://<mac>.<tailnet>.ts.net` with a real certificate, and keeps doing so across reboots
   (while clipvault isn't running, that address answers with an error). `tailscale serve
   status` shows the name. ⚠️ `serve`, never `tailscale funnel`: Funnel would put the page on
   the internet (clipvault refuses Funnel requests, but don't rely on that). If 8642 is taken
   when clipvault starts, it moves to the next free port and says so, while `tailscale serve`
   keeps pointing at 8642: free that port and restart clipvault.
4. Tell clipvault to answer to that name, in the config folder's `config.json`:
   `{"hosts": ["<mac>.<tailnet>.ts.net"]}` (keep the `"password"` entry `-k` wrote), or with
   `CLIPVAULT_HOSTS` or `-E` per run.

Then restart clipvault and open `https://<mac>.<tailnet>.ts.net` on any device in the
tailnet, the Mac included (Open and Show in Finder only work at `http://localhost:8642`;
elsewhere it's Download).
Nothing is exposed to the LAN or the internet: there's no plain-HTTP address to reach, and
when devices share a Wi-Fi, Tailscale connects them directly. A Mac that idle-sleeps takes the
page with it: clipvault holds it awake only while something downloads or encodes, so check the
Mac's sleep settings if the page goes away while clipvault is idle.

**When the queue finishes** — **Settings → Downloads → Notify me** has this browser say so once
nothing is left downloading or queued: a system notification while you're elsewhere, a message
on the page while you're looking at it, and a sound (its own switch). clipvault has to be open
in a tab.

**The library on the page** — the **Library** tab is a browsable view of the database: search
by name, filter by people (pick several for the videos they're all in), collection, resolution and whether
they have subtitles, or switch to **Duplicates** (below), the
badly named files (`-U`), or **Parts**: sets of videos that look like
parts of one (`P1`, `Part 2`, `Ep 3`, `Part II`, `2/3`, `Part 1-5`…), matched loosely by title
whatever their people or collection, with gaps and doubled parts flagged and a **Not parts**
button for a wrong guess. **Merge…** opens the merge screen: the parts in order (tick
what belongs, drag or ↑/↓ to reorder, search to add a missed one), the merged video's name
(everyone from every part, the most shared collection, the title without the marker — all
editable), and what it takes: "joined as they are", or which part will be re-encoded or
downscaled to match. Merges wait for the pipeline (one heavy job at a time; Pause applies)
and are done by `concatvid`, which only sends the parts to the Trash once the joined video is
confirmed to be as long as all of them. The result is filed like any new video, without
being encoded again (the parts already were). To merge videos the Parts view didn't find, tick them
in the grid (a checkbox appears on hover) and choose **Merge selected…**. Each video has a thumbnail (one frame,
made ahead in the background — see *Fingerprints* — or the first time it's shown, and cached
in `.clipvault-cache/` at the library root). Rest the pointer on one for a moment and it steps through twelve frames from across the
video (moving across the picture scrubs them). Click one to **Play** it, **Show in Finder** (both only on the Mac itself; on any other device
Play becomes **Download**, which streams the file so the browser plays it if it can — HEVC in
MKV mostly won't — and seeks, or saves it),
**Rename** it — the same People / Title /
Collection fields and suggestions as a download, keeping its `[tags]`, and moved into the new
collection's folder with its history — or **Move to Trash** (after a confirmation; never
deleted outright). Only files the database knows can be touched, and the file the pipeline is
working on is left alone.

**Duplicates on the page** — a card for each set of files that look like one video, by name or by
picture, the one that frees the most space first. The copies are side by side, as in Review, with
the one it suggests keeping and why. **Keep only this** under a copy sends all the others to the
Trash after one confirmation that lists them (nothing goes if the copy to keep isn't on the disk
any more); **Keep both** (or **Keep all**) leaves them, and the set is listed again only if
another copy joins it. Files waiting in Review aren't listed here.

**Compare frames**, under the copies in Review, Compare and Duplicates, shows the same second of
each at its own resolution, in one spot: press the picture to flip to the next copy, step through
twelve moments, and switch to full size to look at a detail.

**Keys in Review and Duplicates**: `J` and `K` go to the next and previous card (the ringed one),
`1`, `2`… keep only that copy, counted from the left, `B` keeps them all and `F` compares their
frames. They press the card's own buttons, so anything that sends a file to the Trash still asks
first.

**Review on the page** — the **Review** tab (with a count when anything is waiting) shows each
file parked in `_review/` beside the library copy it was compared with: what differs between
them (everything with **Show all details**), the better value ticked, and which copy it suggests
keeping and why. **Keep only this** under a copy sends the other one to the Trash; **Keep both**
asks for a different title (or people) first, since two copies of the same video can't both stay.
**Prefer** chooses what "better" means: *Best quality*, or *Smaller files* (the smallest, down to
720p). It only changes what the page suggests, never what the pipeline does by itself.
A kept file goes back to the library root and the pipeline files it — encoding it first if it
was parked before its encode.

**The pipeline on the page** — the **Encoding** page shows what the pipeline is doing: the file
being encoded with its preset, encoder, progress and time left; the rest of the batch; merges;
and what happened to the last 30 files (sorted into which folder, parked for review, skipped),
which **Clear** empties. **Pause**
stops after the current file; **Stop now** also stops its encode, leaving the file in the root
untouched and not counted as a failure. New files wait in the root until you **Resume**. The
`-H`/`-L` settings are shown but only changed on the command line. While anything downloads or
encodes, clipvault keeps a Mac from idle-sleeping (`caffeinate -i`; its screen still sleeps, unless **Settings → Downloads** keeps that on while
downloading), and lets it sleep again once
idle. If the library's disk is unplugged, the pipeline waits — nothing is synced, so nothing is
marked missing — and the page says so until the disk is back. An imported download's row
follows its video to wherever the pipeline files it.

**Downloading with the disk away** — a library whose database is kept on the Mac can have a
download folder on the Mac too (a folder inside your home, one per library; set on the page).
While the library's disk is unplugged, downloads go there, still recorded in the library's
database, and are encoded there one at a time, under the same Pause, Stop now, `-H` and `-L`
as the library's own files; the Encoding page says it's encoding on this Mac, and each waiting
download has a badge (waiting to encode, encoding, encoded, likely a downgrade, encode failed).
A successful encode replaces its original, which goes to the Trash. A download the database
says is clearly a downgrade of a video you have is left as it is, and one whose encode fails is
encoded later. If the disk comes back mid-encode, that encode finishes first. Downloads wait
until you press **Move into library** once the disk is back (copying across disks safely,
checking the size before removing the original); the pipeline takes it from there, sorting
an encoded one without encoding it again and judging duplicates against the real files.
While the disk is connected, downloads go straight into the library root as always. A library
with no such folder holds its downloads until the disk is back.

**Editing with the disk away** — a library whose database is kept on the Mac can be browsed,
searched and edited while its disk is unplugged. A rename, a move to the Trash, a merge or a Review
decision is saved as a pending edit: the video keeps its name, with a badge, and the Library lists
every pending edit. Nothing runs by itself: once the disk is back, press **Apply** and they're
carried out in the order you made them. One that can't be (its file changed or is gone, the new
name is taken) stays in the list with the reason. A video has one pending edit at a time;
clipvault shows you any that another edit would drop, and drops it only if you agree. A merge is
checked when it's applied, then runs between encodes like any other; to change one of its parts,
remove the merge from the list first. "Keep all" on copies and "not parts" work at once, since
they touch no file. Play and compare need the disk, as does every edit when the database is on
the disk itself.

**Adopting** (`-A FILE...`) — for a video that's already in good shape: it joins the library
without being encoded. Each file is moved into the root (from anywhere — another disk, one of
the library's folders) and recorded as already compressed, so the pipeline only tags it,
compares it against the library's copies and files it. If clipvault is running on the library
that happens on its next poll — `-A` doesn't need the library's lock, so it runs alongside;
otherwise `-A` files it right away. A name the root already has is refused, never
overwritten. `-n` previews it.

**Encoder** — the bundled presets specify AMD's `vce_h265`, but the encoder is chosen at
runtime: if the preset's own encoder is available it's used untouched, otherwise HandBrake's
detected encoders are checked in a per-platform order (NVENC / VCE / QSV / VideoToolbox, then
x265 on the CPU). Only `-e` and `-q` are overridden on the command line, so preset files are
never edited. VideoToolbox's quality scale is inverted relative to the others and is remapped
accordingly. An auto-selected GPU that fails mid-encode is retried once on the CPU; an
explicitly requested one is not.

**Bit depth** — every backend has a 10-bit encoder too (`vce_h265_10bit`, `nvenc_h265_10bit`,
`qsv_h265_10bit`, `vt_h265_10bit`, `x265_10bit`). On `auto` it follows the source: a 10-bit or
HDR grade stays 10-bit instead of being flattened, while 8-bit sources are left at 8-bit
(pushing them through a 10-bit encoder gains nothing real). 12-bit sources encode as 10-bit. If
the chosen backend has no 10-bit encoder in your HandBrake build, it stays 8-bit and says so.

**Running it** — it's a plain foreground process, started in a terminal on the Mac and
stopped with Ctrl+C. It de-prioritises the encoder by default, and
`-H`/`-L` keep it out of the way of live playback. A run killed mid-encode restores the source
file on restart.

**Keeping files out** — files in folders are left alone, but they *are* recorded as part of the
library (shown on the page, compared as duplicates). To keep a folder out altogether, put an
empty `.clipvault-ignore` file in it (`touch "Not mine/.clipvault-ignore"`): nothing in it is recorded,
shown, matched as a duplicate or filed into, and anything already recorded there is forgotten.
The old name, `.vidlib-ignore`, is still honoured.

**Library database** — everything clipvault knows lives in `.clipvault.db` at the library
root: a single SQLite file, no server, and you can open it with any SQLite viewer. Before each
poll it's synced with the disk — a file you rename or move by hand keeps its history and is
never re-encoded (it's recognised by its size and modified time), files you add to folders
yourself are recorded as they are, and files that have gone are marked missing. A library can
instead keep its database, lock and image cache in a folder of its own on the Mac (under
`CLIPVAULT_DATA_DIR`, by default `libraries/` in the config folder), so clipvault starts and
answers queries without the disk; the disk then holds a `.clipvault-id`, and a disk at that path
without the same ID is left alone. Switch between the two on the page (**Settings → Library**),
while clipvault runs: downloads pause for the move and carry on.

With the database on the Mac, the disk still carries everything: a full backup (`.clipvault.db`
and `.clipvault-cache/`) is written whenever the disk is connected and every few minutes after,
so any Mac can open the library from the disk alone, and a Mac that lost its copy restores it
from there at start. If the disk's copy was changed elsewhere since this Mac last backed it up
(used on another Mac, or by an older clipvault), the two are never merged: everything waits
until you keep one of them on the page, and the other goes to the Trash.

clipvault takes the library's lock (`.clipvault.lock`), so a second clipvault won't start on a library one is already running on.

Keep the library on a local disk: SQLite's locking isn't reliable over a network share.

## License

[MIT](LICENSE)
