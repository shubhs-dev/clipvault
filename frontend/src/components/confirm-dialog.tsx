import { useMutation } from '@tanstack/react-query'
import { useState, type ReactElement, type ReactNode } from 'react'
import type { PendingEdit } from '@/api/models'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { ApiError } from '@/api/client'
import { DropWarning } from '@/components/pending/drop-warning'
import { FieldError } from '@/components/ui/field'
import { PRIMARY_ACTION } from '@/lib/dialog-shortcuts'

interface ConfirmDialogProps {
  /** The button that opens it (rendered through Base UI's `render`). Absent when something
   * else opens it (a menu item): then `open` and `onOpenChange` hold its state. */
  trigger?: ReactElement
  open?: boolean
  onOpenChange?: (open: boolean) => void
  title: string
  /** One line on what happens. */
  description: ReactNode
  /** The preview: exactly what will be changed, moved or removed. */
  children?: ReactNode
  confirmLabel: string
  cancelLabel?: string
  destructive?: boolean
  /** Runs on confirm; the dialog stays open, its buttons disabled, until it settles. A
   * failure is shown inside the dialog, which stays open to retry or cancel. One because the
   * action would drop pending edits shows them instead, and confirming again calls it with
   * their ids in `drop`, to pass on to the server. */
  onConfirm: (drop: number[]) => Promise<unknown>
}

/**
 * "Preview, then confirm": for anything that changes files or can't be undone from the page.
 * The dialog says what will happen and shows it before anything is sent.
 */
export function ConfirmDialog({
  trigger,
  open: controlled,
  onOpenChange,
  title,
  description,
  children,
  confirmLabel,
  cancelLabel = 'Cancel',
  destructive = false,
  onConfirm,
}: ConfirmDialogProps) {
  const [own, setOwn] = useState(false)
  const open = controlled ?? own
  const setOpen = (next: boolean) => {
    if (next !== open) action.reset()
    setOwn(next)
    onOpenChange?.(next)
  }
  const action = useMutation({
    mutationFn: onConfirm,
    meta: { quiet: true },
    onSuccess: () => setOpen(false),
  })
  const pending = action.error instanceof ApiError ? action.error.pending : undefined
  // Kept while the second try runs (which clears the error), so the warning doesn't blink away.
  const [asked, setAsked] = useState<PendingEdit[]>()
  const dropped = pending ?? (action.isPending ? asked : undefined)

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (action.isPending) return
        setOpen(next)
      }}
    >
      {trigger && <AlertDialogTrigger render={trigger} />}
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        {dropped ? <DropWarning edits={dropped} /> : children}
        {action.error && !pending && <FieldError>{action.error.message}</FieldError>}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={action.isPending}>
            {dropped ? `Keep the pending ${dropped.length === 1 ? 'edit' : 'edits'}` : cancelLabel}
          </AlertDialogCancel>
          <AlertDialogAction
            {...PRIMARY_ACTION}
            variant={destructive || dropped ? 'destructive' : 'default'}
            disabled={action.isPending}
            onClick={() => {
              setAsked(pending)
              action.mutate(pending?.map((e) => e.id) ?? [])
            }}
          >
            {dropped ? `Drop ${dropped.length === 1 ? 'it' : 'them'} and continue` : confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
