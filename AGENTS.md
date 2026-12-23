# clipvault

The owner's video library app: download videos from a web page, encode new ones to 1080p with
HandBrake, tag and sort them, and browse, rename, review and merge them. One long-running
Python process (`clipvault <library>`) on the owner's Mac, next to a library on an external
disk. It began as `vidlib` inside [toolbox](https://github.com/shubhs-dev/toolbox) and depends
on that package. Tests are pytest, in `tests/`.

> Changing the pipeline, database, downloads, web page, naming, parts, library or review
> screens or locks? Load the **`clipvault`** skill
> (`.agents/skills/clipvault/`).

## Commands

```bash
uv sync --locked                                     # the project's .venv, from uv.lock
uv run python -m clipvault.cli --help                # run from source
uv run ruff check src tests                          # all three must pass before a merge
uv run pyright
uv run pytest                                        # in parallel, a worker per core (pytest-xdist)
(cd frontend && pnpm install && pnpm run build)      # the web app, into src/clipvault/data/app/ (git-ignored)
uv tool install --managed-python -e .                # install `clipvault` on PATH; --reinstall after pyproject.toml changes
```

The server serves the built app from `src/clipvault/data/app/`. An editable install from a
checkout has none until `pnpm run build`; until then `/` answers 503 with that instruction (and
the terminal warns), while the API works. The server tests don't need the build: they point
`server.app_dir` at a stand-in (`built_app` fixture).

Integration tests need `ffmpeg` and `HandBrakeCLI` (`brew install ffmpeg handbrake`); without
them those tests skip. `tests/test_e2e.py` drives the built app in a real browser against a real
clipvault on a dev library (log in, add a download, rename, decide a Review item); it skips
unless the app is built and it is run with `uv run --with playwright pytest tests/test_e2e.py`
(`CHROMIUM_PATH` picks the browser). Run it locally before merging a frontend or server change;
CI doesn't.

## Toolbox dependency

`pyproject.toml` depends on `shubhs-toolbox` from git, pinned to a toolbox release tag (`v0.2.0`), and `uv.lock`
records it. clipvault imports `toolboxcli._common.*` (console, trash, tooling, handbrake,
ffprobe, progress, humanize, pathsafe, confirm) and runs `python -m toolboxcli.concatvid.cli`
for merges, using `toolboxcli.concatvid.core` for the merge screen's checks. Toolbox's
HandBrake presets live in its package data.

- **Bump the pin** on purpose, in a PR: change the tag in `pyproject.toml`'s
  `shubhs-toolbox @ git+https://github.com/shubhs-dev/toolbox@<tag>` line, then
  `uv lock --upgrade-package shubhs-toolbox`, then run all three checks. A breaking change to
  those modules in toolbox needs the bump in the same sitting.
- **Develop against a local toolbox** without touching `pyproject.toml` or the lock: a
  `[tool.uv.sources]` path entry would put `../toolbox` into the committed `uv.lock`, which then
  fails for anyone without that sibling checkout. Overlay it per command instead:

  ```bash
  uv run --with-editable ../toolbox pytest     # or python -m clipvault.cli ...
  ```

  `uv tool install -e .` installs the pinned toolbox; toolbox's own commands aren't exposed by it
  (uv links only the main package's entry points), so it doesn't clash with a toolbox install.

## Releases

The server Mac installs releases and never builds. `pyproject.toml`'s `version` is the one
source of the version (`clipvault -V` reads the installed metadata).

1. PR that bumps `version` (`uv version X.Y.Z`, which also updates `uv.lock`), merged to `main`.
2. The merge starts `.github/workflows/release.yml`: when `vX.Y.Z` has no release yet, it builds
   the app (`pnpm install --frozen-lockfile && pnpm run build` into the package), runs
   `uv build`, checks the wheel holds `clipvault/data/app/index.html`, and creates the GitHub
   release and the `vX.Y.Z` tag on the merge commit, with the wheel and sdist. Don't tag by
   hand. ⚠️ The workflow creates the tag because a tag pushed with a workflow's token starts no
   other workflow. A hand-pushed `vX.Y.Z` tag still releases, and fails if it doesn't equal the
   version.
3. On the server Mac: `clipvault -u`, then restart clipvault in its terminal. Rolling back is
   `clipvault -u X.Y.Z`.

`clipvault -u [VERSION]` (`update.py`) asks the releases API (no token; the repo is public),
takes the release's `.whl` and runs `uv tool install --managed-python --force <wheel URL>`.
`-U` is already `--unnamed`, hence the lowercase flag. ⚠️ `uv tool install` from a wheel ignores
`uv.lock`, so the toolbox dependency is pinned by tag in `pyproject.toml` itself (see above).

## CI

`.github/workflows/ci.yml`: one macOS job (where it runs) on pushes to `main` and on
Dependabot's PRs, never on other PRs, since nothing waits for it: `uv sync --locked`, ruff,
pyright, pytest, with ffmpeg and HandBrakeCLI from Homebrew, then the frontend's typecheck, lint,
format check, Vitest and build. `release.yml` runs on merges to `main` that change `pyproject.toml`, and on
version tags. No Windows or Linux runners. Never skip or disable a test to get green.

- Dependabot (`.github/dependabot.yml`) opens one grouped PR a month for each ecosystem
  (`github-actions`, `uv`, and `npm` in `frontend/`, which covers pnpm) with its minor and patch
  updates, after a 7-day cooldown; security updates come at once. It ignores `shubhs-toolbox`,
  whose pin is bumped by hand (see above). CI's `merge-dependabot` job merges a minor or patch PR
  once `check` passes; major updates wait for the owner. ⚠️ It merges with `GITHUB_TOKEN`, so no
  workflow starts on `main` for the merge: the next push runs CI there.

- ruff is a linter only. ⚠️ No `ruff format`: it would explode the paired argument layout
  (`"-o", template,` on one line) that keeps subprocess command lists readable. The rule set is
  correctness-focused (`E W F B I UP PLE`); add no complexity/style families without a reason.
- `requires-python` is `>=3.11`, the oldest Python still in support; uv installs its own newer one.

## Types

pyright is **basic** over `src/` and **strict** for `core.py`, `naming.py`, `parts.py`, `pacing.py`, `lanes.py` and `ytdlp_options.py` (the
I/O-free parsing and decision logic), `store.py` (where a library's data lives: small, and a
wrong answer there splits a library's history) and `reconcile.py` (which copy of the database to
trust: a wrong answer overwrites work). `pythonVersion = "3.11"`, so a stdlib call newer than 3.11
is flagged. Annotate ffprobe/JSON payloads `dict[str, Any]`, not bare `dict`. When pyright can't
see an invariant, narrow with an `assert` that states it, never `# type: ignore`. toolbox ships
no `py.typed`, so `naming.py` (the one strict module importing it) opts out of
`reportMissingTypeStubs` with a file comment.

## Tests

- `tests/fixtures/vidlib_titles.json` and `vidlib_parts.json` are real-world inputs → expected
  results for `naming` and `parts` (the file names keep their history). A new pattern gets a
  fixture row, not reasoning about the regexes in isolation. Fixtures pin current behaviour: a
  wrong-looking row is a bug to fix in the code (then the row), never a row to delete.
- Download tests that care about speed use the shared fake in `tests/fake_ytdlp.py` (the
  `rate_ytdlp` fixture): it downloads at a speed set in the URL, honours the `--limit-rate` /
  `--max-download-limit` it's started with, resumes a `.part`, and logs each start.
- `tests/test_integration.py` runs the real command as a subprocess on throwaway folders
  (`run_cli`, `make_video`, `clip`, `sandbox_env` in `conftest.py`): videos are generated with
  ffmpeg, each test has a Trash of its own (`tests/own_trash`; a changed `HOME` doesn't move macOS's), and a missing binary
  skips the test via `needs()`. Downloads use a fake `yt-dlp` (POSIX only), never the network.
- Don't touch a real library in tests or by hand: it is on the owner's server Mac, on an
  external disk. Nor the real config folder (`~/Library/Application Support/clipvault`): an
  autouse fixture points `CLIPVAULT_CONFIG_DIR`, and `CLIPVAULT_DATA_DIR` (databases kept on the
  Mac), into each test's tmp dir.

## Package layout

```
src/clipvault/
├── cli.py         # argparse, the pipeline loop, queries; main() is the entry point
├── core.py        # filename parsing, tags, encoder choice, duplicate verdicts, disk levels (strict, no I/O)
├── db.py          # the library database, schema migrations
├── store.py       # where a library's database, lock, cache and Mac download folder live: its disk, or the Mac (strict)
├── reconcile.py   # which copy of a Mac-mode library's database to trust: the disk's backup or the Mac's (strict)
├── backup.py      # backing a Mac-mode library up to its disk, restoring, settling a conflict, switching disk ↔ Mac live
├── away.py        # encoding downloads in the Mac download folder while the disk is away: the Mac-side decisions
├── naming.py      # page title → People - Title - Collection (strict)
├── parts.py       # finding videos that are parts of one (strict)
├── fetcher.py     # yt-dlp + aria2c jobs
├── ytdlp_options.py  # the owner's own yt-dlp options per site: reading them, and what is refused (strict)
├── downloads.py   # the download queue, move_file, where a download goes while the disk is away
├── pacing.py      # how many downloads at once: adapts to their total speed, or a speed cap fixes it
├── lanes.py       # one download lane per site: per-site speed and class, which download starts next (strict)
├── index.py       # thumbnails, filmstrips, content fingerprints; the background Indexer
├── library.py     # the Library and Review tabs' backend
├── pending.py     # library edits waiting for the disk: what a new edit may drop, and how that's confirmed
├── server.py      # FastAPI + uvicorn (in a thread) + Server-Sent Events on 127.0.0.1
├── schemas.py     # the API's answers as Pydantic models (/openapi.json)
├── config.py      # the config folder (~/Library/Application Support/clipvault): password hash, hosts, speed cap
├── auth.py        # the web page's login: sessions, the wait after wrong passwords
├── update.py      # -u/--update: install a release's wheel with uv
├── status.py      # PipelineStatus, KeepAwake, merge queue, DiskMeter
├── instance.py    # LibraryLock
└── data/app/      # the built web app (pnpm run build; git-ignored, in the wheel; package data)
```

Package data is declared in `[tool.setuptools.package-data]` and read with
`importlib.resources.files(...)`; ⚠️ never `Path(__file__)`-relative, which points into
site-packages once installed.

## Frontend (`frontend/`)

React 19 + Vite + TypeScript + Tailwind v4 + shadcn/ui (`base-rhea` style, zinc + indigo theme, Base UI), TanStack
Query and Router. `pnpm run build` writes the app into `src/clipvault/data/app/`, which the server
serves at `/`. `pnpm run dev` proxies `/api` to a local clipvault on 8642; `pnpm run typecheck`,
`lint`, `format:check`, `test`, `build` and `check-api` must pass before merging, plus
`tests/test_e2e.py` after a change that touches screens or the server. `frontend/README.md` has
the rest.

- Lint is oxlint (`.oxlintrc.json`: ESLint's recommended, typescript-eslint's recommended, React's
  hooks and React Compiler rules, `only-export-components`), formatting is oxfmt
  (`.oxfmtrc.json`: no semicolons, single quotes, width 120; `pnpm run format` writes it). No
  ESLint or Prettier. oxfmt skips the generated `src/components/ui/` and `schema.d.ts`, and
  Markdown, whose tables stay compact. Suppress a rule with `// oxlint-disable-next-line <rule>`
  and a reason.

- The API types are generated: `src/api/schema.d.ts` comes from the backend's OpenAPI
  description (`pnpm run api`, no server needed; `scripts/openapi.py`). A change to
  `schemas.py` or a route regenerates it in the same PR; `pnpm run check-api` (local, not CI)
  fails when it is stale. Calls go through openapi-fetch (`src/api/endpoints.ts`).
- Develop and check screens against `uv run scripts/dev-library FOLDER`: a fake library with
  every case the screens show, a fake `yt-dlp` and a throwaway config folder with a password;
  it prints how to start clipvault on it. Check every screen at 375 px wide and on desktop.
- pnpm, never npm: `packageManager` in `package.json` pins its version (`corepack enable`
  provides it; CI's `pnpm/action-setup` reads it), and one-off tools run with `pnpm dlx`, not
  `npx`. Settings live in `pnpm-workspace.yaml`: the TypeScript catalog entry and any
  `allowBuilds`. ⚠️ openapi-typescript (`pnpm run api`) drives TypeScript's compiler API, which
  TypeScript 7.0 doesn't have: `.pnpmfile.cjs` gives it a TypeScript 6 of its own in place of its
  peer (which would resolve to the project's 7). CI doesn't run `check-api`, so a break there
  shows only locally. Drop the hook once openapi-typescript runs on the project's TypeScript. ⚠️ pnpm runs no dependency's install script unless `allowBuilds` names it;
  none needs one (Vite bundles with rolldown, not esbuild).

Rules (shadcn was misused in an earlier project):

- Latest versions, checked with `pnpm view` when installing.
- shadcn only through its CLI (`pnpm dlx shadcn@latest add …`); never the old `shadcn-ui` package or
  hand-copied components. `src/components/ui/*` stays as generated; app components compose them.
- Theme only through shadcn's CSS variables (`bg-background`, `text-muted-foreground`, …); no
  hard-coded colours. Dark mode is the `.dark` class (next-themes).
- Base UI's `render` prop (`<Button render={<Link … />}>`), not Radix's `asChild`; no
  `<a><button>` nesting. Every Dialog/Sheet has a title. Toasts with `sonner`. Forms with `Field`
  + react-hook-form `Controller` + zod.
- React 19 idioms: no `React.FC`/`defaultProps`/`forwardRef` in app code; no `useEffect` for data
  fetching (TanStack Query); StrictMode on.
- The page holds no naming logic: it asks the server (`/api/name`).
- A list that can realistically grow long is collapsed (`CollapsibleList`: first 5, "Show all",
  a filter from 10) unless it is its page's whole content, which pages or tabs.
- Routes are lazy chunks (`router.tsx`, `lazyRouteComponent`) and `vite.config.ts` splits the
  shared libraries (react, base-ui, tanstack) so no chunk passes Vite's 500 kB warning.

## Git workflow

Standing permission from the repo owner, no need to ask each time:

- Finished change → commit on a feature branch (never on `main`), push, open a PR. Push over SSH
  through the host alias: `git@shubh.github.com:shubhs-dev/clipvault.git`; commit as
  `55213088+shubhs-dev@users.noreply.github.com`.
- Review the PR's diff yourself: correctness, these docs' conventions, `--help` accuracy.
  Push fixes to the same branch.
- Keep the loop short: it's a personal project and a release should be minutes away. While
  working, run only the tests for what changed (`pytest tests/test_x.py -k …`, `vitest run
  <file>`); run the full checks once, at the end; `tests/test_e2e.py` once when screens or the
  server changed. Don't re-run a green suite.
- Merge as soon as the review is clean and ruff, pyright and pytest pass **locally**; don't wait
  for CI. CI on `main` is the safety net: if it goes red, fix forward with a new PR straight away.
- Don't merge with an unresolved problem, or with something unverified that matters for safety
  (a change that could delete or overwrite library files): report it and leave the PR open.
- `gh` must use the personal account: `GH_TOKEN=$(gh auth token -u shubhs-dev) gh ...`.
- Commit messages: a short subject, plus a brief body only when the why isn't obvious.

## Writing these docs (this file and `.agents/skills/clipvault/`)

- Current facts only: no change narration ("now", "no longer", "used to", "previously").
- Code wins: verify claims, recount numbers, treat absolutes ("only", "every", "never") as suspect.
- Keep the *why* behind decisions; drop sentences that only restate the code. Tables in
  compact `|a|b|` form for structured facts; ⚠️ marks traps.
- Never renumber `reference/gotchas.md` sections: other docs cite them as `§N`. Add new ones at the end.
- Docs change in the same PR as the code they describe. `CLAUDE.md` is only `@AGENTS.md`.
