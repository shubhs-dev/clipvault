import { useMutation } from '@tanstack/react-query'
import { useState, type ReactElement, type ReactNode } from 'react'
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
  destructive?: boolean
  /** Runs on confirm; the dialog stays open, its buttons disabled, until it settles. A
   * failure is shown inside the dialog, which stays open to retry or cancel. */
  onConfirm: () => Promise<unknown>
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
  destructive = false,
  onConfirm,
}: ConfirmDialogProps) {
  const [own, setOwn] = useState(false)
  const open = controlled ?? own
  const setOpen = (next: boolean) => {
    setOwn(next)
    onOpenChange?.(next)
  }
  const action = useMutation({
    mutationFn: onConfirm,
    meta: { quiet: true },
    onSuccess: () => setOpen(false),
  })

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (action.isPending) return
        if (next) action.reset()
        setOpen(next)
      }}
    >
      {trigger && <AlertDialogTrigger render={trigger} />}
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        {children}
        {action.error && <FieldError>{action.error.message}</FieldError>}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={action.isPending}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            {...PRIMARY_ACTION}
            variant={destructive ? 'destructive' : 'default'}
            disabled={action.isPending}
            onClick={() => action.mutate()}
          >
            {confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
