// One function per API call the page makes, each returning the server's typed answer or
// throwing an ApiError. Writes with nothing to say send `{}` (the server takes JSON only).
import { client, unwrap } from './client'
import type { CopyPreference, DuplicatesQuery, LibraryQuery, MoveTo, Role, SentLinkChoice, StorageMode } from './models'

const empty = { body: {} }

/** The pending edits a request may drop, confirmed by the owner; left out when there are none. */
const dropping = (drop: number[]) => (drop.length ? { drop } : {})

export const endpoints = {
  me: () => unwrap(client.GET('/api/me')),
  login: (password: string) => unwrap(client.POST('/api/login', { body: { password } })),
  logout: () => unwrap(client.POST('/api/logout', empty)),
  state: () => unwrap(client.GET('/api/state')),
  /** The sidebar's Clear: finished downloads, non-failed results and merges; failures stay. */
  clearFinished: () => unwrap(client.POST('/api/clear', empty)),

  /** `named`: fields read off the page on their own (Clipper), laid over the split's,
   * less remembered skips. */
  /** `fill_download`: the name (not `fields`) has a blank People as "Unknown" and a blank
   * Collection as "Clips", as for a new download. */
  name: (
    title: string,
    roles: Role[] | null,
    named?: { people?: string; title?: string; collection?: string } | null,
    fill_download = false,
  ) => unwrap(client.POST('/api/name', { body: { title, roles, named: named ?? null, fill_download } })),
  /** `fill_unknown`: blanks become "Unknown" (a rename); `fill_download`: no people is
   * "Unknown" and no collection "Clips" (a new download, with a title); `path`: the video being
   * renamed, so it isn't reported as a duplicate of itself. */
  nameFields: (fields: {
    people: string
    title: string
    collection: string
    fill_unknown?: boolean
    fill_download?: boolean
    path?: string
  }) => unwrap(client.POST('/api/name/fields', { body: fields })),
  /** A "did you mean" taken: the server takes `text` as `spelling` from now on. */
  acceptSpelling: (body: { kind: 'people' | 'collection'; text: string; spelling: string }) =>
    unwrap(client.POST('/api/name/accept', { body })),
  /** What naming has learnt, for Settings: accepted suggestions and remembered skips. */
  remembered: () => unwrap(client.GET('/api/settings/naming')),
  forgetSpelling: (kind: 'people' | 'collection', text: string) =>
    unwrap(client.POST('/api/settings/naming/forget-spelling', { body: { kind, text } })),
  /** Skip `text` from now on (the add form's × on a person). */
  /** With `title`, the answer's `title` is it without `text`, tidied. */
  rememberSkip: (text: string, title?: string) =>
    unwrap(client.POST('/api/settings/naming/skip', { body: { text, title: title ?? null } })),
  forgetSkip: (text: string) => unwrap(client.POST('/api/settings/naming/forget-skip', { body: { text } })),
  about: () => unwrap(client.GET('/api/about')),
  /** The browser extension's token: when it was made (null: none), a new one (shown once), revoke. */
  extensionToken: () => unwrap(client.GET('/api/settings/extension')),
  setSiteMax: (body: { site?: string; max: number | null }) => unwrap(client.POST('/api/downloads/site-max', { body })),
  /** The owner's yt-dlp options per site, and the command they're added to; empty options drop a site's. */
  ytdlpOptions: () => unwrap(client.GET('/api/settings/ytdlp')),
  setYtdlpOptions: (body: { site: string; options: string }) => unwrap(client.POST('/api/settings/ytdlp', { body })),
  setDiskWarn: (body: { low_percent: number; low_gb: number; critical_percent: number; critical_gb: number }) =>
    unwrap(client.POST('/api/settings/disk', { body })),
  /** Which of several copies to tick and suggest. */
  setKeepScreenOn: (on: boolean) => unwrap(client.POST('/api/settings/keep-screen-on', { body: { on } })),
  setSentLink: (choice: SentLinkChoice) => unwrap(client.POST('/api/settings/sent-link', { body: { choice } })),
  setCopyPreference: (prefer: CopyPreference) => unwrap(client.POST('/api/settings/copies', { body: { prefer } })),
  /** Keep the library's database on this Mac or on its disk; resolves once it has moved. */
  setStorage: (mode: StorageMode) => unwrap(client.POST('/api/settings/storage', { body: { mode } })),
  /** Settle a conflict between the database's copies: the other goes to the Trash. */
  keepCopy: (keep: StorageMode, drop: number[] = []) =>
    unwrap(client.POST('/api/storage/keep', { body: { keep, ...dropping(drop) } })),
  /** Where downloads go while the library's disk is away; null clears it. */
  setDownloadFolder: (path: string | null) => unwrap(client.POST('/api/settings/download-folder', { body: { path } })),
  newExtensionToken: () => unwrap(client.POST('/api/settings/extension/token', empty)),
  revokeExtensionToken: () => unwrap(client.POST('/api/settings/extension/revoke', empty)),
  suggest: (kind: 'people' | 'collections', q: string) =>
    unwrap(client.GET('/api/suggest', { params: { query: { kind, q } } })).then((r) => r.suggestions),

  downloads: {
    seen: (url: string) =>
      unwrap(client.GET('/api/downloads/seen', { params: { query: { url } } })).then((r) => r.seen),
    add: (body: { url: string; name: string; page_title: string; roles: Role[] | null; to_top?: boolean }) =>
      unwrap(client.POST('/api/downloads', { body })),
    bulk: (urls: string[]) => unwrap(client.POST('/api/downloads/bulk', { body: { urls } })),
    name: (id: number, body: { name: string; page_title: string; roles: Role[] | null }) =>
      unwrap(client.POST('/api/downloads/{download_id}/name', { params: { path: { download_id: id } }, body })),
    cancel: (id: number) =>
      unwrap(client.POST('/api/downloads/{download_id}/cancel', { params: { path: { download_id: id } }, ...empty })),
    retry: (id: number) =>
      unwrap(client.POST('/api/downloads/{download_id}/retry', { params: { path: { download_id: id } }, ...empty })),
    /** Move a download waiting in the queue (kept in the database). */
    move: (id: number, to: MoveTo) =>
      unwrap(client.POST('/api/downloads/{download_id}/move', { params: { path: { download_id: id } }, body: { to } })),
    remove: (id: number) =>
      unwrap(client.DELETE('/api/downloads/{download_id}', { params: { path: { download_id: id } } })),
    clear: () => unwrap(client.POST('/api/downloads/clear', empty)),
    /** Cap the total download speed in MB/s; null clears it. */
    setLimit: (limit_mbps: number | null) => unwrap(client.POST('/api/downloads/limit', { body: { limit_mbps } })),
    importWaiting: () => unwrap(client.POST('/api/downloads/import', empty)),
    /** Put every failed download back in the queue. */
    retryFailed: () => unwrap(client.POST('/api/downloads/retry-failed', empty)),
    /** Stop a queued or running download, keeping its partial files, until resumed. */
    pause: (id: number) =>
      unwrap(client.POST('/api/downloads/{download_id}/pause', { params: { path: { download_id: id } }, ...empty })),
    resume: (id: number) =>
      unwrap(client.POST('/api/downloads/{download_id}/resume', { params: { path: { download_id: id } }, ...empty })),
    pauseAll: () => unwrap(client.POST('/api/downloads/pause-all', empty)),
    resumeAll: () => unwrap(client.POST('/api/downloads/resume-all', empty)),
    /** Turn automatic retries of failed downloads on or off (kept server-side). */
    setAutoRetry: (on: boolean) => unwrap(client.POST('/api/downloads/auto-retry', { body: { on } })),
  },

  pipeline: {
    pause: () => unwrap(client.POST('/api/pipeline/pause', empty)),
    stop: () => unwrap(client.POST('/api/pipeline/stop', empty)),
    resume: () => unwrap(client.POST('/api/pipeline/resume', empty)),
    /** Move a file waiting in the batch: the encoder takes them in this order. */
    move: (file: string, to: MoveTo) => unwrap(client.POST('/api/pipeline/move', { body: { file, to } })),
    /** Forget the finished files' results (the Encoding page's Recent results). */
    clearRecent: () => unwrap(client.POST('/api/pipeline/clear-recent', empty)),
  },

  merge: {
    discard: (id: number) =>
      unwrap(client.POST('/api/library/merge/{job_id}/discard', { params: { path: { job_id: id } }, ...empty })),
    forget: (id: number) =>
      unwrap(client.POST('/api/library/merge/{job_id}/forget', { params: { path: { job_id: id } }, ...empty })),
  },

  library: (query: LibraryQuery = {}) => unwrap(client.GET('/api/library', { params: { query } })),
  /** Videos on their way in (the queue's, then the root's for the pipeline). */
  inProgress: () => unwrap(client.GET('/api/library/in-progress')).then((r) => r.items),
  video: (id: number) => unwrap(client.GET('/api/library/video', { params: { query: { id } } })),
  /** What ffprobe reads from the file: slower than `video`, which doesn't touch the disk for it. */
  media: (id: number) =>
    unwrap(client.GET('/api/library/media', { params: { query: { id } } })).then((r) => r.media ?? null),
  parts: () => unwrap(client.GET('/api/library/parts')).then((r) => r.groups),
  /** Two or more library videos side by side, with what ffprobe reads from each, and which to keep. */
  compare: (ids: number[]) => unwrap(client.GET('/api/library/compare', { params: { query: { id: ids } } })),
  /** The files that look like one video, a page of whole sets at a time. */
  duplicates: (query: DuplicatesQuery = {}) => unwrap(client.GET('/api/library/duplicates', { params: { query } })),
  dismissDuplicates: (ids: number[]) => unwrap(client.POST('/api/library/duplicates/dismiss', { body: { ids } })),
  /** Takes back a dismissal of exactly this set. */
  restoreDuplicates: (ids: number[]) => unwrap(client.POST('/api/library/duplicates/restore', { body: { ids } })),
  dismissParts: (ids: number[]) => unwrap(client.POST('/api/library/parts/dismiss', { body: { ids } })),
  mergePlan: (ids: number[]) => unwrap(client.POST('/api/library/merge/plan', { body: { ids } })),
  queueMerge: (body: { ids: number[]; people: string; title: string; collection: string }, drop: number[] = []) =>
    unwrap(client.POST('/api/library/merge', { body: { ...body, ...dropping(drop) } })),
  /** With the library's disk away these edits are `queued`: on the pending list, not done. One
   * that would drop pending edits fails with them in the ApiError's `pending`. */
  rename: (id: number, fields: { people: string; title: string; collection: string }, drop: number[] = []) =>
    unwrap(client.POST('/api/library/rename', { body: { id, ...fields, ...dropping(drop) } })),
  trash: (id: number, drop: number[] = []) =>
    unwrap(client.POST('/api/library/trash', { body: { id, ...dropping(drop) } })),
  /** Each to the Trash, one result per id; one that can't go doesn't stop the rest. Once all
   * have gone, `keep` is given the name in `rename`. */
  trashMany: (
    ids: number[],
    keep?: number,
    drop: number[] = [],
    rename?: { people: string; title: string; collection: string },
  ) => unwrap(client.POST('/api/library/trash-many', { body: { ids, keep, rename, ...dropping(drop) } })),
  pending: {
    list: () => unwrap(client.GET('/api/library/pending')).then((r) => r.edits),
    remove: (id: number) =>
      unwrap(client.DELETE('/api/library/pending/{edit_id}', { params: { path: { edit_id: id } } })),
    /** Carry them out; the disk has to be there. */
    apply: () => unwrap(client.POST('/api/library/pending/apply', empty)),
  },
  /** Run on the Mac itself: the server refuses both from any other Host. */
  open: (id: number) => unwrap(client.POST('/api/library/open', { body: { id } })),
  reveal: (id: number) => unwrap(client.POST('/api/library/reveal', { body: { id } })),
  review: () => unwrap(client.GET('/api/library/review')).then((r) => r.items),
  decide: (
    id: number,
    keep: 'new' | 'old' | 'both',
    fields?: { people: string; title: string; collection: string },
    drop: number[] = [],
  ) => unwrap(client.POST('/api/library/decide', { body: { id, keep, ...fields, ...dropping(drop) } })),
}
