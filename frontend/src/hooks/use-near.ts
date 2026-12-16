import { useEffect, useRef, useState } from 'react'

/** A ref, and whether its element has been on screen (or within a screen of it) yet: for work
 * worth doing only for what's looked at. True at once where IntersectionObserver is missing. */
export function useNear<T extends Element>() {
  const ref = useRef<T>(null)
  const [near, setNear] = useState(typeof IntersectionObserver === 'undefined')
  useEffect(() => {
    const el = ref.current
    if (near || !el) return
    const observer = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setNear(true), {
      rootMargin: '100%',
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [near])
  return [ref, near] as const
}
