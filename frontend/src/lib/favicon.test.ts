import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { LETTER_KEY, rememberedLetter, setFaviconLetter, startFavicon } from './favicon'

const root = document.documentElement
const icon = () => decodeURIComponent(document.querySelector<HTMLLinkElement>('link[rel="icon"]')!.href)

beforeEach(() => {
  localStorage.clear()
  document.head.innerHTML = '<link rel="icon" href="/favicon.svg">'
  root.style.setProperty('--sidebar-primary', 'navy')
  root.style.setProperty('--sidebar-primary-foreground', 'white')
})
afterEach(() => {
  document.head.innerHTML = ''
  root.removeAttribute('style')
  delete root.dataset.accent
})

it("is the library's letter in the accent colour, and follows both", async () => {
  const stop = startFavicon()
  expect(icon()).toContain('rx="8" fill="navy"')
  const v = icon()
  setFaviconLetter('M')
  expect(icon()).not.toBe(v)
  expect(localStorage.getItem(LETTER_KEY)).toBe('M')
  expect(rememberedLetter()).toBe('M')

  root.style.setProperty('--sidebar-primary', 'green')
  root.dataset.accent = 'green'
  await vi.waitFor(() => expect(icon()).toContain('rx="8" fill="green"'))
  stop()
})
