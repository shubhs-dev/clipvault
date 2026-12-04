import { useEffect, useRef } from 'react'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'

interface LoadMoreProps {
  onLoad: () => void
  loading: boolean
}

/** "Show more", which also presses itself when scrolled into view (infinite scroll). The
 * button stays for anyone the observer doesn't reach, and while IntersectionObserver is missing. */
export function LoadMore({ onLoad, loading }: LoadMoreProps) {
  const ref = useRef<HTMLButtonElement>(null)
  const latest = useRef(onLoad)
  useEffect(() => {
    latest.current = onLoad
  })
  useEffect(() => {
    const el = ref.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && latest.current(), {
      rootMargin: '400px',
    })
    observer.observe(el)
    return () => observer.disconnect()
    // Re-observe after each page: a sentinel that is still on screen must fire again.
  }, [loading])

  return (
    <Button ref={ref} type="button" variant="outline" className="self-center" disabled={loading} onClick={onLoad}>
      {loading && <Spinner data-icon="inline-start" aria-hidden />}
      {loading ? 'Loading…' : 'Show more'}
    </Button>
  )
}
