import { describe, expect, it } from 'vitest'
import { activeFilters, parseSearch, toQuery } from './search'

describe('the Library URL', () => {
  it('keeps well-formed values and drops the rest', () => {
    expect(
      parseSearch({
        view: 'duplicates',
        q: 'lake',
        person: 'Alice',
        sort: 'size',
        order: 'desc',
        video: '12',
        bogus: 1,
      }),
    ).toEqual({
      view: 'duplicates',
      q: 'lake',
      person: 'Alice',
      collection: undefined,
      tag: undefined,
      resolution: undefined,
      sort: 'size',
      order: 'desc',
      video: 12,
    })
    const bad = parseSearch({ view: 'nope', sort: 'nope', order: 'sideways', video: 'x', q: '  ' })
    expect(bad).toEqual({
      view: undefined,
      q: undefined,
      person: undefined,
      collection: undefined,
      tag: undefined,
      resolution: undefined,
      sort: undefined,
      order: undefined,
      video: undefined,
    })
  })

  it('leaves the default view out of the URL', () => {
    expect(parseSearch({ view: 'all' }).view).toBeUndefined()
  })

  it('has no In review view: Review is its own page', () => {
    expect(parseSearch({ view: 'review' }).view).toBeUndefined()
  })

  it('turns a search into the API query', () => {
    const q = toQuery(
      parseSearch({ person: 'Alice', collection: 'Lakes', resolution: '1080p', sort: 'size', order: 'asc' }),
    )
    expect(q).toMatchObject({
      view: 'all',
      person: 'Alice',
      collection: 'Lakes',
      resolution: '1080p',
      sort: 'size',
      order: 'asc',
    })
  })

  it('filters by subtitles, with or without, and drops anything else', () => {
    expect(toQuery(parseSearch({ subtitles: 'yes' })).subtitles).toBe('yes')
    expect(toQuery(parseSearch({ subtitles: 'no' })).subtitles).toBe('no')
    expect(parseSearch({ subtitles: 'maybe' }).subtitles).toBeUndefined()
    expect(activeFilters(parseSearch({ subtitles: 'no' }))).toBe(1)
  })

  it("keeps the Duplicates view's own order, by space unless it's by name", () => {
    expect(parseSearch({ view: 'duplicates', sets: 'name' }).sets).toBe('name')
    expect(parseSearch({ view: 'duplicates', sets: 'space' }).sets).toBeUndefined()
  })

  it('counts the filters behind the Filters button', () => {
    expect(activeFilters(parseSearch({ q: 'x' }))).toBe(0)
    expect(activeFilters(parseSearch({ person: 'A', resolution: '720p', sort: 'size' }))).toBe(3)
  })
})
