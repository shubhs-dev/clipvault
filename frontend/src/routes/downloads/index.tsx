import { useState } from 'react'
import type { DownloadRow } from '@/api/models'
import { AddForm } from './add-form'
import { BulkPaste } from './bulk-paste'
import { Overview } from './overview'
import { PipelinePanel } from './pipeline-panel'
import { Queue } from './queue'

export function DownloadsPage() {
  // The download being named, if any; the form is remounted (keyed) to start each one empty.
  const [naming, setNaming] = useState<DownloadRow | null>(null)
  const [formKey, setFormKey] = useState(0)
  const done = () => {
    setNaming(null)
    setFormKey((k) => k + 1)
  }
  const startNaming = (row: DownloadRow) => {
    setNaming(row)
    setFormKey((k) => k + 1)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4">
      <h1 className="text-xl font-semibold">Downloads</h1>
      <Overview />
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-4">
          <AddForm key={formKey} naming={naming} onDone={done} />
          <BulkPaste />
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <PipelinePanel />
          <Queue onName={startNaming} />
        </div>
      </div>
    </div>
  )
}
