// The typed API client: openapi-fetch over `schema.d.ts`, which `pnpm run api` generates from
// the backend's /openapi.json (`pnpm run check-api` fails when it is stale).
//
// Rules the server enforces that shape this file:
//  - every POST takes a JSON body (a cross-site form POST must not work), so writes with
//    nothing to say send `{}`;
//  - errors come back as `{"error": "..."}` with a non-2xx status;
//  - a 401 means the session ended (logged out elsewhere, expired, new password): go to the
//    login. Except from /api/login itself, where a 401 is the answer "wrong password".

import createClient, { type Middleware } from 'openapi-fetch'
import type { components, paths } from './schema'

type PendingEdit = components['schemas']['PendingEdit']

export class ApiError extends Error {
  readonly status: number
  /** Seconds, from a 429's `Retry-After`. */
  readonly retryAfter: number | undefined
  /** The pending edits the request would drop: send it again with their ids in `drop`. */
  readonly pending: PendingEdit[] | undefined
  constructor(status: number, message: string, retryAfter?: number, pending?: PendingEdit[]) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.retryAfter = retryAfter
    this.pending = pending
  }
}

type UnauthorizedHandler = () => void

let onUnauthorized: UnauthorizedHandler = () => {
  window.location.assign('/login')
}

/** The router installs a handler that navigates to /login without a page reload. */
export function setUnauthorizedHandler(handler: UnauthorizedHandler): void {
  onUnauthorized = handler
}

export function handleUnauthorized(): void {
  onUnauthorized()
}

const sessionEnded: Middleware = {
  onResponse({ request, response }) {
    if (response.status === 401 && new URL(request.url).pathname !== '/api/login') onUnauthorized()
  },
}

export const client = createClient<paths>({
  // openapi-fetch builds a Request, which needs an absolute URL outside a browser (tests).
  baseUrl: globalThis.location?.origin ?? '',
  credentials: 'same-origin',
  // Looked up per call, so a test's stubbed fetch is the one used.
  fetch: (request) => globalThis.fetch(request),
})
client.use(sessionEnded)

interface Answer<T> {
  data?: T
  error?: unknown
  response: Response
}

function errorMessage(error: unknown, response: Response): string {
  if (typeof error === 'object' && error !== null && 'error' in error && typeof error.error === 'string') {
    return error.error
  }
  return `${response.status} ${response.statusText}`.trim()
}

function pendingOf(error: unknown): PendingEdit[] | undefined {
  const pending = (error as components['schemas']['ErrorOut'] | undefined)?.pending
  return pending?.length ? pending : undefined
}

/** The answer's data, or an ApiError carrying the server's `error` message. */
export async function unwrap<T>(call: Promise<Answer<T>>): Promise<T> {
  const { data, error, response } = await call
  if (!response.ok) {
    const retry = Number(response.headers.get('Retry-After'))
    throw new ApiError(response.status, errorMessage(error, response), retry > 0 ? retry : undefined, pendingOf(error))
  }
  return data as T
}

/** A library video as the image routes take it: by id (survives renames), else by path. */
export interface VideoRef {
  id: number | null
  path: string
}

function imageUrl(route: string, video: VideoRef): string {
  const query = video.id != null ? ['id', String(video.id)] : ['path', video.path]
  return `${route}?${new URLSearchParams([query])}`
}

/** Image URLs are plain GETs the browser makes itself. */
export const thumbUrl = (video: VideoRef) => imageUrl('/api/thumb', video)
export const stripUrl = (video: VideoRef) => imageUrl('/api/strip', video)
/** The frame `at` seconds in, at the file's own resolution. */
export const frameUrl = (video: VideoRef, at: number) => `${imageUrl('/api/frame', video)}&at=${at.toFixed(3)}`

/** The file itself, streamed with Range support (what Open becomes off the Mac). */
export const downloadUrl = (video: VideoRef) => imageUrl('/api/library/download', video)
