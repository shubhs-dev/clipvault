// The browser tab's icon: the library's letter in the page's accent colour, as in the sidebar.
// The letter is remembered in this browser, so a page starts with it before the state arrives
// (and on the login page, which isn't told the library's name). public/favicon.svg stands in
// until the first draw.
import { logoLetter, logoSvg } from './film-letter'

export const LETTER_KEY = 'clipvault.logo-letter'

/** The letter this browser last saw; V the first time. */
export function rememberedLetter(): string {
  try {
    return logoLetter(localStorage.getItem(LETTER_KEY) ?? '')
  } catch {
    return 'V'
  }
}

let letter = ''

function draw(): void {
  const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]')
  const style = getComputedStyle(document.documentElement)
  const tile = style.getPropertyValue('--sidebar-primary').trim()
  const ink = style.getPropertyValue('--sidebar-primary-foreground').trim()
  if (!link || !tile || !ink) return
  const href = `data:image/svg+xml,${encodeURIComponent(logoSvg(letter, tile, ink))}`
  if (link.href !== href) link.href = href
}

/** Draws the icon, and again whenever the accent or light and dark change. Returns how to stop. */
export function startFavicon(): () => void {
  letter = rememberedLetter()
  draw()
  const observer = new MutationObserver(draw)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-accent'] })
  return () => observer.disconnect()
}

export function setFaviconLetter(next: string): void {
  if (next === letter) return
  letter = next
  try {
    localStorage.setItem(LETTER_KEY, next)
  } catch {
    // Storage refused (private mode): the next page starts with V.
  }
  draw()
}
