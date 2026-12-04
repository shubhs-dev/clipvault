# clipvault UI audit (step 0)

Read-only audit of `frontend/src` on `main`. Files were read with `git archive main frontend/src`, not from the working tree. No code, branch or commit was touched.

- Scope: app components in `frontend/src/components` (not `ui/`) and every file in `frontend/src/routes` (tests excluded).
- `PLAN.md` is not on `main`. It is untracked in this checkout, so it was read from the working tree at `claude-resources/ui-overhaul/PLAN.md`. The rule quoted below is from its **Decisions → Buttons** and **Empty states** entries.
- Line numbers are on `main` at the time of the audit.

## Installed vs missing shadcn components

Installed in `frontend/src/components/ui/`: alert-dialog, alert, badge, button, card, checkbox, collapsible, combobox, dialog, dropdown-menu, field, input-group, input, label, progress, select, separator, sheet, skeleton, sonner, table, tabs, textarea, toggle-group, toggle.

Not installed and named in the plan or this audit: `empty`, `item`, `button-group`, `kbd`, `spinner`, `sidebar`, `drawer`, `hover-card`, `tooltip`, `pagination`, `scroll-area`, `avatar`.

Installed but used by no app file: `tabs`, `table`, `sheet`, `toggle`, `label`, `separator`. Step 1 needs no install for the Tabs pattern, and step 3 has a `table` already.

---

## 1. Custom UI vs shadcn

Each row is a hand-rolled piece, the shadcn component that fits, and whether it is installed. A row marked "already" means the app already uses the shadcn piece there and the entry only notes a gap.

### 1a. Shell, page headers and shared components

| file:line | hand-rolled piece | fits | installed? |
|---|---|---|---|
| components/app-shell.tsx:14-20, 26-53 | nav list: `NAV` array and `NavLinks` built as styled `Link`s | `sidebar` (SidebarMenu / SidebarMenuButton / SidebarMenuSub) | no |
| components/app-shell.tsx:31-38 | nav link classes (hover, active `data-[status=active]`) repeated for side and bottom | `sidebar` menu button; the bottom nav stays custom (plan keeps it) | no |
| components/app-shell.tsx:41-45 | review count `Badge` placed by hand inside the link | `badge` (already); in the sidebar, `SidebarMenuBadge` | badge yes, SidebarMenuBadge no |
| components/app-shell.tsx:63-68 | live/reconnecting dot (`span role=status`, `size-2 rounded-full`) with `title` | no direct fit; a `tooltip` would replace the `title` | tooltip no |
| components/app-shell.tsx:70-72 | library name badge with `title` for the path | `badge` (already); `tooltip` for the path | tooltip no |
| components/app-shell.tsx:91-105 | desktop `aside` with brand, status, nav, footer (`hidden w-56 … md:flex`) | `sidebar` with `variant="inset"`, `collapsible="icon"` (plan step 1) | no |
| components/app-shell.tsx:107-118 | mobile header (`md:hidden`) with brand, status, theme, log out | `sidebar` trigger in the inset header; mobile sheet via `sheet` (installed) | sheet yes, sidebar no |
| components/app-shell.tsx:100, 113 | `ThemeToggle` placed in two different containers | `sidebar` footer | no |
| components/app-shell.tsx:101-103, 114-116 | two icon-only "Log out" `Button`s, one per layout | one `Button` in the sidebar footer (or `dropdown-menu` with the user) | button yes, sidebar no |
| components/app-shell.tsx:124-126 | bottom nav `nav` (`fixed … md:hidden`) | keep custom (plan keeps it); tabs-bar pattern has no shadcn component | n/a |
| components/merge-jobs.tsx:23-27 | `ul divide-y` list of merge rows | `item` (`ItemGroup` / `Item`) | no |
| components/merge-jobs.tsx:34-40 | row title plus `Badge` for the merge state, plus detail line | `item` (ItemContent, ItemTitle, ItemDescription) and `badge` (already) | item no |
| components/nav-activity.tsx:35-42 | `Summary`: progress bar with percent text under a sidebar item | `progress` (already) inside `sidebar` sub-item | progress yes, sidebar no |
| components/nav-activity.tsx:45-53 | bottom-nav percent `Badge` with custom height and position | `badge` (already) | yes |
| components/naming/name-preview.tsx:21-25 | "Saved as" line with inline `code` for the name | the plan's prominent block: `input-group` (read-only input with a copy `button`) | yes |
| components/naming/name-preview.tsx:22 | file name in `<code class="bg-muted rounded px-1.5 py-0.5">` | `input-group` (above) | yes |
| components/naming/name-preview.tsx:28-32 | problem list in red `ul list-disc` | `FieldError` with `errors` (from `field`, already installed) or `alert` | yes |
| components/naming/name-preview.tsx:35-41 | same-as warning | `alert` (already) | yes |
| components/route-error.tsx:15-25 | centred `Card` used as an error page | `empty` (EmptyHeader / EmptyTitle / EmptyDescription / EmptyContent) or `alert` | empty no, alert yes |
| components/confirm-dialog.tsx:51-79 | confirm dialog built on `alert-dialog` | already shadcn | yes |
| components/theme-toggle.tsx:15-31 | `DropdownMenu` theme picker | already shadcn | yes |

### 1b. Naming components (used by Add, Downloads, Library merge, Review)

| file:line | hand-rolled piece | fits | installed? |
|---|---|---|---|
| components/naming/name-fields.tsx:153-190 `PartChip` (`span inline-flex min-h-6 … rounded-md px-2 py-0.5 text-xs`) | name chip with a "new" badge and a "did you mean" link | `badge` (already) with its own colour classes | yes |
| components/naming/name-fields.tsx:182 | `Badge variant="outline"` "new" | already `badge` | yes |
| components/naming/name-fields.tsx:192-198 `Pills` (`div role=group`, flex-wrap) | group of pill buttons (people, collection, fill-ins) | `toggle-group` (`spacing={1}`) for the fill-ins, which are one-of choices | yes |
| components/naming/name-fields.tsx:200-226 `Pill` (`Button rounded-full`, `aria-pressed`) | pill built from `Button` with pressed state faked through variant | `toggle` (aria-pressed built in) for fill-ins; found-name pills stay `button` with role colours | toggle yes |
| components/naming/segment-roles.tsx:45-84 | `ol` of segment rows, each with a `ToggleGroup` | `item` for the row; `toggle-group` already used | item no, toggle-group yes |
| components/naming/suggest-input.tsx:44-80 | `Combobox` for people and collections | already shadcn | yes |

### 1c. Library

| file:line | hand-rolled piece | fits | installed? |
|---|---|---|---|
| routes/library/index.tsx:55 | big `h1` "Library" | slim sticky header with `sidebar` trigger and `separator` (plan step 1) | sidebar no, separator yes |
| routes/library/index.tsx:57-61 | `Card size="sm"` wrapper around `MergeJobs` | `item` inside `alert` or a plain `Card` | item no |
| routes/library/index.tsx:79-81 | count line `p` | keep as text | n/a |
| routes/library/index.tsx:82-84 | "Nothing matches." empty text | `empty` with a "Clear filters" action | no |
| routes/library/index.tsx:103-122 | selection bar: `div role=region` with `border rounded-lg shadow-md` | `button-group` for the actions, count as `badge` | button-group no, badge yes |
| routes/library/index.tsx:87-97 + video-card.tsx:31-39 | grid of hand-rolled cards (`li > button` with `bg-card rounded-lg border p-2`) | `card` (already installed) | yes |
| routes/library/video-card.tsx:62-67 | merge checkbox overlay | already `checkbox` | yes |
| routes/library/video-card.tsx:69-76 | "in review" badge | already `badge` (plan removes the view) | yes |
| routes/library/filters.tsx:61-74 | view switch built on `ToggleGroup` (Outline-style strip) | `tabs` (installed, unused) (plan: views become Tabs) | yes |
| routes/library/filters.tsx:81-92 | "Filters (n)" toggle (`aria-expanded`, `aria-controls`) | `collapsible` (installed, used in bulk-paste) | yes |
| routes/library/filters.tsx:106-177 | show/hide filter panel with `hidden md:block` | `collapsible` on phones (already installed), `drawer` if the owner wants a sheet | drawer no |
| routes/library/filters.tsx:97-104 | "Tagged X" badge with "Clear tag" ghost button | `badge` (already) + `button` | yes |
| routes/library/filters.tsx:163-172 | sort direction icon button | `toggle` (aria-pressed for desc) or keep `button` | yes |
| routes/library/filters.tsx:183-223 | search box (`InputGroup`) | already shadcn | yes |
| routes/library/filters.tsx:227-265 | person and collection pickers (`Combobox`) | already shadcn | yes |
| routes/library/parts-view.tsx:27 | "No videos look like parts of one." | `empty` | no |
| routes/library/parts-view.tsx:31-34 | summary `p` with set counts | keep as text | n/a |
| routes/library/parts-view.tsx:42-97 | section per set: `Card` + `CardHeader` + `CardAction` | already `card`; `badge` already used | yes |
| routes/library/parts-view.tsx:84 | part-label chip over the thumbnail (`bg-background/90 rounded-md px-1.5 py-0.5`) | `badge` (already) | yes |
| routes/library/parts-view.tsx:75-77 | "Part x is missing." `p` | `alert` if it should stand out | yes |
| routes/library/duplicates.tsx:22-30 | set header: `h2`, muted `span` for the reason | `item` or keep | item no |
| routes/library/merge-dialog.tsx:124-166 | ordered parts list: `ol` > `li` rows with a border, checkbox, thumbnail, text and move buttons | `item` (ItemMedia = thumbnail, ItemActions = move buttons) | no |
| routes/library/merge-dialog.tsx:146-165 | up/down move buttons side by side | `button-group` | no |
| routes/library/merge-dialog.tsx:173-177, 212-223 | merge notes list with per-level colours and icons | `alert` per level (`alert` installed) | yes |
| routes/library/merge-dialog.tsx:183-188 | "Merge anyway" with a bare `label` | `field` + `checkbox` (`field` is installed) | yes |
| routes/library/merge-dialog.tsx:226-251 | "Add another video" search with a list of ghost buttons (`+ filename`) | `combobox` (already used elsewhere) or `item` list | yes (combobox), item no |
| routes/library/merge-dialog.tsx:190-205 | footer as a `div flex justify-end` | `DialogFooter` (installed; plan: sticky) | yes |
| routes/library/video-dialog.tsx:110-128 | tag list as outline `xs` buttons | `badge` rendered as a button (`render` prop) | yes |
| routes/library/video-dialog.tsx:73-109 | facts list in a `dl` grid | `item` or `table` (installed) | item no, table yes |
| routes/library/video-dialog.tsx:192-241 | Open / Show in Finder / Download / Move to Trash in a flex row | `button-group` (per plan's button rule) | no |
| routes/library/load-more.tsx:29-31 | "Show more" outline button | `button` (already); pagination not needed (infinite scroll) | yes |
| routes/library/card-grid.tsx:6 | `ul` grid | `ItemGroup` not needed; keep | n/a |
| components/thumbnail.tsx:138-140 | filmstrip scrub marks (`i` bars) | no fit; keep | n/a |
| components/thumbnail.tsx:110-113 | broken-image placeholder (`ImageOff` in a span) | `empty` icon variant (`EmptyMedia`) | no |

### 1d. Downloads

| file:line | hand-rolled piece | fits | installed? |
|---|---|---|---|
| routes/downloads/queue.tsx:47-52 | `h1` "Downloads" with ghost "Clear finished" | slim page header + `tabs` (plan step 2) | no |
| routes/downloads/queue.tsx:91-113 `Group` | a `Card size="sm"` per status with an uppercase `CardTitle` | `tabs` (plan) | yes (tabs) |
| routes/downloads/queue.tsx:102 | "Nothing downloading. Add a link on the Add page." | `empty` | no |
| routes/downloads/queue.tsx:104-108 | `ul divide-y` of download rows | `item` | no |
| routes/downloads/queue.tsx:148-196 `DownloadItem` | row: name, sub line, status badge, progress, stats, error, action buttons (grid of `li`) | `item` (ItemContent, ItemActions) | no |
| routes/downloads/queue.tsx:160-162 | status `Badge` (naming uses `default`, which reads as a primary) | `badge` (already); colour fix | yes |
| routes/downloads/queue.tsx:164 | active-row `Progress` | already `progress` | yes |
| routes/downloads/queue.tsx:165 | stats line with ETA | keep as text | n/a |
| routes/downloads/speed-limit.tsx:62-120 | toolbar: `Field` + `Select` + custom `Input` + "Set" + pace text | `input-group` for the custom field; rest already shadcn | yes |
| routes/downloads/bulk-paste.tsx:35-72 | collapsible card with ghost full-width trigger | `collapsible` (already installed) | yes |

### 1e. Encoding

| file:line | hand-rolled piece | fits | installed? |
|---|---|---|---|
| routes/encoding/index.tsx:12 | `h1` "Encoding" | slim page header + `tabs` (plan step 3: Now / Merges / Results) | no |
| routes/encoding/index.tsx:16-19 | download-only notice in a `p` | `empty` (EmptyDescription) | no |
| routes/encoding/index.tsx:23-32 | "Merges" `Card` with its own title | `tabs` panel | yes (tabs) |
| routes/encoding/pipeline-panel.tsx:63 | "Encoding" title with state `Badge` | `badge` (already) | yes |
| routes/encoding/pipeline-panel.tsx:96-103 | disk-missing `Alert` | already `alert` | yes |
| routes/encoding/pipeline-panel.tsx:104-121 | current file block: name, sub line, `Progress`, stats | `progress` (already) inside `item` | item no |
| routes/encoding/pipeline-panel.tsx:146 | "No recent results." | `empty` | no |
| routes/encoding/pipeline-panel.tsx:148-165 `RecentRow` | list of results (`ul` of `li`: badge, path, time) | `table` (installed; plan step 3: results table with size and saved %) | yes |
| routes/encoding/pipeline-panel.tsx:162 | result `Badge` | `badge` (already) | yes |

### 1f. Review and add

| file:line | hand-rolled piece | fits | installed? |
|---|---|---|---|
| routes/review/index.tsx:12-14 | `h1` "Review" with count badge | slim page header (plan step 1) | no |
| routes/review/index.tsx:25 | "Nothing waiting for review." | `empty` | no |
| routes/review/review-card.tsx:147-185 `Side` | section with an uppercase `h3` label and `dl` of facts | `item` (ItemHeader or ItemContent) or `card` | item no |
| routes/review/review-card.tsx:96-105 `Preview` | `dl` grid of kept / trashed names | `item` or `table` | item no |
| routes/review/review-card.tsx:152 | "Not in the library any more." | `empty` | no |
| routes/review/review-card.tsx:179-181 | "Open in the library" link button | already `button` (link) | yes |
| routes/add/index.tsx:64 | `h1` "Add" | slim page header (plan: Add is the sidebar's primary button) | no |
| routes/downloads/add-form.tsx:196-198 | `CardDescription` for re-add | already `card` | yes |
| routes/downloads/add-form.tsx:261-263 | `SegmentRoles` list | `item` (see 1b) | item no |
| routes/downloads/add-form.tsx:323-345 | "already downloaded" note | `alert` (already) | yes |

### 1g. Login

| file:line | hand-rolled piece | fits | installed? |
|---|---|---|---|
| routes/login.tsx:75-109 | centred card for login | already `card`; `spinner` for "Logging in…" (routes/login.tsx:103) | spinner no |
| routes/login.tsx:101 | error text via `FieldError` | already `field` | yes |

### 1h. Loading text that could use `spinner`

`routes/login.tsx:103` ("Logging in…"), `routes/library/load-more.tsx:30` ("Loading…"), `routes/library/video-dialog.tsx:48` ("Loading…"), `routes/downloads/queue.tsx:133` ("Fetching title…").

### 1i. Tooltips and hovers

`title=` attributes used as tooltips: `components/app-shell.tsx:66, 70`, `routes/library/video-card.tsx:44`, `routes/library/parts-view.tsx:61`, `components/naming/segment-roles.tsx:57`, `routes/library/video-dialog.tsx:120`, `routes/downloads/queue.tsx:156`, `routes/encoding/pipeline-panel.tsx:161`. Candidates: `tooltip` (not installed).

Scroll containers: `routes/library/merge-dialog.tsx:52`, `routes/library/video-dialog.tsx:40`, `routes/review/review-card.tsx:139` use `overflow-y-auto` on dialog bodies. Candidate: `scroll-area` (not installed), optional.

---

## 2. Button inventory

Every `<Button` element in app code (tests excluded). `ConfirmDialog` triggers are listed where they render. The confirm buttons inside `ConfirmDialog` and the `AlertDialogAction`/`AlertDialogCancel` pairs are in the last table.

Key: "Alignment" is where the button sits: **R** right, **L** left, **C** centred, **full** full width (column stretch).

### 2a. Buttons

| # | file:line | label | variant | size | where | alignment |
|---|---|---|---|---|---|---|
| 1 | components/merge-jobs.tsx:45 | Discard the join (ConfirmDialog trigger) | outline | sm | merge row actions | R |
| 2 | components/merge-jobs.tsx:56 | Dismiss | ghost | sm | merge row actions | R |
| 3 | components/theme-toggle.tsx:16 | Theme (icon, dropdown trigger) | ghost | icon | sidebar footer (desktop) / mobile header | L / R |
| 4 | components/app-shell.tsx:101 | Log out (icon) | ghost | icon | desktop sidebar footer | R (`justify-between`) |
| 5 | components/app-shell.tsx:114 | Log out (icon) | ghost | icon | mobile header | R |
| 6 | components/route-error.tsx:23 | Try again | default | default | error card content | L |
| 7 | components/naming/name-fields.tsx:184 | did you mean X? | link | xs | name chip (inline) | L |
| 8 | components/naming/name-fields.tsx:215 | Pill (fill-ins, found names; generic, many instances) | outline / default (pressed) / outline role-coloured | sm | field pill group | L (wrap) |
| 9 | routes/login.tsx:102 | Log in / Logging in… | default | default | form footer | full |
| 10 | routes/library/index.tsx:110 | Merge selected… | default | default | selection bar | R (`ml-auto`) |
| 11 | routes/library/index.tsx:118 | Clear | outline | default | selection bar | R |
| 12 | routes/library/filters.tsx:81 | Filters (n) (phones only) | outline | default | search row | R (after search box) |
| 13 | routes/library/filters.tsx:100 | Clear tag | ghost | xs | tag row | L |
| 14 | routes/library/filters.tsx:163 | sort direction (icon) | outline | icon | sort field | R (after select) |
| 15 | routes/library/parts-view.tsx:89 | Merge… | default | default | set card footer | L |
| 16 | routes/library/parts-view.tsx:92 | Not parts | outline | default | set card footer | L |
| 17 | routes/library/merge-dialog.tsx:146 | move up (icon) | ghost | icon-sm | merge item | R |
| 18 | routes/library/merge-dialog.tsx:156 | move down (icon) | ghost | icon-sm | merge item | R |
| 19 | routes/library/merge-dialog.tsx:191 | Cancel | outline | default | dialog footer | R (left of primary) |
| 20 | routes/library/merge-dialog.tsx:195 | Merge N videos… (ConfirmDialog trigger) | default | default | dialog footer | R |
| 21 | routes/library/merge-dialog.tsx:244 | + filename (search result) | ghost | sm | add-another list | L (full width) |
| 22 | routes/library/duplicates.tsx:50 | Not the same video | outline | sm | set header | L |
| 23 | routes/library/video-dialog.tsx:115 | tag (per tag) | outline | xs | facts, tags | L (wrap) |
| 24 | routes/library/video-dialog.tsx:195 | Open | default | default | action row (local only) | L |
| 25 | routes/library/video-dialog.tsx:202 | Show in Finder | outline | default | action row (local only) | L |
| 26 | routes/library/video-dialog.tsx:212 | Download (`render` anchor) | default | default | action row (not local) | L |
| 27 | routes/library/video-dialog.tsx:224 | Move to Trash (ConfirmDialog trigger) | outline | default | action row | L |
| 28 | routes/library/video-dialog.tsx:269 | Rename (submit) | default | default | rename form, below fields | L |
| 29 | routes/library/load-more.tsx:29 | Show more / Loading… | outline | default | list end | C (`self-center`) |
| 30 | routes/review/review-card.tsx:58 | Keep this one, trash the library's / Put it in the library (ConfirmDialog trigger) | default | default | card footer | L |
| 31 | routes/review/review-card.tsx:74 | Keep the library's, trash this one (ConfirmDialog trigger) | outline | default | card footer | L |
| 32 | routes/review/review-card.tsx:130 | Keep both… (ConfirmDialog trigger) | outline | default | card footer | L |
| 33 | routes/review/review-card.tsx:179 | Open in the library (`render` Link) | link | xs | side section | L |
| 34 | routes/downloads/queue.tsx:49 | Clear finished | ghost | sm | page header | R |
| 35 | routes/downloads/queue.tsx:70 | Move N into library | default | sm | "Waiting" card header action | R |
| 36 | routes/downloads/queue.tsx:170 | Name | default | sm | download row actions | R |
| 37 | routes/downloads/queue.tsx:175 | Cancel | outline | sm | download row actions | R |
| 38 | routes/downloads/queue.tsx:181 | Edit and re-add | outline | sm | download row actions (failed/cancelled) | R |
| 39 | routes/downloads/queue.tsx:184 | Retry | outline | sm | download row actions (failed/cancelled) | R |
| 40 | routes/downloads/queue.tsx:190 | Remove | ghost | sm | download row actions (not active) | R |
| 41 | routes/downloads/speed-limit.tsx:106 | Set | default | sm | speed-limit custom field | L |
| 42 | routes/downloads/bulk-paste.tsx:39 | Paste many links (CollapsibleTrigger) | ghost | default | card top, full width | full (`justify-between`) |
| 43 | routes/downloads/bulk-paste.tsx:66 | Fetch titles | secondary | default | bulk form | L (`self-start`) |
| 44 | routes/downloads/add-form.tsx:200 | Stop naming / Clear | ghost | sm | card header action | R |
| 45 | routes/downloads/add-form.tsx:271 | Save and queue / Add to queue | default | default | form footer | L |
| 46 | routes/downloads/add-form.tsx:275 | Download anyway | ghost | default | form footer (only when incomplete) | L |
| 47 | routes/encoding/pipeline-panel.tsx:67 | Pause | outline | sm | pipeline card header action | R |
| 48 | routes/encoding/pipeline-panel.tsx:73 | Stop now (ConfirmDialog trigger) | outline | sm | pipeline card header action | R |
| 49 | routes/encoding/pipeline-panel.tsx:89 | Resume | default | sm | pipeline card header action (when paused) | R |
| 50 | routes/encoding/pipeline-panel.tsx:138 | Clear | ghost | sm | recent results card header action | R |

Buttons inside `ConfirmDialog` and other dialogs (rendered through `AlertDialogFooter`, right-aligned, Cancel left of the action):

| file:line | label | variant | where |
|---|---|---|---|
| components/confirm-dialog.tsx:69 | Cancel (`AlertDialogCancel`) | outline (shadcn default) | confirm footer, left |
| components/confirm-dialog.tsx:70-76 | confirm label (`AlertDialogAction`) | `destructive` when `destructive`, else `default` | confirm footer, right |
| routes/add/index.tsx:110-111 | Keep the form / Replace | outline / default | replace dialog footer |
| routes/downloads/add-form.tsx:304-305 | Cancel / Add anyway | outline / default | duplicate dialog footer |

Note: `components/confirm-dialog.tsx` makes the confirm action destructive only when the caller says so. Destructive confirms: `merge-jobs.tsx:48` (Discard), `video-dialog.tsx:231` (Trash), `pipeline-panel.tsx:77` (Stop now), `review-card.tsx:81` (Trash this one). `review-card.tsx:66` sets `destructive={copy !== null}` on the first decision, so that confirm turns red only when a library copy will be trashed.

### 2b. Inconsistencies against the plan's button rule

The rule (PLAN.md, Decisions → Buttons): one `default` per surface for the main action; `outline` secondary; `ghost` tertiary and toolbar; `destructive` only inside the confirm of a destructive action, with the trigger as `outline` plus a red icon (or a `destructive` menu item). Dialog actions go in `DialogFooter`, right-aligned, Cancel left of the primary. Page and tab actions go right in the header or tab toolbar. Row actions: at most one visible; the rest in a `⋯` `DropdownMenu`. Sizes: `sm` in rows and toolbars, `default` in forms and dialogs. Icons on the left.

**A. Destructive triggers do not follow the trigger rule.**
- `routes/review/review-card.tsx:58` is a `default` (primary) trigger for "Keep this one, trash the library's". That is a destructive decision shown as the primary action. Expected: `outline` with a red icon, and the confirm stays red.
- The outline destructive triggers have no red icon: `components/merge-jobs.tsx:45` (Discard the join), `routes/library/video-dialog.tsx:224` (Move to Trash; it has a `Trash2` icon, but not red), `routes/encoding/pipeline-panel.tsx:73` (Stop now), `routes/review/review-card.tsx:74` (Keep the library's, trash this one).

**B. More than one `default` on a surface.**
- `routes/library/video-dialog.tsx`: `Open` (195), `Download` (212) and `Rename` (269) are all `default`. Open and Download are alternatives, so the dialog shows two primaries at once (Open/Download and Rename).
- `routes/downloads/add-form.tsx`: the "Add to queue" primary (271) sits next to a `ghost` "Download anyway" (275). This follows the rule.
- `routes/review/review-card.tsx`: three decisions per card. The first is `default`, the others `outline`. Consistent with the rule, but see A.

**C. Secondary and ghost use that does not match the four-variant rule.**
- `routes/downloads/bulk-paste.tsx:66` is the form's submit as `secondary`, with no `default` on that surface. Expected: `default` (it is the main action of the form).
- `routes/downloads/bulk-paste.tsx:39` is a `ghost` full-width disclosure trigger. Fine as a disclosure, but it is styled as a toolbar.

**D. Alignment is mixed.**
- Dialog footers: `merge-dialog.tsx:190` is a hand-rolled `div flex justify-end`, not `DialogFooter`, and it is not sticky. The plan wants `DialogFooter` sticky. `video-dialog.tsx` has no footer at all: its actions sit in the body's action row (192-241), left-aligned.
- Card footers and forms are left-aligned: `parts-view.tsx:88` (Merge… and Not parts), `review-card.tsx:56` (CardFooter), `add-form.tsx:270` (submit and Download anyway), `video-dialog.tsx:192` (action row), `speed-limit.tsx:63` (set).
- Right-aligned: row actions (`queue.tsx:168`, `merge-jobs.tsx:42`), header actions (`queue.tsx:49`, `pipeline-panel.tsx:65`, `add-form.tsx:199`), the selection bar's Merge (`library/index.tsx:112`).
- Judgement: the rule only pins dialogs and headers. For forms and cards the plan is silent. Pick one before step 7.

**E. Row actions over the limit.**
- `routes/downloads/queue.tsx:168-194` shows up to three visible buttons per row for failed or cancelled downloads (`Edit and re-add`, `Retry`, `Remove`). For active rows it shows `Cancel`. The rule allows one; the rest go in a `⋯` `DropdownMenu`.
- `components/merge-jobs.tsx:42-59` shows `Discard the join` and `Dismiss` side by side.
- `routes/library/merge-dialog.tsx:146-165` shows two icon-only move buttons per item. A `button-group` or a menu would fit.

**F. Sizes.**
- `routes/library/filters.tsx:81` ("Filters") and `routes/library/index.tsx:110, 118` (selection bar) are `default` in toolbars. Rule: `sm` in toolbars.
- `routes/library/parts-view.tsx:89, 92` are `default` in a card footer, which is neither a form nor a dialog. Judgement, as in D.
- `routes/library/video-dialog.tsx:195-212` are `default` in a dialog body (fine by the rule), but see B.

**G. Icons on the right.**
- `routes/library/filters.tsx:91` ("Filters" with a `ChevronDown` after the label). Rule: icons on the left. The chevron is a state indicator, so it may stay; flag for the owner.
- `routes/downloads/bulk-paste.tsx:41` (disclosure chevron after the label). Same note.

**H. Label conventions are mixed.**
- Ellipsis (`…`) marks "opens a dialog for more input": `Merge…` (parts-view:89), `Merge selected…` (index:116), `Merge N videos…` (merge-dialog:195), `Keep both…` (review-card:132). Without it: `Merge` is not used, but `Discard the join` (merge-jobs:45), `Stop now` (pipeline-panel:73), `Move to Trash` (video-dialog:224) and `Keep the library's, trash this one` (review-card:74) all open a confirm dialog and carry no `…`.
- "Dismiss" (merge-jobs:56), "Not parts" (parts-view:92), "Not the same video" (duplicates:50), "Remove" (queue:190) and "Clear" (several) mean different things. Settle the vocabulary before step 7.
- `Clear` (`index.tsx:118`), `Clear` (`add-form.tsx:201`), `Clear` (`pipeline-panel.tsx:138`), `Clear finished` (`queue.tsx:49`), `Clear tag` (`filters.tsx:100`): five uses of "Clear" with different scopes.

**I. Icon-only buttons.** `theme-toggle.tsx:16`, `app-shell.tsx:101, 114`, `filters.tsx:163`, `merge-dialog.tsx:146, 156` have `aria-label`s. Fine. The two "Log out" buttons are a duplicate, both in `app-shell.tsx`, one visible at each breakpoint.

---

## 3. Empty states

Every "nothing here" text on `main`, with file:line. The plan wants each one as a shadcn `Empty` (plan: "Empty states").

### 3a. Empty-state text

| file:line | text | context | current treatment | plan |
|---|---|---|---|---|
| routes/library/index.tsx:83 | "Nothing matches." | library, no videos for the filters | `p` muted | `empty` with a "Clear filters" action (plan) |
| routes/library/parts-view.tsx:27 | "No videos look like parts of one." | library, Parts view | `p` muted | `empty` |
| routes/library/filters.tsx:252 | "No {person\|collection} matches" | `ComboboxEmpty` inside person and collection pickers | shadcn `ComboboxEmpty` | keep (already shadcn) |
| routes/downloads/queue.tsx:59 (rendered at queue.tsx:102) | "Nothing downloading. Add a link on the Add page." | Downloads, In progress group, empty | `p` muted in a `Card` | `empty` in the In progress tab |
| routes/encoding/index.tsx:16-19 | "Nothing is encoded in download-only mode: downloads wait in their folder until they're moved into the library." | Encoding page in download-only mode | `p` muted | `empty` (mode notice) |
| routes/encoding/pipeline-panel.tsx:146 | "No recent results." | Encoding, Results | `p` muted | `empty` (Results tab) |
| routes/review/index.tsx:25 | "Nothing waiting for review." | Review page | `p` muted | `empty` |
| routes/review/review-card.tsx:152 | "Not in the library any more." | review side when the library copy is gone | `p` muted in `section` | `empty` (or `alert`) |

### 3b. Silent empty states (no text, plan should give them text)

- `routes/downloads/queue.tsx:92` returns `null` for empty groups (Needs a name, Waiting, Failed, Finished). The plan hides these tabs while empty (Needs a name and Waiting); Failed and Done would need text in their tabs.
- `components/merge-jobs.tsx:21` returns `null` when there are no merges (Library and Encoding).
- `routes/library/duplicates.tsx:18-37` renders nothing when there are no duplicate sets. The Library page's "Nothing matches." (index.tsx:83) covers it only when there are no videos at all.
- `routes/encoding/pipeline-panel.tsx:104-121` shows nothing when no file is encoding. The state badge and `nextLine` (line 41, returns `''` otherwise) are the only text.
- `routes/library/merge-dialog.tsx:226-251` (the "Add another video" search) shows nothing until a search is typed, and then nothing when there are no matches.
- `components/nav-activity.tsx:12, 24` return `null` while idle (sidebar summary). Intended by its comment, so keep.

### 3c. Empty-value placeholders

These are text in an empty input or field, not an empty state. Listed for completeness.

- `routes/downloads/queue.tsx:134` "Named after the video's own title" (download row name)
- `routes/downloads/add-form.tsx:268` "Named after the video's own title" (NamePreview)
- `routes/library/merge-dialog.tsx:181` "Name the joined video" (NamePreview)
- `routes/library/video-dialog.tsx:262` "Fill in at least one field" (NamePreview)
- `routes/review/review-card.tsx:141` "Fill in at least one field" (NamePreview)
- `routes/downloads/queue.tsx:133` "Fetching title…" (download row name while fetching)

### 3d. Summary for step 1 and step 7

- Six "nothing here" paragraphs use the same classes (`text-muted-foreground text-sm`): library:83, parts-view:27, pipeline-panel:146, review/index:25, review-card:152, queue:102. Replacing them with `empty` is a mechanical change.
- Five places render nothing at all (section 3b). The plan's tabs should give each tab its own `empty`.
- The `Empty` component is not installed; step 1 installs it (`npx shadcn@latest add empty`).

---

## Notes on method

- The repo's checkout was on `main` with an empty `git status` when the audit ran. The audit read `main` through `git archive`, so it does not depend on the checkout.
- `frontend/src/components/ui/` was used only to list what is installed. Its contents were not audited.
- Counts: 50 `<Button` sites in app code (plus 4 confirm-dialog pairs). 34 app components and routes read. Empty-state text: 8 real empty states, 6 silent, 6 placeholders.
