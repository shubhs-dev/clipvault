import { beforeEach, describe, expect, it, vi } from 'vitest'
import { libraryLinkSearch, LIBRARY_MEMORY_KEY, recalledLibrarySearch, rememberLibrarySearch } from './library-memory'

beforeEach(() => sessionStorage.clear())

describe('library memory', () => {
  it('is empty at first', () => {
    expect(recalledLibrarySearch()).toEqual({})
    expect(libraryLinkSearch()).toEqual({})
  })

  it('keeps the view and filters but never the open video', () => {
    rememberLibrarySearch({ view: 'unnamed', person: 'Bob', sort: 'size', video: 3 })
    expect(recalledLibrarySearch()).toEqual({ view: 'unnamed', person: 'Bob', sort: 'size' })
    expect(sessionStorage.getItem(LIBRARY_MEMORY_KEY)).not.toContain('video')
  })

  it('switches the view for a tab link, keeping the filters; all is the plain view', () => {
    rememberLibrarySearch({ view: 'parts', person: 'Bob' })
    expect(libraryLinkSearch('duplicates')).toEqual({ view: 'duplicates', person: 'Bob' })
    expect(libraryLinkSearch('all')).toEqual({ person: 'Bob' })
  })

  it('survives blocked storage', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    expect(() => rememberLibrarySearch({ q: 'x' })).not.toThrow()
    expect(recalledLibrarySearch()).toEqual({})
    vi.restoreAllMocks()
  })
})
