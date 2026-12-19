import { act, screen } from '@testing-library/react'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { applyState } from '@/api/events'
import type { State } from '@/api/models'
import { renderWithClient } from '@/test/render'
import { diskSize } from '@/lib/format'
import { DiskMeter, DiskWarnings } from './disk-meter'

const GB = 1_000_000_000
const WARN = { low_percent: 10, low_gb: 50, critical_percent: 5, critical_gb: 20 }
type Disk = NonNullable<State['disk']>['disks'][number]

const disk = (free: number, level: Disk['level'], over: Partial<Disk> = {}): Disk => ({
  label: 'Videos',
  path: '/Volumes/Videos',
  total: 2000 * GB,
  used: 2000 * GB - free * GB,
  free: free * GB,
  level,
  ...over,
})

const state = (disks: Disk[]): State => ({
  version: 1,
  mode: 'library',
  library: '/lib',
  library_name: 'lib',
  target: '/lib',
  downloads: [],
  overall: { total: 0, done: 0, running: 0, queued: 0, failed: 0, naming: 0, percent: 0, speed: 0 },
  pipeline: null,
  review_count: 0,
  index: null,
  pace: { count: 2, ceiling: 4, mode: 'auto', speed: 0, limit_mbps: null },
  disk: { disks, warn: WARN },
})

async function apply(queryClient: Parameters<typeof applyState>[0], next: State) {
  await act(async () => {
    applyState(queryClient, next)
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

beforeEach(() => sessionStorage.clear())

describe('the disk meter', () => {
  it('counts in decimal units, as Finder does', () => {
    expect(diskSize(312 * GB)).toBe('312 GB')
    expect(diskSize(2000 * GB)).toBe('2 TB')
    expect(diskSize(1.55 * 1000 * GB)).toBe('1.6 TB')
  })

  it('shows used and free space, with its level for the colour', async () => {
    const { queryClient } = renderWithClient(<DiskMeter />)
    await apply(queryClient, state([disk(312, 'ok')]))
    const bar = screen.getByRole('progressbar', { name: '312 GB free of 2 TB' })
    expect(bar).toHaveAttribute('data-level', 'ok')
    await apply(queryClient, state([disk(150, 'low')]))
    expect(screen.getByRole('progressbar', { name: '150 GB free of 2 TB' })).toHaveAttribute('data-level', 'low')
  })

  it('labels each disk when the downloads go to another one, and can show only the worrying ones', async () => {
    const downloads = disk(10, 'critical', { label: 'Downloads', path: '/Volumes/Scratch' })
    const { queryClient } = renderWithClient(<DiskMeter onlyWarnings />)
    await apply(queryClient, state([disk(312, 'ok'), downloads]))
    expect(screen.getAllByRole('progressbar')).toHaveLength(1)
    expect(screen.getByRole('progressbar', { name: 'Downloads: 10 GB free of 2 TB' })).toBeInTheDocument()
  })

  it('warns once a session as a disk runs low, and again only when it gets worse', async () => {
    const warning = vi.spyOn(toast, 'warning')
    const error = vi.spyOn(toast, 'error')
    const { queryClient } = renderWithClient(<DiskWarnings />)
    await apply(queryClient, state([disk(312, 'ok')]))
    expect(warning).not.toHaveBeenCalled()
    await apply(queryClient, state([disk(150, 'low')]))
    await apply(queryClient, state([disk(140, 'low', { used: 1 })]))
    expect(warning).toHaveBeenCalledTimes(1)
    expect(warning.mock.calls[0]?.[0]).toBe('Running low on space on Videos: 150 GB free')
    await apply(queryClient, state([disk(15, 'critical')]))
    expect(error).toHaveBeenCalledTimes(1)
    warning.mockRestore()
    error.mockRestore()
  })
})
