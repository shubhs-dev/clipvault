import { useState, useSyncExternalStore } from 'react'
import { useDownload } from '@/api/queries'
import { PageBody, PageHeader } from '@/components/page-header'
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
import { AddForm } from '@/routes/downloads/add-form'
import { BulkPaste } from '@/routes/downloads/bulk-paste'
import { clearHandoff, getHandoff, stillApplies, subscribeHandoff, type Handoff } from './handoff'

/**
 * The add form and Paste many links. The form starts empty, or with a link sent from the
 * browser (`lib/sent.ts`), or with a download handed over from the Downloads page
 * (`./handoff.ts`: one to name, or one to edit and re-add). It is remounted (keyed) to start
 * each one fresh.
 */
export function AddPage() {
  // The handoff the form was started with, if any.
  const [handoff, setHandoff] = useState<Handoff | null>(null)
  const [formKey, setFormKey] = useState(0)
  // The sent link the form was started with, and whether the user has changed the form since.
  const [shownSeq, setShownSeq] = useState<number | null>(null)
  const [edited, setEdited] = useState(false)

  const sent = useSyncExternalStore(subscribeSent, getSent)
  const incoming = sent && sent.seq !== shownSeq ? sent : null

  // A row handed over takes the form straight away (the owner just clicked for it), with the
  // row's latest data; one gone stale since is ignored.
  const pending = useSyncExternalStore(subscribeHandoff, getHandoff)
  const handedRow = useDownload(pending?.row.id ?? -1)
  const incomingHandoff =
    pending && pending.seq !== handoff?.seq && stillApplies(pending, handedRow) ? { ...pending, row: handedRow } : null

  // Holding something not yet added: a download being named or re-added, a link typed in, or
  // one sent earlier.
  const busy = handoff !== null || edited || shownSeq !== null

  const startForm = (next: { handoff?: Handoff; sent?: Sent }) => {
    setHandoff(next.handoff ?? null)
    setShownSeq(next.sent?.seq ?? null)
    setEdited(false)
    setFormKey((k) => k + 1)
  }
  // An empty form takes a sent link straight away; a busy one asks first (the dialog below).
  if (incomingHandoff) startForm({ handoff: incomingHandoff })
  else if (incoming && !busy) startForm({ sent: incoming })

  const done = () => {
    if (shownSeq !== null) clearSent(shownSeq)
    if (handoff) clearHandoff(handoff.seq)
    startForm({})
  }

  return (
    <>
      <PageHeader title="Add" />
      <PageBody className="mx-auto w-full max-w-6xl">
        <AddForm
          key={formKey}
          naming={handoff?.kind === 'naming' ? handoff.row : null}
          reAdd={handoff?.kind === 'reAdd' ? handoff.row : null}
          sent={sent?.seq === shownSeq ? sent : null}
          onEdit={() => setEdited(true)}
          onDone={done}
        />
        <BulkPaste />
        {incoming && busy && (
          <ReplaceDialog
            sent={incoming}
            onReplace={() => {
              if (handoff) clearHandoff(handoff.seq)
              startForm({ sent: incoming })
            }}
            onKeep={() => clearSent(incoming.seq)}
          />
        )}
      </PageBody>
    </>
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
