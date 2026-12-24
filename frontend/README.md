# clipvault frontend

React 19 + Vite + TypeScript (strict) + Tailwind v4 + shadcn/ui (`base-rhea`, Base UI),
TanStack Query and Router. `pnpm run build` writes it into `../src/clipvault/data/app/`
(git-ignored package data), where clipvault serves it at `/`; the release workflow builds it
into the wheel. The rules for this folder are in the repo's `AGENTS.md` ("Frontend").

## Run

```bash
pnpm install
pnpm run dev        # http://localhost:5173, /api proxied to http://127.0.0.1:8642
```

The backend is a clipvault on 8642. Develop against a fake library, never the real one:

```bash
uv run scripts/dev-library ~/tmp/clipvault-dev      # from the repo root; -f/--fresh remakes it
```

It makes ffmpeg clips with realistic names in a few collection folders (a duplicate pair and a
set of three, a picture match under another name, a two-part set, a badly named clip, a Review item, a new
file in the root for the pipeline), downloads in every finished state, a fake `yt-dlp` (titles
and downloads without the network; a link with `fail` fails, `slow` takes a minute), and a
throwaway `CLIPVAULT_CONFIG_DIR` with a password, and a `trash/` folder that stands in for the
Trash. It prints the command that starts
clipvault on it (`clipvault -b <library>` with that config folder and the fake `yt-dlp` on
`PATH`), the password, and links whose titles exercise the naming form. The dev proxy rewrites Host
(`changeOrigin`) and Origin: the server refuses any foreign Host or Origin on purpose, so
without that every POST from `localhost:5173` would be a 403.

## Scripts

|Script|Does|
|---|---|
|`dev`, `build`, `preview`|Vite; `build` is `tsc -b` then Vite into `src/clipvault/data/app/` (it empties that folder). Routes are lazy chunks, and `vite.config.ts` splits react / base-ui / tanstack into their own files|
|`typecheck`, `lint`, `format:check`, `test`, `test:watch`|tsc, oxlint, oxfmt, Vitest; all must pass before a merge|
|`format`|oxfmt writes the formatting (`.oxfmtrc.json`)|
|`api`|regenerates `src/api/schema.d.ts` from the backend's OpenAPI description, with no server running (`../scripts/openapi.py` builds the FastAPI app and dumps `app.openapi()`)|
|`check-api`|fails when the committed `schema.d.ts` is stale; run it locally before merging (not in CI)|

`schema.d.ts` is generated and committed: after changing `src/clipvault/schemas.py` or a
route, run `pnpm run api` and commit the result with the backend change.
`--default-non-nullable false` keeps request fields that have a server-side default optional.
openapi-typescript declares a TypeScript 5 peer; the override in `pnpm-workspace.yaml` lets it
use the project's TypeScript 6.

## What is here

- `src/api/client.ts`: openapi-fetch over `schema.d.ts`, `unwrap()` (the data, or an
  `ApiError` with the server's `{error}` message and a 429's `Retry-After`), a 401 middleware
  that ends the session (except from `/api/login`, where 401 means "wrong password"), image
  URLs by video id. `endpoints.ts` names every call; `models.ts` gives the generated types
  short names.
- `src/api/events.ts` `useEvents()`: the one `EventSource`, backoff reconnect, writes each
  message into the Query cache (`keys.ts`) so a download row re-renders alone. When the
  stream drops it asks `/api/me` whether the session ended.
- `src/router.tsx`: TanStack Router (code-based; each page is a `lazyRouteComponent`). A pathless `_app` layout route checks
  `/api/me` (cached) before every page and holds the shell; `/login` redirects away when
  already logged in. `/` -> `/add`, `/downloads`, `/encoding`, `/library` (filters in search
  params), `/review`, `/settings` (tabs in `?tab=`: General, Library, Downloads, Naming, Extension; the sidebar's foot, and ⌘K; not in the phone's bottom nav). A link sent from the browser extension (`lib/sent.ts`) opens `/add`.
- `src/lib/query-client.ts`: a failed mutation shows the server's message as a toast unless
  it sets `meta: { quiet: true }` (forms that show their own error).
- `src/lib/session.ts` `endSession()`: Log out and a 401 both clear the cache and go to the login.
- `src/components/app-shell.tsx`: shadcn's inset sidebar (`app-sidebar.tsx`, `variant="inset"`,
  `collapsible="icon"`; ⌘B / Ctrl+B collapses it to icons and its cookie keeps the choice) with the
  page in the rounded inset beside it, and the bottom nav on phones, where the sidebar is a sheet
  opened from the page header. The sidebar: the library's name and live dot, the disk meter
  (`disk-meter.tsx`: used/free per disk, amber when low, red when critical; one toast per
  session as it gets worse; on phones the Library page shows a low disk instead), Add, Search…, then Downloads,
  Encoding, Library and Review, with Settings at the foot; all but
  Review open (only by their chevron, never by opening the page) to list their
  tabs (`lib/tabs.ts`) as links into `?tab=` (the Library's `?view=`), with counts. The footer
  menu (`nav-user.tsx`) holds the theme (follows the device until picked) and Log out.
  `command-menu.tsx`: shadcn's `Command` in a dialog, opened by ⌘K / Ctrl+K, the sidebar's
  Search… or the page header's search button on phones: every page and tab, the actions
  (pause/resume encoding, move waiting downloads, theme, Log out) and the library's own search
  (`/api/library?q=`), whose hits open the video's dialog.
  `nav-activity.tsx`: under Downloads and Encoding in the sidebar, a bar and a line while
  something downloads or encodes (a percent badge on the bottom nav's icons), and the tab title (the library's name, plus that percent);
  each reads `lib/activity.ts` through `useLiveSelect`, so it re-renders only when what it shows
  changes. `src/components/ui/` and `src/hooks/use-mobile.ts` are shadcn CLI output, untouched.
  Dialog bodies scroll natively, not in shadcn's `ScrollArea`: its viewport needs a parent of
  fixed height, and the dialogs are sized by `max-height` so a short one stays short.
- Shared page parts: `page-header.tsx` (`PageHeader`: the slim sticky bar with the sidebar
  toggle, the page title and the page's actions on the right; `PageBody` under it),
  `page-tabs.tsx` (`PageTabs`: a page's tabs with counts, the open one in the URL),
  `empty-state.tsx` (`EmptyState`, over shadcn `Empty`, for every "nothing here") and `hint.tsx`
  (`Hint`, shadcn's `Tooltip` around one element, for what a `title` attribute would say).
  Every dialog answers ⌘/Ctrl+Enter with its main button and Esc with its way out (Cancel,
  Close): `lib/dialog-shortcuts.ts` is one listener for the app (`useDialogShortcuts`, in the
  shell and `test/shell.tsx`) that presses the top dialog's button marked `PRIMARY_ACTION`.
  `ConfirmDialog` marks its confirm; a dialog of its own marks its main button.
  `responsive-dialog.tsx`: the video and merge forms are a `Dialog` on desktop and a bottom
  `Drawer` on phones (`hooks/use-phone.ts` reads the breakpoint on the first render, so a
  dialog never opens and then turns into a drawer); the Library's phone filters are a drawer too. Tests render
  pages inside `test/shell.tsx`, the sidebar and tooltip context the shell gives them.
- **Pending edits.** An edit made with the library's disk away answers `queued`: say so with
  `toastQueued`, not as done. One that would drop a pending edit fails with an `ApiError` whose
  `pending` lists them: inside a `ConfirmDialog` that shows them and calls `onConfirm(drop)` again
  with their ids, so pass `drop` on to the endpoint; a form of its own shows `DropWarning`.
- `src/routes/add/`: the Add screen, in tabs (`?tab=`): One link (the add form) and Many links
  (`bulk-paste.tsx`), both in `routes/downloads/`; a link or row that arrives while Many links is
  open switches to One link. The form is remounted by key to start empty, with a sent link, or with
  a row handed over from the Downloads screen (`handoff.ts`, a one-slot store like
  `lib/sent.ts`: Name on a bulk-pasted row, Edit and re-add on a cancelled or failed one).
- `src/routes/downloads/`: the Downloads screen and the add form's parts. `add-form.tsx` (two columns from `lg` so it fits
  one screen: link, page title and segment roles on the left; People / Title /
  Collection on the right, a hint with Name it yourself until there's a title; "Will be saved
  as" (`NamePreview size="bar"`, so pills added above never move it out of view), Clear and Add
  to queue in a bar pinned to the bottom (above the phone's bottom nav), the duplicate
  warnings (`NameWarnings`) in the form; ⌘/Ctrl+Enter adds from any
  field (`lib/shortcut.ts`, also Many links' Fetch titles), Esc clears (not while a dialog or a
  suggestion list is open); "Add to queue" is a split button whose menu has "Add to top of
  queue", which Shift+click and Shift+⌘/Ctrl+Enter also do (not when naming a bulk-pasted
  link); the queued toast has View in
  Downloads, and the form starts again with the cursor in Link; the naming is `useNaming`, as
  in every naming form; once the fields are edited by hand the segments dim, with "Use the
  split again"), `bulk-paste.tsx`, `queue.tsx` (groups by id from the live state; each row reads
  its own cache entry, so its buttons stay the same elements across updates; a right-click or
  long press offers the row's action and its ⋯ menu's; In progress is grouped by site, one
  collapsible group each with "site · 2 running · 3 waiting · 4.1 MB/s each", a "held back by
  the site" badge for a site-limited lane and the site's at-once select, and a queued row's
  menus move it within its site's line, `components/move-items.tsx`; a queued or running row
  pauses, a paused one (listed last in its site) resumes, and the tab has Pause all / Resume
  all; the speed limit and the Auto retry switch sit above the tabs), `state.ts`
  (grouping, the waiting line in `position` order, and `paceLine`), `speed-limit.tsx` (the cap on total download speed: a select of No limit / 1 / 2 / 5 / 10 MB/s / Custom, and the "3 at once · auto · 18.2 MB/s total" line; a choice only calls `POST /api/downloads/limit`, the page shows the `pace` the state stream reports).
- `src/routes/encoding/`: the Encoding screen, in tabs: Now (current file, Up next with Move to
  top / up / down / bottom on each file, Pause / Stop now / Resume; `pipeline-panel.tsx`), Merges, and Results (a table with each file's size
  before and after and the saving, from `original_size` / `compressed_size`), with Clear. The
  pipeline's state is a badge in the page header.
- `src/routes/library/`: the Library screen. Its whole state is the URL (`search.ts`: `view`,
  `q`, `person`, `person_has`, `collection`, `collection_has`, `resolution`, `subtitles`, `tag`, `sort`,
  `order`, and `video` for the open
  dialog), so a view is bookmarkable and Back steps through filters. The views (All /
  Duplicates / Badly named / Parts, `LIBRARY_TABS`) are `PageTabs` with `param="view"`.
  The layout (List, or a Small / Medium / Large grid: `layout.ts`, `layout-switch.tsx` in the
  tab toolbar) is this browser's choice, kept in `localStorage`, not the URL; `video-table.tsx`
  is the list (its headers set the server's `sort` / `order`; the video's `added` is the file's
  mtime, what the "added" sort uses), `card-grid.tsx` the grids. `filters.tsx` (search box that reaches the URL after a pause, person/collection comboboxes that pick from the
  library's lists so the server matches exactly, or offer "Any containing …" for what was
  typed, resolution, subtitles, sort with the direction the server
  reported; in a bottom drawer behind a Filters button on a phone), `index.tsx` (the list as an infinite query, a
  page at a time by the API's `offset`, a "Show more" button that presses itself when scrolled
  into view; selection), `selection-bar.tsx` (Compare with two ticked, which opens
  `compare-dialog.tsx`: the pair in a `CopyCompare`, keep one and trash the other; Merge selected…, Move selected to Trash… through
  `POST /api/library/trash-many` with a confirm listing every file, Clear), `video-card.tsx` (a
  click on the card opens the video, its button is the thumbnail and name; each person, the
  collection and the resolution are buttons (`facet-button.tsx`) that set their filter and
  stop the click, and on hover preview it in a `HoverCard`: how many videos, the first three; the
  selection checkbox is a sibling), `video-menu.tsx` (right-click or long press on a card or
  list row: details, select, open / Show in Finder or download, filter by its people or
  collection, Move to Trash… with the usual confirm), `duplicates.tsx` (its own query, a page of whole sets: each set's copies in a `CopyCompare`, keep one and
  trash the rest through `trash-many` with `keep`, or keep them all with an Undo; ffprobe's facts
  are asked for once a card is near the screen, `hooks/use-near.ts`), `parts-view.tsx` (sets,
  "Not parts", Merge), `merge-dialog.tsx` (wide, two columns from `md`: parts in join
  order and concatvid's notes on the left, saved-as and the name form on the right; the body
  scrolls between a fixed header and a pinned `DialogFooter`, so Merge stays in view), `video-dialog.tsx` (details, Open and Show in Finder when `/api/me`
  says `local`, otherwise Download; Trash through `ConfirmDialog`; Rename with the shared name
  form; like the merge dialog, the body scrolls above a pinned `DialogFooter` with the file's
  actions on the left and Rename, the form's submit, on the right). Merge progress is the live state's `pipeline.merges` (`components/merge-jobs.tsx`,
  also on Encoding). `useEvents()` refetches the Library when a merge finishes, the pipeline
  files a video or the review count changes (`refreshLibraryOnChange`). In the page header,
  in every view and filter, "3 on the way" (`in-progress.tsx`, `/api/library/in-progress`)
  with a ring for the overall progress opens what isn't filed yet (a popover on desktop, a
  bottom drawer on phones): downloads in the queue and videos in the root waiting for or in
  the encode, with live progress from the state stream; its query is keyed by the statuses
  that can change it. Hidden when nothing is coming; the videos always start at the top.
- Shared, for every screen:
  - `components/naming/`: `NameFields` (People / Title / Collection with library
    autocomplete, the server's match on each name (a person the library doesn't know can be
    ignored: out of People and the Title, and skipped from then on), known-name pills applied only while the title is
    the one they were worked out on (disabled in place until then), "−" pills that take
    a remembered skip, a name already in People or Collection, or a date out of the Title, the last five people and collections saved in this
    browser (`recent.ts`, localStorage; recorded from the server's verdict on each save:
    add, rename, merge, Keep both), fill-ins (Unknown, Clips; only beside a field that is empty or holds one); each label has a dot in its
    segment chip's colour), `NamePreview` (the "Will be saved as" block:
    the whole file name in monospace with Copy (no extension unless the caller knows it: a
    download's is only known once it's downloaded), its problems under it, then `NameWarnings`: `same_as`),
    `SegmentRoles`, `PeopleInput` (a pill per person, wearing the server's match; a separator,
    Enter or leaving the field makes what's typed a pill, and until then it already counts in
    the value, which stays one text, "Alice, Bob"; clicking a pill's name or Backspace opens it
    to correct in its place) and `SuggestInput` (Collection); in both the first suggestion is
    highlighted as you type and Tab or Enter takes the highlighted one. A "did you mean" clicked is
    remembered by the server (`/api/name/accept`). Every form that names a video (add, rename,
    Keep both, merge) runs on `useNaming` (`use-naming.ts`) and shows it with `NamingSection`
    (`NameFields`, ignoring a person, and `NamePreview` unless the form places it itself), so a change to
    how naming behaves reaches them all. `useNaming` holds the naming state in one reducer:
    the fields follow the page title's split (`/api/name`, which answers the fields with the
    name) or what was typed (`/api/name/fields`, with `fill_download` or `fill_unknown`, and a
    renamed video's `path` so it isn't its own duplicate). Answers are queries keyed by what
    was asked; one shows once it is for the fields as they are (`settled`, which a form waits
    for before saving), and until then the last one stays, so a click never blanks the preview
    or brings an older answer back. A pick (pill, ignore, role) is asked at once, typing once it
    stops. `NamePreview` also warns of a video with the same match key on its way in
    (`on_the_way`).
  - `accents.css` + `lib/accent.ts`: the accent colour, `data-accent` on `<html>`, picked in
    Settings and kept in localStorage; `main.tsx` sets it before the first render. Only
    `--primary` and its companions change, so components need nothing. ⚠️ A new accent keeps
    clear of red (destructive), amber (warning), magenta (people) and teal (collections), and
    `accents.test.ts` holds it to 4.5:1 in both modes. Indigo repeats `index.css`'s values (the
    test fails when a `shadcn apply` changes those).
  - `routes/settings/`: a card per subject, one file each. A card says so when its setting is
    this browser's own (localStorage: theme, accent, what to do with an arriving link); the rest are the server's, the same on every device. A
    setting used in the middle of a page's work (speed limit, auto retry, copy preference,
    theme) is there and in Settings, by the same component. The Library tab's Storage card
    (`storage-card.tsx`) moves the database between the disk and the Mac and sets the Mac
    download folder (Mac mode only).
  - `components/storage-notices.tsx`: `StorageBanner`, in `AppShell` above every page while the
    database's copies disagree (keep one, confirmed); `DiskAwayNotice` on Library and Downloads
    while the library's disk isn't `present` (`lib/storage.ts`: `diskProblem`), saying what
    still works and where downloads go. Long paths wrap anywhere (`[overflow-wrap:anywhere]`)
    so a phone never scrolls sideways.
  - Encoding on the Mac while the disk is away: the Waiting tab's encode badge and note
    (`encodeBadge`, `awayFolderOf` in `routes/downloads/state.ts`), and the Encoding page's
    "encoding on this Mac" state and notice (`encodingAway` in `routes/encoding/format.ts`).
  - `components/collapsible-list.tsx` (`CollapsibleList`): every list that can realistically
    grow long and isn't its page's whole content (Settings' remembered names, Up next, Merges,
    On the way in) shows the first `COLLAPSED_COUNT` (5) with "Show all N", and a filter box
    from `FILTER_FROM` (10). A list that is the page (Library, the download queue, Review)
    pages or tabs instead; search results are capped. A new list gets one of these, never an
    endless scroll.
  - `components/copies/`: copies of one video side by side, for Review, Compare and Duplicates.
    `copy-compare.tsx` is the table (a column per copy, a row per fact, so rows stay level
    however values wrap; it opens on what differs), `facts.ts` words the facts. ⚠️ The ticks, the
    suggestion and its reason come from the server (`Judgement`), never from the page.
    `frame-compare.tsx` (Compare frames, under the table) stacks the same second of each copy in
    one spot and flips between them; ⚠️ its images are keyed by URL, so a frame of the moment
    before never stands in for one still loading.
    `card-keys.ts` is the keyboard of the pages of copy cards (Review, Duplicates; on and
    explained by `card-keys-hint.tsx`'s `CardKeys`): J/K, 1 to 9, B and F press the focused card's
    own marked buttons (`KEEP_ONE`, `KEEP_ALL`, `FRAMES`), so ⚠️ a key can't skip a confirm. With
    no card focused a key only goes to one; typing and open dialogs silence them.
    `keep-only.tsx` is the button under a copy with its confirm; `use-trash-many.ts` trashes
    several and says which stayed; `preference.tsx` the choice of
    what to prefer, which `events.ts` refetches Review and the Library for when it changes.
  - `components/confirm-dialog.tsx`: "preview, then confirm" for anything that changes files;
    stays open with the error if the action fails.
  - `components/thumbnail.tsx`: thumbnail + filmstrip (hover plays and scrubs with a mouse;
    press and drag sideways on touch). `filmstrip.ts` holds the frame count (the server's
    `STRIP_FRAMES`, 12).
  - Toasts: a failed mutation toasts the server's message (see `lib/query-client.ts`).
  - `components/route-error.tsx`: what a page shows when it couldn't load ("Can't reach
    clipvault" when the login check got no answer), with Try again.
- Tests (`*.test.ts(x)`, Vitest + Testing Library): `src/test/render.tsx` has
  `renderWithClient`, `stubApi` (a fetch stub keyed by `"METHOD /path"`) and `record` (keeps a
  request's JSON body in `posted`); `src/test/fixtures.ts` builds videos, pages and name drafts.
