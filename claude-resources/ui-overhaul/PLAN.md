# clipvault UI overhaul — plan

Reference: shadcn `dashboard-01` (inset sidebar) and `sidebar-07` (collapsible nested nav).
Every session reads this file first, ticks its own boxes when done, and adds a line under
**Log**. If a session stops (usage limit, crash), the next one resumes from its branch and this
file.

## Decisions (agreed with the owner, 2026-12-04)

- **Shell**: shadcn `Sidebar`, `variant="inset"`, `collapsible="icon"` (⌘B / Ctrl+B toggles,
  state kept in its cookie). The main area is the rounded inset card the sidebar flows around.
- **Nested nav**: each page's tabs are its sub-items (Downloads ▸ Needs a name / In progress /
  Waiting / Failed / Done; Encoding ▸ Now / Merges / Results; Library ▸ All / Duplicates / Badly
  named / Parts). Sub-items link to `?tab=…` (Library keeps `?view=…`) and show counts.
- **Add**: a primary "Quick Create"-style button at the top of the sidebar that goes to `/add`
  (not a dialog; the extension hand-off to `/add` stays as is). Add leaves the plain nav list.
- **Page header**: a slim sticky header in the inset (sidebar trigger · separator · page title,
  small) instead of the big `h1`s; page-level actions sit at its right.
- **Phone**: the sidebar becomes shadcn's sheet, opened from the header trigger; the bottom nav
  stays (it is quicker one-handed). Revisit only if it looks wrong.
- **Downloads**: tabs Needs a name · In progress · Waiting · Failed · Done, each with a count;
  Needs a name and Waiting are hidden while empty. Tab in the URL. "Clear finished" moves into
  the Done tab's toolbar; "Move N into library" into the Waiting tab's toolbar. Speed limit stays
  above the tabs (page header right side, or a compact row).
- **Encoding**: tabs Now (current file, queue, controls) · Merges · Results. Results become a
  table: file, result, original → encoded size, saved % (from `original_size` /
  `compressed_size`, already in `RecentFile`), destination path, time, reason on failure.
- **Review**: keep the Review page; drop the Library "In review" view (frontend `SCREENS` and
  the server's `VIEWS`/`view == "review"` branch, with tests).
- **Library**:
  - Views (All / Duplicates / Badly named / Parts) become `Tabs`.
  - Layouts: List (table: thumb, name, people, collection, resolution, size, length, added;
    sortable headers mapped onto the existing `sort`/`order`) + Grid S / M / L. Kept in
    `localStorage` per browser, not the URL.
  - Selection bar: Merge selected… and Move selected to Trash (confirm dialog listing count).
    New server endpoint `POST /api/library/trash-many` `{ids}` → per-id results, under the
    library lock, through `move_to_trash` (never delete). Tests in `tests/test_web.py` /
    `tests/test_library.py`.
  - Card facets: each person, the collection and the resolution are buttons that set that
    filter (replacing the same filter's value) without opening the video (`stopPropagation`).
- **Saved-as**: `NamePreview` becomes a prominent block (label "Will be saved as", the full
  file name large and monospace, copyable, problems under it) on the Add page and in the rename
  dialog; merge dialog reuses it.
- **Recent pills**: last 5 People and last 5 Collection values used on save, in
  `localStorage`, shown as pills next to the existing title-derived pills, deduped.
- **Merge dialog**: wide dialog, two columns on `md+` (left: ordered parts + add another;
  right: name fields, saved-as, notes), footer pinned (`DialogFooter`, sticky) so Merge is
  always visible without scrolling; one column on phones with the footer still pinned.
- **Buttons** (the house rule, applied everywhere):
  - One `default` (primary) button per surface, for the main action. `outline` for secondary,
    `ghost` for tertiary/toolbar, `destructive` only inside the confirm dialog of a destructive
    action (the trigger is `outline` with a red icon, or a menu item with `variant="destructive"`).
  - Dialogs: actions in `DialogFooter`, right-aligned, Cancel left of the primary.
  - Page/tab-level actions: right side of the page header or the tab toolbar.
  - Row actions: at most one visible button (the row's main action); the rest in a `⋯`
    `DropdownMenu` at the row's right edge.
  - Sizes: `sm` in rows and toolbars, default in forms and dialogs. Icons on the left.
- **Empty states**: shadcn `Empty` (`npx shadcn add empty`) for every "nothing here" (each
  downloads/encoding tab, library no-match with a "Clear filters" action, review, merges).
- **Component review**: replace hand-rolled pieces with shadcn ones where one fits (audit below).

## Execution

Sequential, in this checkout (the owner's rules: no worktrees). Each step = one branch, one PR,
merged before the next step starts, so later steps build on it. Exception: step 0 is read-only
and runs alongside step 1.

Every code step finishes with, from `frontend/`: `npm run typecheck && npm run lint && npm test
&& npm run build`; from the repo root: `uv run ruff check src tests && uv run pyright && uv run
pytest`; and for UI changes `uv run --with playwright pytest tests/test_e2e.py` (update it where
the flow moved). Screenshots of the changed pages (desktop + phone width) go in
`claude-resources/ui-overhaul/shots/<step>/` and are described in the PR.

Usage-limit hygiene: commit after each sub-item (small commits, `git push -u` early, draft PR
as soon as the first commit exists), tick boxes here as you go, so a stopped session loses at
most one sub-item.

| # | Branch | Model | Scope |
|---|---|---|---|
| 0 | — (report only) | Haiku | Audit: custom UI vs shadcn components; button inventory |
| 1 | `ui/shell` | Opus | Sidebar inset + collapsible + nested nav, Add button, page header, `Empty` + `tabs` patterns, button-rule components |
| 2 | `ui/downloads-tabs` | Sonnet | Downloads tabs, toolbar placement, empties |
| 3 | `ui/encoding-tabs` | Sonnet | Encoding tabs, results table with compression |
| 4 | `ui/library-tabs-trash` | Opus | Library tabs, drop In review, clickable facets, bulk trash endpoint + UI |
| 5 | `ui/library-layouts` | Sonnet | List view + S/M/L grids, saved per browser |
| 6 | `ui/naming` | Sonnet | Saved-as block, recent pills, two-column merge dialog |
| 7 | `ui/polish` | Sonnet | Button rule sweep + audit leftovers + empty-state sweep, e2e pass |

### Checklist

- [x] 0 Audit report at `claude-resources/ui-overhaul/audit.md`
- [x] 1 Shell
- [x] 2 Downloads
- [x] 3 Encoding
- [x] 4 Library tabs, facets, bulk trash
- [x] 5 Library layouts
- [x] 6 Naming (saved-as, recent pills, merge dialog)
- [x] 7 Polish sweep

## Log

- 2026-12-04 plan agreed.
- 2026-12-04 step 1 (Shell) done: PR #24 (`ui/shell`). Shared pieces for later steps: `PageHeader`/`PageBody` (`components/page-header.tsx`), `PageTabs` (`components/page-tabs.tsx`, tab in `?tab=`, `param="view"` for Library), `EmptyState` (`components/empty-state.tsx`), tab ids and labels in `lib/tabs.ts` (`DOWNLOAD_TABS`, `ENCODING_TABS`; routes validate `tab`). Sidebar sub-items already link to them. "Clear finished" sits in the Downloads page header for now. Tests render pages in `test/shell.tsx`. Shots in `shots/1/`.
- 2026-12-04 step 0 (audit) done: `audit.md`.
- 2026-12-04 step 2 (Downloads) done: PR `ui/downloads-tabs`. `Queue` (`routes/downloads/queue.tsx`) takes `tab` from the page and renders `PageTabs` + `EmptyState` per tab; the open tab's toolbar goes in `PageTabs`' `actions` (Clear finished on Done, Move N into library on Waiting). Row pattern for later steps: status badge + one main button + `⋯` `DropdownMenu` (`size="icon-sm"`, `aria-label="More actions"`) in one right-hand cluster. Tests wrap pages in a memory router (see `queue.test.tsx`). Shots and `shoot.py` in `shots/2/`.
- 2026-12-04 step 3 (Encoding) done: PR #27 (`ui/encoding-tabs`). `PipelineControls` (Pause / Stop now… / Resume, the Now tab's toolbar), `PipelineNow` and `RecentResults` (a `Table`) in `routes/encoding/pipeline-panel.tsx`; `stateText` and `savedPercent` in `routes/encoding/format.ts` (helpers out of component files keep `react-refresh` lint quiet). The pipeline's state is a badge in `PageHeader`'s title. Destructive trigger pattern: `outline` + icon with `className="text-destructive"`, label ending in `…`. In the cloud: `apt-get install handbrake-cli` makes the e2e run (`CHROMIUM_PATH=/opt/pw-browsers/chromium`); it passed. Shots in `shots/3/`, taken with `shots/shoot.py` against `scripts/dev-library`.
- 2026-12-04 step 4 (Library tabs, facets, bulk trash) done: PR #28 (`ui/library-tabs-trash`). `POST /api/library/trash-many` → `Library.trash_many`, per-id results; single and bulk trash share `Library._trash` (library lock held from check to row removal, `move_to_trash` only, Review items refused in bulk). No In review view (server `VIEWS`, `LIBRARY_TABS` in `lib/tabs.ts` used by the page and sidebar). Library page: `PageTabs param="view"` with the `FilterBar` inside the open tab; `selection-bar.tsx` (Clear · Move selected to Trash… · Merge selected…), selection also in Duplicates. `VideoCard`: the card `div` opens on click, its `<button>` is thumbnail + name, `onFacet` makes person/collection/resolution buttons that `stopPropagation` (a stretched `::after` overlay was tried and dropped: it blocks the filmstrip's pointer events). Page tests in `routes/library/index.test.tsx` (router with an `_app` layout id so `getRouteApi('/_app/library')` resolves). e2e 7/7. `shoot.py` takes `PATH::check=N;click=Name` steps. Shots in `shots/4/`.
- 2026-12-04 step 5 (Library layouts) done: PR #29 (`ui/library-layouts`). `routes/library/layout.ts` (`useLayout`, localStorage key `clipvault.library.layout`, default `grid-m`), `layout-switch.tsx` (ToggleGroup in the All / Badly named tab toolbar), `video-table.tsx` (sortable headers → `sort`/`order`), `CardGrid size`, shared `facet-button.tsx`. Server sends `added` (file mtime) on every video. Tests reset with `localStorage.clear()` + `resetLayoutCache()`. Shots in `shots/5/`.
- 2026-12-04 step 6 (Naming) done: PR #30 (`ui/naming`). `NamePreview` = "Will be saved as" block (`section` with that aria-label, mono name, Copy). `components/naming/recent.ts` (`rememberNames(draft)` on each successful save, `useRecentNames`, `resetRecentCache` for tests); `NameFields` shows them as `kind="recent"` pills between the title's pills and the fill-ins. Merge dialog: `DialogContent` flex column, body `-mx-6 … overflow-y-auto md:grid-cols-2`, `DialogFooter` pinned with `-mx-6 -mb-6 border-t bg-muted/50`. For step 7: the video dialog still has two primaries (Open + Rename) and its actions in the body. Shots in `shots/6/`.
- 2026-12-04 step 7 (Polish) done: PR #31 (`ui/polish`). Destructive triggers `outline` + red icon + "…" (Review's two trash choices, video dialog's Move to Trash…, merge rows' Discard the join…); the video dialog's one primary is Rename (Open / Show in Finder / Download outline); merge rows show one action with Dismiss in `⋯`; Parts view `EmptyState` and `sm` buttons; Paste many links' Fetch titles primary; merge dialog's Add another video says when nothing new matches. Judgement calls: forms and cards stay left-aligned; the Filters button stays default size to match the search box; the video dialog's file actions stay under the thumbnail (the dialog's footer would sit with the Rename form's submit). Not done: spinners (shadcn's `spinner` registry unreachable from the cloud; loading texts stay). e2e 7/7 on Linux. Shots in `shots/7/`.

## Running in the cloud (from step 3)

The orchestrating session moved to the cloud after step 2. Notes for steps 3–7 there:

- This file and `audit.md` live on branch `ui/overhaul-plan` (force-added; `claude-resources/`
  is git-ignored). It is never merged. Each step branches from `origin/main`, not from it; read
  the plan with `git show origin/ui/overhaul-plan:claude-resources/ui-overhaul/PLAN.md`, and
  tick boxes / add Log lines by committing to `ui/overhaul-plan`.
- Push to `origin` as configured in the cloud; the `shubh.github.com` SSH alias and
  `gh auth token -u shubhs-dev` exist only on the owner's Mac.
- `.claude/settings.json` on `main` (PR #26) allows commit, push and `gh pr create`/`merge`.
- The browser e2e (`tests/test_e2e.py`) and screenshots need Chromium, ffmpeg and HandBrake.
  Run them if the cloud environment has them; otherwise skip and note it in the PR. The owner
  runs the full e2e on the Mac after step 7.
