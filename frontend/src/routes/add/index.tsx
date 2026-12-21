import { useNavigate, useSearch } from '@tanstack/react-router'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { useDownload } from '@/api/queries'
import { PageBody, PageHeader } from '@/components/page-header'
import { PageTabs } from '@/components/page-tabs'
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
import { Checkbox } from '@/components/ui/checkbox'
import { Field, FieldLabel } from '@/components/ui/field'
import { TabsContent } from '@/components/ui/tabs'
import { toast } from 'sonner'
import { useReplaceChoice, useSetReplaceChoice } from '@/lib/replace-choice'
import { clearSent, getSent, subscribeSent, type Sent } from '@/lib/sent'
import { ADD_TAB_LABEL, ADD_TABS } from '@/lib/tabs'
import { PRIMARY_ACTION } from '@/lib/dialog-shortcuts'
import { AddForm } from '@/routes/downloads/add-form'
import { BulkPaste } from '@/routes/downloads/bulk-paste'
import { clearHandoff, getHandoff, stillApplies, subscribeHandoff, type Handoff } from './handoff'

/**
 * Two tabs: One link (the add form) and Many links (paste many, name them later). The form starts empty, or with a link sent from the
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
  const { tab } = useSearch({ strict: false }) as { tab?: string }
  const navigate = useNavigate()
  // A link or download that arrives while Many links is open opens One link, where it went.
  const [arrived, setArrived] = useState(0)
  useEffect(() => {
    if (arrived > 0 && tab === 'many') void navigate({ to: '/add', search: {} })
    // Only on an arrival, not when the owner picks Many links afterwards.
    // oxlint-disable-next-line react/exhaustive-deps
  }, [arrived])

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
    if (next.handoff || next.sent) setArrived((n) => n + 1)
  }
  // An empty form takes a sent link straight away; a busy one asks first (the dialog below),
  // unless an answer is remembered.
  const choice = useReplaceChoice()
  if (incomingHandoff) startForm({ handoff: incomingHandoff })
  else if (incoming && (!busy || choice === 'replace')) {
    if (handoff) clearHandoff(handoff.seq)
    startForm({ sent: incoming })
  }
  const dropped = incoming && busy && choice === 'keep' ? incoming : null
  useEffect(() => {
    if (!dropped) return
    clearSent(dropped.seq)
    toast.info('Kept the form; the link from the browser was dropped', { description: dropped.url })
  }, [dropped])

  const done = () => {
    if (shownSeq !== null) clearSent(shownSeq)
    if (handoff) clearHandoff(handoff.seq)
    startForm({})
  }

  return (
    <>
      <PageHeader title="Add" />
      <PageBody className="mx-auto w-full max-w-6xl">
        <PageTabs
          tabs={ADD_TABS.map((value) => ({ value, label: ADD_TAB_LABEL[value] }))}
          value={tab === 'many' ? 'many' : 'one'}
        >
          <TabsContent value="one" className="mt-4">
            <AddForm
              key={formKey}
              naming={handoff?.kind === 'naming' ? handoff.row : null}
              reAdd={handoff?.kind === 'reAdd' ? handoff.row : null}
              sent={sent?.seq === shownSeq ? sent : null}
              onEdit={() => setEdited(true)}
              onDone={done}
              onViewDownloads={() => void navigate({ to: '/downloads', search: { tab: 'active' } })}
              // After an add or Clear the form starts again empty, ready for the next link.
              autoFocus={formKey > 0 && handoff === null && shownSeq === null}
            />
          </TabsContent>
          <TabsContent value="many" className="mt-4">
            <BulkPaste />
          </TabsContent>
        </PageTabs>
        {incoming && busy && choice === 'ask' && (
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
 * the form and drop the sent link. "Remember my choice" makes either button the
 * answer from then on (Settings changes it back). */
function ReplaceDialog({ sent, onReplace, onKeep }: { sent: Sent; onReplace: () => void; onKeep: () => void }) {
  const [remember, setRemember] = useState(false)
  const setReplaceChoice = useSetReplaceChoice()
  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        // Keep the form (and Esc, which is the same answer).
        if (open) return
        if (remember) setReplaceChoice('keep')
        onKeep()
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
        <Field orientation="horizontal">
          <Checkbox id="replace-remember" checked={remember} onCheckedChange={setRemember} />
          <FieldLabel htmlFor="replace-remember" className="font-normal">
            Remember my choice
          </FieldLabel>
        </Field>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep the form</AlertDialogCancel>
          <AlertDialogAction
            {...PRIMARY_ACTION}
            onClick={() => {
              if (remember) setReplaceChoice('replace')
              onReplace()
            }}
          >
            Replace
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
