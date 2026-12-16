import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { ACCENT_KEY, applyAccent, getAccent, setAccent, useAccent, watchAccent } from './accent'

beforeEach(() => localStorage.clear())

describe('the accent colour', () => {
  it('is kept in this browser and colours the page, indigo unless another is picked', () => {
    applyAccent()
    expect(document.documentElement.dataset.accent).toBe('indigo')
    setAccent('green')
    expect(document.documentElement.dataset.accent).toBe('green')
    expect(localStorage.getItem(ACCENT_KEY)).toBe('green')
    setAccent('indigo')
    expect(localStorage.getItem(ACCENT_KEY)).toBeNull()
  })

  it('takes a stored value it does not know as indigo', () => {
    localStorage.setItem(ACCENT_KEY, 'plaid')
    expect(getAccent()).toBe('indigo')
  })

  it('follows a change made in another tab', () => {
    const stop = watchAccent()
    const { result } = renderHook(() => useAccent())
    localStorage.setItem(ACCENT_KEY, 'violet')
    act(() => void window.dispatchEvent(new StorageEvent('storage', { key: ACCENT_KEY })))
    expect(result.current).toBe('violet')
    expect(document.documentElement.dataset.accent).toBe('violet')
    stop()
  })
})
