import { useMutation } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useCallback } from 'react'
import { endpoints } from '@/api/endpoints'
import type { DownloadRow } from '@/api/models'
import { PageBody, PageHeader } from '@/components/page-header'
import { Button } from '@/components/ui/button'
import { handOff } from '@/routes/add/handoff'
import { Queue } from './queue'

/** The download list. Name and Edit and re-add open the row in the add form on /add. */
export function DownloadsPage() {
  const navigate = useNavigate()
  const clear = useMutation({ mutationFn: endpoints.downloads.clear })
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
      <PageHeader title="Downloads">
        <Button variant="ghost" size="sm" disabled={clear.isPending} onClick={() => clear.mutate()}>
          Clear finished
        </Button>
      </PageHeader>
      <PageBody className="mx-auto w-full max-w-6xl">
        <Queue onName={onName} onReAdd={onReAdd} />
      </PageBody>
    </>
  )
}
