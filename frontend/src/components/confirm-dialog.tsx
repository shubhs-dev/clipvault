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

interface ConfirmDialogProps {
  /** The button that opens it (rendered through Base UI's `render`). */
  trigger: ReactElement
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
  title,
  description,
  children,
  confirmLabel,
  destructive = false,
  onConfirm,
}: ConfirmDialogProps) {
  const [open, setOpen] = useState(false)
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
      <AlertDialogTrigger render={trigger} />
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
