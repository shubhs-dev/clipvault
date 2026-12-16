import { useEffect, useRef } from 'react'
import { dialogOpen } from '@/lib/dialog-shortcuts'

// Marks for the keys to find things by. Each key presses the marked button itself, so it can do
// nothing that a click can't, confirm included.
/** A card of copies: one stop for J and K, and where the other keys act while it has the focus. */
export const COPY_CARD = { 'data-copy-card': '', tabIndex: -1 } as const
/** A button that keeps one copy (1 to 9, left to right), the one that keeps them all (B), and
 * the one that compares their frames (F; unannounced, as Compare's dialog has it without keys). */
export const KEEP_ONE = { 'data-copy-key': 'one' } as const
export const KEEP_ALL = { 'data-copy-key': 'all', 'aria-keyshortcuts': 'B' } as const
export const FRAMES = { 'data-copy-key': 'frames' } as const

/** Where keys are text, or already mean something: a field, a list, a menu. */
const TAKES_KEYS =
  'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="combobox"], [role="listbox"], [role="menu"]'

const CARD = '[data-copy-card]'

/** The button a key stands for in this card. */
function buttonFor(card: Element, key: string): HTMLElement | undefined {
  if (/^[1-9]$/.test(key)) return card.querySelectorAll<HTMLElement>('[data-copy-key="one"]')[Number(key) - 1]
  const name = { b: 'all', f: 'frames' }[key]
  return name ? (card.querySelector<HTMLElement>(`[data-copy-key="${name}"]`) ?? undefined) : undefined
}

/**
 * The keys of a page of copy cards (Review, Duplicates): J and K go to the next and previous
 * card, 1 to 9 keep only that copy, B keeps them all, F compares their frames. They act on the
 * card that has the focus, which is ringed. With none, the first key only goes to a card, so
 * nothing is ever pressed on a card that isn't marked. Quiet while typing and while a dialog is open.
 */
export function useCardKeys() {
  // The card last gone to: when it's settled and gone, the next one has taken its place.
  const last = useRef<{ card: Element; index: number } | null>(null)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return
      if (dialogOpen() || (e.target instanceof Element && e.target.closest(TAKES_KEYS))) return
      const key = e.key.toLowerCase()
      const step = { j: 1, k: -1 }[key]
      if (step === undefined && (e.repeat || !/^[1-9bf]$/.test(key))) return
      const cards = [...document.querySelectorAll<HTMLElement>(CARD)]
      if (cards.length === 0) return

      const go = (to: number) => {
        const index = Math.min(Math.max(to, 0), cards.length - 1)
        const card = cards[index]
        if (!card) return
        last.current = { card, index }
        card.focus({ preventScroll: true })
        card.scrollIntoView({ block: 'start' })
      }
      const focused = document.activeElement?.closest<HTMLElement>(CARD)
      const at = focused ? cards.indexOf(focused) : -1
      if (focused && at >= 0) {
        last.current = { card: focused, index: at }
        if (step !== undefined) go(at + step)
        else buttonFor(focused, key)?.click()
      } else {
        const before = last.current
        const still = before ? cards.findIndex((c) => c === before.card) : -1
        go(still >= 0 ? still : (before?.index ?? 0))
      }
      e.preventDefault()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [])
}
