/**
 * A link sent from the browser extension (video-helper): it opens clipvault, or loads into an
 * open clipvault tab, at `/downloads#send?url=…&title=…`. The values ride in the fragment, so
 * a reused tab changes only its hash (no reload, nothing typed is lost) and they never reach
 * the server's logs.
 *
 * The link is taken off the address as soon as it's read and held here until the downloads
 * form is added, cleared or turns it down, so it survives a trip through the login page. One
 * slot: a newer link replaces one not yet shown.
 */

export interface Sent {
  /** Tells two sends of the same link apart. */
  seq: number
  url: string
  title: string
}

const PREFIX = '#send?'

let pending: Sent | null = null
let lastSeq = 0
const listeners = new Set<() => void>()

/** `#send?url=…&title=…` → its values; null for any other hash or one without a url. */
export function parseSendHash(hash: string): { url: string; title: string } | null {
  if (!hash.startsWith(PREFIX)) return null
  const params = new URLSearchParams(hash.slice(PREFIX.length))
  const url = params.get('url')?.trim() ?? ''
  if (!url) return null
  return { url, title: params.get('title')?.trim() ?? '' }
}

/** Take a sent link off the current address, if it carries one. True when it did. */
export function captureSend(): boolean {
  const sent = parseSendHash(window.location.hash)
  if (!sent) return false
  // Keep the history entry's state: the router keys its entries by it.
  window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search)
  pending = { seq: ++lastSeq, ...sent }
  for (const listener of listeners) listener()
  return true
}

/** The link waiting for the downloads form, if any. */
export function getSent(): Sent | null {
  return pending
}

export function subscribeSent(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** The form is done with send `seq` (added, cleared or turned down). A newer one stays. */
export function clearSent(seq: number): void {
  if (pending?.seq !== seq) return
  pending = null
  for (const listener of listeners) listener()
}

/** Each link a reused tab is sent (`hashchange`); `onSend` runs after each, to bring the
 * downloads page up. A link in the address the page was opened with is taken by calling
 * `captureSend()` before the router reads the address. */
export function listenForSends(onSend: () => void): void {
  window.addEventListener('hashchange', () => {
    if (captureSend()) onSend()
  })
}
