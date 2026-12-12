/**
 * A link sent from the browser extension (video-helper): it opens clipvault, or loads into an
 * open clipvault tab, at `/add#send?url=…&title=…` (older builds send `/downloads#send?…`; any
 * path is accepted). `title` is the page's title, for the form to split; the extension may also
 * send `people`, `video_title` and `collection`, read off the page on their own, which win over
 * what the split gives for those fields. The values ride in the fragment, so a reused tab changes only its hash
 * (no reload, nothing typed is lost) and they never reach the server's logs.
 *
 * The link is taken off the address as soon as it's read and held here until the add form is
 * added, cleared or turns it down, so it survives a trip through the login page. One slot: a
 * newer link replaces one not yet shown. Whatever page captures one brings up /add.
 */

/** The page that takes a sent link. */
export const ADD_PATH = '/add'

/** Name fields the extension read off the page on its own; only the non-empty ones. */
export interface SentNamed {
  people?: string
  title?: string
  collection?: string
}

export interface Sent {
  /** Tells two sends of the same link apart. */
  seq: number
  url: string
  /** The page title. */
  title: string
  named: SentNamed
}

const PREFIX = '#send?'

let pending: Sent | null = null
let lastSeq = 0
const listeners = new Set<() => void>()

// Hash parameter → name field.
const NAMED_PARAMS = { people: 'people', video_title: 'title', collection: 'collection' } as const

/** `#send?url=…&title=…` → its values; null for any other hash or one without a url. */
export function parseSendHash(hash: string): Omit<Sent, 'seq'> | null {
  if (!hash.startsWith(PREFIX)) return null
  const params = new URLSearchParams(hash.slice(PREFIX.length))
  const url = params.get('url')?.trim() ?? ''
  if (!url) return null
  const named: SentNamed = {}
  for (const [param, field] of Object.entries(NAMED_PARAMS)) {
    const value = params.get(param)?.trim()
    if (value) named[field] = value
  }
  return { url, title: params.get('title')?.trim() ?? '', named }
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

/** At start-up, before the router reads the address: take a sent link off it, and if there
 * was one, point the address at /add, so the router opens the add form (or the login page,
 * then the form). True when it did. */
export function captureSendOnLoad(): boolean {
  if (!captureSend()) return false
  window.history.replaceState(window.history.state, '', ADD_PATH)
  return true
}

/** The link waiting for the add form, if any. */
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

/** Each link a reused tab is sent (`hashchange`, on whatever page it shows); `onSend` runs
 * after each, to bring /add up. A link in the address the page was opened with is taken by
 * `captureSendOnLoad()`. */
export function listenForSends(onSend: () => void): void {
  window.addEventListener('hashchange', () => {
    if (captureSend()) onSend()
  })
}
