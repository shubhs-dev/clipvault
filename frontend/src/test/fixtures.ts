import type {
  CopyFacts,
  Draft,
  LibraryPage,
  MediaInfo,
  PendingEdit,
  State,
  Storage,
  Video,
  VideoDetail,
} from '@/api/models'

/** A library video with sensible defaults; override what the test cares about. */
export function video(id: number, over: Partial<Video> = {}): Video {
  return {
    id,
    path: `Lakes/Alice - Clip ${id} - Lakes [1080p].mp4`,
    filename: `Alice - Clip ${id} - Lakes [1080p].mp4`,
    folder: 'Lakes',
    people: ['Alice'],
    title: `Clip ${id}`,
    collection: 'Lakes',
    tags: ['1080p'],
    complete: true,
    status: 'compressed',
    resolution: '1080p',
    height: 1080,
    bit_depth: 8,
    duration: 90,
    size: 5_000_000,
    has_sub: false,
    reason: '',
    compared_with: '',
    updated_at: '',
    added: 1_780_000_000,
    ...over,
  }
}

export const detail = (id: number, over: Partial<VideoDetail> = {}): VideoDetail => ({
  ...video(id),
  link: '',
  ...over,
})

export const libraryVideo = (id: number, over: Partial<Video> = {}): Video => ({ ...video(id), ...over })

export function page(videos: Video[], over: Partial<LibraryPage> = {}): LibraryPage {
  return {
    total: videos.length,
    offset: 0,
    videos,
    sort: 'name',
    desc: false,
    people: [
      { name: 'Alice', count: 3 },
      { name: 'Bob', count: 2 },
    ],
    collections: [{ name: 'Lakes', count: 4 }],
    library: { videos: videos.length, size: 1_000_000 },
    ...over,
  }
}

/** An edit of `video(videoId)` waiting for the library's disk. */
export function pendingEdit(id: number, videoId: number, over: Partial<PendingEdit> = {}): PendingEdit {
  const { path, filename } = video(videoId)
  return {
    id,
    kind: 'rename',
    at: '2026-12-20T10:00:00',
    error: '',
    videos: [{ id: videoId, path, filename }],
    name: 'Bob - New Name - Lakes.mp4',
    decision: null,
    keep: null,
    ...over,
  }
}

/** What `/api/name/fields` answers for a complete name. */
export function draft(stem: string, over: Partial<Draft> = {}): Draft {
  return {
    people: [],
    title: '',
    collection: null,
    stem,
    problems: [],
    complete: true,
    same_as: [],
    found: [],
    ...over,
  }
}

/** What ffprobe read from a file (a Review video's `media`): an H.264 MP4 with one AAC track. */
export function mediaInfo(over: Partial<MediaInfo> = {}): MediaInfo {
  return {
    container: 'MP4',
    video_codec: 'H.264',
    video_profile: 'High',
    encoder: '',
    fps: 29.97,
    bitrate: 4_128_000,
    video_bitrate: 4_000_000,
    video_bitrate_estimated: false,
    audio: [{ codec: 'AAC', channels: 2, layout: 'stereo', bitrate: 128_000, language: 'eng' }],
    ...over,
  }
}

/** The live state with nothing going on: a disk-mode library whose disk is there. */
export function state(over: Partial<State> = {}): State {
  return {
    version: 1,
    library: '/Volumes/Lib',
    library_name: 'Lib',
    target: '/Volumes/Lib',
    library_disk: 'present',
    download_folder: null,
    downloads: [],
    overall: { total: 0, done: 0, running: 0, queued: 0, failed: 0, naming: 0, percent: 0, speed: 0 },
    pipeline: null,
    review_count: 0,
    index: null,
    pace: { count: 2, ceiling: 4, mode: 'auto', speed: 0, limit_mbps: null, sites: [], site_max: 3, site_maxes: {} },
    hold: [],
    storage: storage(),
    ...over,
  }
}

export function storage(over: Partial<Storage> = {}): Storage {
  return {
    mode: 'disk',
    database: '/Volumes/Lib/.clipvault.db',
    backed_up: null,
    backup_error: '',
    conflict: null,
    resolving: null,
    switching: null,
    ...over,
  }
}

export function copyFacts(over: Partial<CopyFacts> = {}): CopyFacts {
  return {
    schema: 12,
    videos: 10,
    downloads: 2,
    last_change: '2026-12-01T10:00:00',
    writer: 'backup',
    writer_host: 'Studio',
    written_at: '2026-12-01T10:00:00',
    modified: 1_780_000_000,
    ...over,
  }
}
