import { afterEach, describe, expect, it, vi } from 'vitest'
import { json, stubApi } from '@/test/render'
import { ApiError, setUnauthorizedHandler, thumbUrl } from './client'
import { endpoints } from './endpoints'

afterEach(() => vi.unstubAllGlobals())

describe('api client', () => {
  it('goes to the login on a 401', async () => {
    const onUnauthorized = vi.fn()
    setUnauthorizedHandler(onUnauthorized)
    stubApi({ 'GET /api/state': () => json(401, { error: 'log in first' }) })
    await expect(endpoints.state()).rejects.toMatchObject({ status: 401, message: 'log in first' })
    expect(onUnauthorized).toHaveBeenCalledOnce()
  })

  it('treats a 401 from the login itself as an answer, not a lost session', async () => {
    const onUnauthorized = vi.fn()
    setUnauthorizedHandler(onUnauthorized)
    stubApi({ 'POST /api/login': () => json(401, { error: 'wrong password' }) })
    await expect(endpoints.login('nope')).rejects.toBeInstanceOf(ApiError)
    expect(onUnauthorized).not.toHaveBeenCalled()
  })

  it('sends writes as JSON, with an empty object when there is nothing to say', async () => {
    const fetchMock = stubApi({ 'POST /api/pipeline/pause': () => json(200, { ok: true }) })
    await endpoints.pipeline.pause()
    const request = fetchMock.mock.calls[0]![0]
    expect(request.headers.get('Content-Type')).toBe('application/json')
    expect(await request.text()).toBe('{}')
  })

  it('surfaces the server error message and Retry-After', async () => {
    stubApi({ 'POST /api/login': () => json(429, { error: 'too many' }, { 'Retry-After': '4' }) })
    await expect(endpoints.login('x')).rejects.toMatchObject({ status: 429, message: 'too many', retryAfter: 4 })
  })

  it('names images by id, or by path when the video has none', () => {
    expect(thumbUrl({ id: 7, path: 'a b.mp4' })).toBe('/api/thumb?id=7')
    expect(thumbUrl({ id: null, path: 'Trip/a b.mp4' })).toBe('/api/thumb?path=Trip%2Fa+b.mp4')
  })
})
