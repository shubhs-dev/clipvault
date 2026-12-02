import { useState, useSyncExternalStore } from 'react'
import type { DownloadRow } from '@/api/models'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { clearSent, getSent, subscribeSent, type Sent } from '@/lib/sent'
import { AddForm } from './add-form'
import { BulkPaste } from './bulk-paste'
import { Overview } from './overview'
import { PipelinePanel } from './pipeline-panel'
import { Queue } from './queue'

export function DownloadsPage() {
  // The download being named, if any; the form is remounted (keyed) to start each one empty.
  const [naming, setNaming] = useState<DownloadRow | null>(null)
  const [formKey, setFormKey] = useState(0)
  // The sent link the form was started with, and whether the user has changed the form since.
  const [shownSeq, setShownSeq] = useState<number | null>(null)
  const [edited, setEdited] = useState(false)

  const sent = useSyncExternalStore(subscribeSent, getSent)
  const incoming = sent && sent.seq !== shownSeq ? sent : null
  // Holding something not yet added: a link being named, typed in, or sent earlier.
  const busy = naming !== null || edited || shownSeq !== null

  const startForm = (next: { naming?: DownloadRow; sent?: Sent }) => {
    setNaming(next.naming ?? null)
    setShownSeq(next.sent?.seq ?? null)
    setEdited(false)
    setFormKey((k) => k + 1)
  }
  // An empty form takes a sent link straight away; a busy one asks first (the dialog below).
  if (incoming && !busy) startForm({ sent: incoming })

  const done = () => {
    if (shownSeq !== null) clearSent(shownSeq)
    startForm({})
  }
  const startNaming = (row: DownloadRow) => {
    if (shownSeq !== null) clearSent(shownSeq)
    startForm({ naming: row })
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4">
      <h1 className="text-xl font-semibold">Downloads</h1>
      <Overview />
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-4">
          <AddForm
            key={formKey}
            naming={naming}
            sent={sent?.seq === shownSeq ? sent : null}
            onEdit={() => setEdited(true)}
            onDone={done}
          />
          <BulkPaste />
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <PipelinePanel />
          <Queue onName={startNaming} />
        </div>
      </div>
      {incoming && busy && (
        <ReplaceDialog
          sent={incoming}
          onReplace={() => startForm({ sent: incoming })}
          onKeep={() => clearSent(incoming.seq)}
        />
      )}
    </div>
  )
}

/** A link came from the browser while the form holds one not yet added: replace it, or keep
 * the form and drop the sent link. */
function ReplaceDialog({ sent, onReplace, onKeep }: { sent: Sent; onReplace: () => void; onKeep: () => void }) {
  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open) onKeep()
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Replace what's in the form?</AlertDialogTitle>
          <AlertDialogDescription>
            A link came from the browser, but the form holds one you haven't added yet.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="flex min-w-0 flex-col gap-1 text-sm">
          <code className="truncate">{sent.url}</code>
          {sent.title && <span className="truncate text-muted-foreground">{sent.title}</span>}
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep the form</AlertDialogCancel>
          <AlertDialogAction onClick={onReplace}>Replace</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
