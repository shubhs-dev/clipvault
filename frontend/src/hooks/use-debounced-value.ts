import { useEffect, useState } from 'react'

/** `value`, once it has stopped changing for `delay` ms: what a query keyed on typed text
 * should use, so each keystroke isn't a request. */
export function useDebouncedValue<T>(value: T, delay: number): T {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delay)
    return () => clearTimeout(timer)
  }, [value, delay])
  return settled
}
