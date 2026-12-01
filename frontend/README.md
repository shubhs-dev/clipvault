# clipvault frontend

React 19 + Vite + TypeScript (strict) + Tailwind v4 + shadcn/ui (`base-nova`, Base UI),
TanStack Query and Router. It is being rebuilt from the page clipvault serves today
(`src/clipvault/data/web/`); the backend doesn't serve this app yet (step 3c of the plan).
The rules for this folder are in the repo's `AGENTS.md` ("Frontend").

## Run

```bash
npm ci
npm run dev        # http://localhost:5173, /api proxied to http://127.0.0.1:8642
```

The backend is a clipvault on 8642. Develop against a fake library, never the real one:

```bash
uv run scripts/dev-library ~/tmp/clipvault-dev      # from the repo root; -f/--fresh remakes it
```

It makes ffmpeg clips with realistic names in a few collection folders (a duplicate pair, a
picture match under another name, a two-part set, a badly named clip, a Review item, a new
file in the root for the pipeline), downloads in every finished state, a fake `yt-dlp` (titles
and downloads without the network; a link with `fail` fails, `slow` takes a minute), and a
throwaway `CLIPVAULT_CONFIG_DIR` with a password. It prints the command that starts
clipvault on it (`clipvault -b <library>` with that config folder and the fake `yt-dlp` on
`PATH`), the password, and links whose titles exercise the naming form. The dev proxy rewrites Host
(`changeOrigin`) and Origin: the server refuses any foreign Host or Origin on purpose, so
without that every POST from `localhost:5173` would be a 403.

## Scripts

|Script|Does|
|---|---|
|`dev`, `build`, `preview`|Vite|
|`typecheck`, `lint`, `test`, `test:watch`|tsc, ESLint, Vitest; all must pass before a merge|
|`api`|regenerates `src/api/schema.d.ts` from the backend's OpenAPI description, with no server running (`../scripts/openapi.py` builds the FastAPI app and dumps `app.openapi()`)|
|`check-api`|fails when the committed `schema.d.ts` is stale; run it locally before merging (not in CI)|

`schema.d.ts` is generated and committed: after changing `src/clipvault/schemas.py` or a
route, run `npm run api` and commit the result with the backend change.
`--default-non-nullable false` keeps request fields that have a server-side default optional.
openapi-typescript declares a TypeScript 5 peer; `overrides` in `package.json` lets it use
the project's TypeScript 6.

## What is here

- `src/api/client.ts`: openapi-fetch over `schema.d.ts`, `unwrap()` (the data, or an
  `ApiError` with the server's `{error}` message and a 429's `Retry-After`), a 401 middleware
  that ends the session (except from `/api/login`, where 401 means "wrong password"), image
  URLs by video id. `endpoints.ts` names every call; `models.ts` gives the generated types
  short names.
- `src/api/events.ts` `useEvents()`: the one `EventSource`, backoff reconnect, writes each
  message into the Query cache (`keys.ts`) so a download row re-renders alone. When the
  stream drops it asks `/api/me` whether the session ended.
- `src/router.tsx`: TanStack Router (code-based). A pathless `_app` layout route checks
  `/api/me` (cached) before every page and holds the shell; `/login` redirects away when
  already logged in. `/` -> `/downloads`, `/library` (filters in search params), `/review`.
- `src/lib/query-client.ts`: a failed mutation shows the server's message as a toast unless
  it sets `meta: { quiet: true }` (forms that show their own error).
- `src/lib/session.ts` `endSession()`: Log out and a 401 both clear the cache and go to the login.
- `src/components/app-shell.tsx`: bottom nav on phones, side nav from `md`; theme toggle
  (follows the device) and Log out. `src/components/ui/` is shadcn CLI output, untouched.
- `src/routes/downloads/`: the Downloads screen. `add-form.tsx` (link, page title, segment
  roles, People / Title / Collection; answers from `/api/name` and `/api/name/fields` are
  queries keyed by what was asked, so a superseded answer is never shown as current; the form
  is remounted by key to start empty or to name a bulk-pasted row), `bulk-paste.tsx`,
  `queue.tsx` (groups by id from the live state; each row reads its own cache entry, so its
  buttons stay the same elements across updates), `pipeline-panel.tsx`, `overview.tsx`
  (downloads and encoding bars, the tab title), `state.ts` (grouping, batch percent).
- Shared, for every screen:
  - `components/naming/`: `NameFields` (People / Title / Collection with library
    autocomplete, the server's match chips, known-name pills applied only while the title is
    the one they were worked out on, fill-ins), `NamePreview` (stem, problems, `same_as`),
    `SegmentRoles`, `SuggestInput`. The rename and merge forms reuse `NameFields` +
    `NamePreview` with `/api/name/fields`.
  - `components/confirm-dialog.tsx`: "preview, then confirm" for anything that changes files;
    stays open with the error if the action fails.
  - `components/thumbnail.tsx`: thumbnail + filmstrip (hover plays and scrubs with a mouse;
    press and drag sideways on touch). `filmstrip.ts` holds the frame count (the server's
    `STRIP_FRAMES`, 12).
  - Toasts: a failed mutation toasts the server's message (see `lib/query-client.ts`).
  - `components/route-error.tsx`: what a page shows when it couldn't load ("Can't reach
    clipvault" when the login check got no answer), with Try again.
- Tests (`*.test.ts(x)`, Vitest + Testing Library): `src/test/render.tsx` has
  `renderWithClient` and `stubApi` (a fetch stub keyed by `"METHOD /path"`).
