import { QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import type { ReactElement } from 'react'
import { vi } from 'vitest'
import { createQueryClient } from '@/lib/query-client'

/** Render inside a fresh QueryClient (the app's own setup, toasts included). */
export function renderWithClient(ui: ReactElement) {
  const queryClient = createQueryClient()
  queryClient.setDefaultOptions({ queries: { retry: false } })
  return { queryClient, ...render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>) }
}

export function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  })
}

/** Stub fetch with a handler per "METHOD /path"; anything else is a test failure. */
export function stubApi(routes: Record<string, (request: Request) => Response | Promise<Response>>) {
  const fetchMock = vi.fn(async (input: Request) => {
    const url = new URL(input.url)
    const handler = routes[`${input.method} ${url.pathname}`]
    if (!handler) throw new Error(`unexpected ${input.method} ${url.pathname}`)
    return handler(input)
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

/** The JSON bodies a test's stubbed API has been sent, by the name given to `record`. */
export const posted: Record<string, unknown[]> = {}

/** A stub handler that remembers the request's JSON body under `name` (in `posted`) before
 * answering. `resetPosted()` at the start of a test. */
export const record = (name: string, answer: () => Response) => async (request: Request) => {
  ;(posted[name] ??= []).push(await request.json())
  return answer()
}

export function resetPosted() {
  for (const key of Object.keys(posted)) delete posted[key]
}
