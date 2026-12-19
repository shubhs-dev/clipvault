import { afterEach, describe, expect, it } from 'vitest'
import { captureSend, captureSendOnLoad, clearSent, getSent, parseSendHash } from './sent'

afterEach(() => {
  const sent = getSent()
  if (sent) clearSent(sent.seq)
  window.history.replaceState(null, '', '/')
})

describe('parseSendHash', () => {
  it('reads the url and title', () => {
    const url = 'https://devtube.example/watch?v=1&t=2'
    const hash = `#send?url=${encodeURIComponent(url)}&title=${encodeURIComponent('Erin - Tokyo & more')}`
    expect(parseSendHash(hash)).toEqual({ url, title: 'Erin - Tokyo & more', named: {} })
  })

  it('takes a link without a title', () => {
    expect(parseSendHash('#send?url=https%3A%2F%2Fa.example%2F')).toEqual({
      url: 'https://a.example/',
      title: '',
      named: {},
    })
  })

  it('reads the name fields sent on their own, leaving out empty ones', () => {
    const hash = `#send?url=https%3A%2F%2Fa.example%2F&title=T&people=${encodeURIComponent('Erin, Sam')}&video_title=Tokyo&collection=%20`
    expect(parseSendHash(hash)).toEqual({
      url: 'https://a.example/',
      title: 'T',
      named: { people: 'Erin, Sam', title: 'Tokyo' },
    })
  })

  it.each(['', '#', '#send', '#send?title=x', '#send?url=%20', '#other?url=https%3A%2F%2Fa.example'])(
    'ignores %j',
    (hash) => expect(parseSendHash(hash)).toBeNull(),
  )
})

describe('captureSend', () => {
  it('takes the link off the address and keeps it until cleared', () => {
    window.history.replaceState({ key: 'k' }, '', '/downloads?x=1#send?url=https%3A%2F%2Fa.example%2F&title=T')
    expect(captureSend()).toBe(true)
    expect(window.location.hash).toBe('')
    expect(window.location.pathname + window.location.search).toBe('/downloads?x=1')
    expect(window.history.state).toEqual({ key: 'k' })
    const sent = getSent()
    expect(sent).toMatchObject({ url: 'https://a.example/', title: 'T' })

    clearSent(sent!.seq + 1) // someone else's send: not this one
    expect(getSent()).toBe(sent)
    clearSent(sent!.seq)
    expect(getSent()).toBeNull()
  })

  it('leaves any other hash alone', () => {
    window.history.replaceState(null, '', '/library#top')
    expect(captureSend()).toBe(false)
    expect(window.location.hash).toBe('#top')
    expect(getSent()).toBeNull()
  })

  it('gives a second send of the same link a new seq', () => {
    window.history.replaceState(null, '', '/#send?url=https%3A%2F%2Fa.example%2F')
    captureSend()
    const first = getSent()!.seq
    window.history.replaceState(null, '', '/#send?url=https%3A%2F%2Fa.example%2F')
    captureSend()
    expect(getSent()!.seq).toBeGreaterThan(first)
  })
})

describe('captureSendOnLoad', () => {
  it.each(['/add', '/downloads', '/library?person=A'])('opens /add with a link sent to %s', (path) => {
    window.history.replaceState(null, '', `${path}#send?url=https%3A%2F%2Fa.example%2F&title=T`)
    expect(captureSendOnLoad()).toBe(true)
    expect(window.location.pathname + window.location.search + window.location.hash).toBe('/add')
    expect(getSent()).toMatchObject({ url: 'https://a.example/', title: 'T' })
  })

  it('leaves an address without a link where it is', () => {
    window.history.replaceState(null, '', '/library?person=A')
    expect(captureSendOnLoad()).toBe(false)
    expect(window.location.pathname + window.location.search).toBe('/library?person=A')
  })
})
