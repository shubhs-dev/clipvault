// Hand-written mirrors of the JSON shapes in vidlib's server.py / downloads.py / library.py /
// status.py. They are replaced by `schema.d.ts`, generated from FastAPI's /openapi.json with
// openapi-typescript, in step 2/3 of the plan; keep names close to the server's so the swap
// is mechanical.

export type DownloadStatus =
  | 'naming'
  | 'queued'
  | 'downloading'
  | 'downloaded'
  | 'imported'
  | 'failed'
  | 'cancelled'

export interface Download {
  id: number
  url: string
  name: string
  page_title: string
  status: DownloadStatus
  error: string
  file: string
  library_path: string
  added_at: number
  fetching: boolean
  percent: number
  speed: string
  eta: string
}

export interface Overall {
  total: number
  done: number
  running: number
  queued: number
  failed: number
  naming: number
  percent: number
  speed: number
}

export interface PipelineCurrent {
  file: string
  step: string
  preset: string
  encoder: string
  // The server adds more progress fields; unknown ones are kept as-is.
  [key: string]: unknown
}

export interface MergeJob {
  id: number
  paths: string[]
  name: string
  state: string
  detail: string
  output: string
}

export interface Pipeline {
  state: string
  detail: string
  paused: boolean
  batch_total: number
  batch_done: number
  current: PipelineCurrent | null
  waiting: string[]
  recent: Record<string, unknown>[]
  next_poll: number | null
  settings: Record<string, unknown>
  merges: MergeJob[]
}

export interface IndexSnapshot {
  [key: string]: unknown
}

/** `GET /api/state`, and every `/api/events` message. */
export interface AppState {
  version: number
  mode: 'library' | 'download-only'
  library: string
  library_name: string
  target: string
  downloads: Download[]
  overall: Overall
  /** null in download-only mode. */
  pipeline: Pipeline | null
  review_count: number
  /** null unless a background indexer is running. */
  index: IndexSnapshot | null
}

export interface Video {
  path: string
  filename: string
  folder: string
  people: string[]
  title: string
  collection: string
  tags: string[]
  complete: boolean
  status: string
  resolution: string
  height: number
  bit_depth: number
  duration: number
  size: number
  has_sub: boolean
  reason: string
  compared_with: string
  updated_at: number
}

export interface LibraryVideo extends Video {
  id: number | null
  // Duplicates view only.
  group?: number
  why?: string
  why_text?: string
  group_ids?: number[]
}

export interface Facet {
  name: string
  count: number
}

export type LibraryView = 'all' | 'unnamed' | 'duplicates' | 'review'

export interface LibraryPage {
  total: number
  offset: number
  videos: LibraryVideo[]
  sort: string
  desc: boolean
  people: Facet[]
  collections: Facet[]
  library: { videos: number; size: number }
}

export interface LibraryQuery {
  view?: LibraryView
  q?: string
  person?: string
  collection?: string
  resolution?: string
  tag?: string
  offset?: number
  sort?: string
  order?: 'asc' | 'desc'
}

export interface ReviewItem extends Video {
  library_copy: Video | null
}

export interface ApiErrorBody {
  error: string
}
