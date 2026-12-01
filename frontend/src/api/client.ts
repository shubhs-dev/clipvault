// A small typed fetch wrapper for vidlib's /api/* routes. Types are hand-written in
// ./types.ts for now; `schema.d.ts` will be generated from FastAPI's /openapi.json with
// openapi-typescript in step 2/3, and this file moves to openapi-fetch then.
//
// Rules the server enforces that shape this wrapper:
//  - every write takes a JSON body (a cross-site form POST must not work), so POST/DELETE
//    always send `Content-Type: application/json`, with `{}` when there is nothing to say;
//  - errors come back as `{"error": "..."}` with a non-2xx status;
//  - a 401 (step 2's login) means "sign in again".

import type { ApiErrorBody, AppState, LibraryPage, LibraryQuery, ReviewItem } from './types'

export class ApiError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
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

interface RequestOptions {
  method?: 'GET' | 'POST' | 'DELETE'
  body?: unknown
  /** A 401 here is an answer (wrong password), not a lost session: don't redirect. */
  redirectOn401?: boolean
  signal?: AbortSignal
}

export async function api<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const method = options.method ?? 'GET'
  const init: RequestInit = { method, credentials: 'same-origin', signal: options.signal ?? null }
  if (method !== 'GET') {
    init.headers = { 'Content-Type': 'application/json' }
    init.body = JSON.stringify(options.body ?? {})
  }
  const response = await fetch(path, init)
  if (response.status === 401 && options.redirectOn401 !== false) {
    onUnauthorized()
  }
  const text = await response.text()
  let data: unknown = null
  if (text) {
    try {
      data = JSON.parse(text)
    } catch {
      data = null
    }
  }
  if (!response.ok) {
    const message = (data as Partial<ApiErrorBody> | null)?.error ?? `${response.status} ${response.statusText}`
    throw new ApiError(response.status, message)
  }
  return data as T
}

export function qs(params: Record<string, string | number | undefined>): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') search.set(key, String(value))
  }
  const text = search.toString()
  return text ? `?${text}` : ''
}

const post = <T>(path: string, body?: unknown) => api<T>(path, { method: 'POST', body })

export const endpoints = {
  state: () => api<AppState>('/api/state'),
  login: (password: string) =>
    api<{ ok: boolean }>('/api/login', { method: 'POST', body: { password }, redirectOn401: false }),
  logout: () => post<{ ok: boolean }>('/api/logout'),
  library: (query: LibraryQuery = {}) => api<LibraryPage>(`/api/library${qs({ ...query })}`),
  review: () => api<{ items: ReviewItem[] }>('/api/library/review'),
  pipeline: {
    pause: () => post<{ ok: boolean }>('/api/pipeline/pause'),
    stop: () => post<{ ok: boolean }>('/api/pipeline/stop'),
    resume: () => post<{ ok: boolean }>('/api/pipeline/resume'),
  },
  downloads: {
    cancel: (id: number) => post<{ ok: boolean }>(`/api/downloads/${id}/cancel`),
    retry: (id: number) => post<{ ok: boolean }>(`/api/downloads/${id}/retry`),
    remove: (id: number) => api<{ ok: boolean }>(`/api/downloads/${id}`, { method: 'DELETE' }),
  },
}

/** Image URLs are plain GETs the browser loads itself. */
export const thumbUrl = (path: string) => `/api/thumb${qs({ path })}`
export const stripUrl = (path: string) => `/api/strip${qs({ path })}`
