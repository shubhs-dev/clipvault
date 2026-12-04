import { describe, expect, it } from 'vitest'
import { activeFilters, parseSearch, toQuery } from './search'

describe('the Library URL', () => {
  it('keeps well-formed values and drops the rest', () => {
    expect(
      parseSearch({ view: 'duplicates', q: 'lake', person: 'Alice', sort: 'size', order: 'desc', video: '12', bogus: 1 }),
    ).toEqual({
      view: 'duplicates', q: 'lake', person: 'Alice', collection: undefined, tag: undefined,
      resolution: undefined, sort: 'size', order: 'desc', video: 12,
    })
    const bad = parseSearch({ view: 'nope', sort: 'nope', order: 'sideways', video: 'x', q: '  ' })
    expect(bad).toEqual({
      view: undefined, q: undefined, person: undefined, collection: undefined, tag: undefined,
      resolution: undefined, sort: undefined, order: undefined, video: undefined,
    })
  })

  it('leaves the default view out of the URL', () => {
    expect(parseSearch({ view: 'all' }).view).toBeUndefined()
  })

  it('has no In review view: Review is its own page', () => {
    expect(parseSearch({ view: 'review' }).view).toBeUndefined()
  })

  it('turns a search into the API query', () => {
    const q = toQuery(parseSearch({ person: 'Alice', collection: 'Lakes', resolution: '1080p', sort: 'size', order: 'asc' }))
    expect(q).toMatchObject({ view: 'all', person: 'Alice', collection: 'Lakes', resolution: '1080p', sort: 'size', order: 'asc' })
  })

  it('sends no sort for the grouped Duplicates view', () => {
    const q = toQuery(parseSearch({ view: 'duplicates', sort: 'size', order: 'asc' }))
    expect(q.view).toBe('duplicates')
    expect(q.sort).toBeUndefined()
    expect(q.order).toBeUndefined()
  })

  it('counts the filters behind the Filters button', () => {
    expect(activeFilters(parseSearch({ q: 'x' }))).toBe(0)
    expect(activeFilters(parseSearch({ person: 'A', resolution: '720p', sort: 'size' }))).toBe(3)
  })
})
