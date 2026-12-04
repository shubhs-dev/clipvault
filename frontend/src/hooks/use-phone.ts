import { useSyncExternalStore } from 'react'

// The sidebar's phone breakpoint (use-mobile.ts), read at once: `useIsMobile` says "desktop"
// on its first render, which would open a dialog and then swap it for a drawer.
const PHONE = '(max-width: 767px)'
const subscribe = (onChange: () => void) => {
  const query = window.matchMedia(PHONE)
  query.addEventListener('change', onChange)
  return () => query.removeEventListener('change', onChange)
}
const isPhone = () => window.matchMedia(PHONE).matches
/** Whether the screen is phone-sized, right from the first render. */
export const useIsPhone = () => useSyncExternalStore(subscribe, isPhone)
