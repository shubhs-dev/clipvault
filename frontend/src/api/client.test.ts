import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError, api, endpoints, setUnauthorizedHandler } from './client'

function respond(status: number, body: unknown) {
  return vi.fn().mockResolvedValue(
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }),
  )
}

afterEach(() => vi.unstubAllGlobals())

describe('api client', () => {
  it('redirects to the login on a 401', async () => {
    const onUnauthorized = vi.fn()
    setUnauthorizedHandler(onUnauthorized)
    vi.stubGlobal('fetch', respond(401, { error: 'login required' }))
    await expect(api('/api/state')).rejects.toMatchObject({ status: 401, message: 'login required' })
    expect(onUnauthorized).toHaveBeenCalledOnce()
  })

  it('treats a 401 from the login itself as an answer, not a lost session', async () => {
    const onUnauthorized = vi.fn()
    setUnauthorizedHandler(onUnauthorized)
    vi.stubGlobal('fetch', respond(401, { error: 'wrong password' }))
    await expect(endpoints.login('nope')).rejects.toBeInstanceOf(ApiError)
    expect(onUnauthorized).not.toHaveBeenCalled()
  })

  it('sends writes as JSON, with an empty object when there is no body', async () => {
    const fetchMock = respond(200, { ok: true })
    vi.stubGlobal('fetch', fetchMock)
    await endpoints.pipeline.pause()
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/pipeline/pause')
    expect(init.method).toBe('POST')
    expect(init.headers).toEqual({ 'Content-Type': 'application/json' })
    expect(init.body).toBe('{}')
  })

  it('surfaces the server error message', async () => {
    vi.stubGlobal('fetch', respond(409, { error: 'the library is busy' }))
    await expect(endpoints.review()).rejects.toThrow('the library is busy')
  })
})
