import { useNavigate, useSearch } from '@tanstack/react-router'
import { useCallback } from 'react'
import type { DownloadRow } from '@/api/models'
import { PageBody, PageHeader } from '@/components/page-header'
import { DiskAwayNotice } from '@/components/storage-notices'
import { handOff } from '@/routes/add/handoff'
import { Queue } from './queue'

/** The download list. Name and Edit and re-add open the row in the add form on /add. */
export function DownloadsPage() {
  const navigate = useNavigate()
  const { tab } = useSearch({ strict: false }) as { tab?: string }
  // Stable, so the memoized rows aren't re-rendered for them.
  const openInForm = useCallback(
    (kind: 'naming' | 'reAdd', row: DownloadRow) => {
      handOff(kind, row)
      void navigate({ to: '/add' })
    },
    [navigate],
  )
  const onName = useCallback((row: DownloadRow) => openInForm('naming', row), [openInForm])
  const onReAdd = useCallback((row: DownloadRow) => openInForm('reAdd', row), [openInForm])

  return (
    <>
      <PageHeader title="Downloads" />
      <PageBody className="mx-auto w-full max-w-6xl">
        <DiskAwayNotice page="downloads" />
        <Queue tab={tab} onName={onName} onReAdd={onReAdd} />
      </PageBody>
    </>
  )
}
