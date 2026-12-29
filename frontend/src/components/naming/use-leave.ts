import { useEffect, useEffectEvent, useState, type RefObject } from 'react'

/**
 * For a field that turns its text into a pill when it's left: `onLeft` runs at once when the
 * keyboard leaves it, and after the click when a press does. A pill is wider than its text, so
 * the row could wrap and move the pressed button from under the pointer. Returns the input's
 * blur handler.
 */
export function useLeave(input: RefObject<HTMLInputElement | null>, onLeft: () => void): () => void {
  // Left by pressing something else, with the press not over yet.
  const [leaving, setLeaving] = useState(false)
  const left = useEffectEvent(() => {
    setLeaving(false)
    if (document.activeElement !== input.current) onLeft()
  })
  useEffect(() => {
    if (!leaving) return
    let timer: ReturnType<typeof setTimeout>
    const released = () => {
      timer = setTimeout(left)
    }
    window.addEventListener('mouseup', released)
    return () => {
      window.removeEventListener('mouseup', released)
      clearTimeout(timer)
    }
  }, [leaving])
  return () => {
    if (document.querySelector(':active')) setLeaving(true)
    else onLeft()
  }
}
