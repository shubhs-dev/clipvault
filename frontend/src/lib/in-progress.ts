import type { InProgress } from '@/api/models'

/** How far along a video on its way into the library is, in words. */
export const STAGE_TEXT: Record<InProgress['stage'], string> = {
  queued: 'in the download queue',
  paused: 'download paused',
  downloading: 'downloading',
  downloaded: 'downloaded, to import',
  waiting: 'waiting to encode',
  encoding: 'encoding',
}
