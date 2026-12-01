# clipvault frontend

React + Vite + TypeScript (strict) + Tailwind v4 + shadcn/ui, staged here until it moves into
the clipvault repo as `frontend/`. Scaffold and shell only: the three screens are placeholders
that prove the wiring.

## Run

```bash
npm ci
npm run dev        # http://localhost:5173, /api proxied to http://127.0.0.1:8642
```

The backend is clipvault, or today's vidlib: `vidlib <library folder>` serves on 8642 (add
`-b` to not open a browser; `-O`/`-W`/`-n` turn the web page off). Read-only screens work
against it today. Login (`POST /api/login`) only exists after step 2; until then the login
page reports that the server has no login.

Scripts: `dev`, `build` (to `dist/`), `typecheck`, `lint`, `test`, `test:watch`.

The dev proxy rewrites Host (`changeOrigin`) and Origin: the server refuses any foreign Host or
Origin on purpose, so without that every POST from `localhost:5173` would be a 403.

## What is here

- `src/api/client.ts` typed fetch wrapper (JSON writes, `{error}` bodies, 401 -> `/login`);
  `types.ts` hand-written API shapes (to be replaced by `schema.d.ts` from `/openapi.json`
  via openapi-typescript).
- `src/api/events.ts` `useEvents()`: the one `EventSource`, backoff reconnect, writes each
  message into the Query cache (`keys.ts`) so a download row re-renders alone.
- `src/router.tsx` TanStack Router (code-based): `/` -> `/downloads`, `/library` (filters in
  search params), `/review`, `/login`.
- `src/components/app-shell.tsx` bottom nav on phones, side nav from `md`; `theme-toggle.tsx`
  (follows the device, toggle). `src/components/ui/` is shadcn CLI output, untouched.
- Tests: client (401 redirect, JSON writes), events (cache update, backoff, 401 probe), login.

## Left for step 3

Review actions (new/old/both), then Library (filters, sort, grid + tap-and-drag filmstrip,
Duplicates, parts, merge, video dialog), then Downloads (naming form posting to `/api/name`,
bulk paste, pipeline controls, row actions). Generate `schema.d.ts`, swap to openapi-fetch.
Off the Mac, Open becomes Download and Reveal is Mac-only (step 2).

## Notes

- shadcn style is `base-nova` (the CLI's current default, built on Base UI), so composition
  uses a `render` prop where Radix-based shadcn used `asChild`.
- TypeScript is 6.0.x, not 7: typescript-eslint does not yet accept 7.
