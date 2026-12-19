import type { Draft, LibraryPage, MediaInfo, Video, VideoDetail } from '@/api/models'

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

export const detail = (id: number, over: Partial<VideoDetail> = {}): VideoDetail => ({ ...video(id), ...over })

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
