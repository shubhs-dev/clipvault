import { createContext, use, type ReactNode } from 'react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
} from '@/components/ui/drawer'
import { useIsPhone } from '@/hooks/use-phone'
import { cn } from '@/lib/utils'

const PhoneContext = createContext(false)

interface RootProps {
  onOpenChange: (open: boolean) => void
  children: ReactNode
}

/**
 * A dialog on desktop, a bottom drawer (swipe down to close) on phones: the big forms (a
 * video, a merge) get the whole width and the thumb's reach there. Always open: its owner
 * mounts it to show it. The parts below pick their dialog or drawer half by the same answer.
 */
export function ResponsiveDialog({ onOpenChange, children }: RootProps) {
  const phone = useIsPhone()
  return (
    <PhoneContext value={phone}>
      {phone ? (
        <Drawer open onOpenChange={onOpenChange} showSwipeHandle>
          {children}
        </Drawer>
      ) : (
        <Dialog open onOpenChange={onOpenChange}>
          {children}
        </Dialog>
      )}
    </PhoneContext>
  )
}

/** The popup: a column whose body scrolls between a fixed header and footer. `className`
 * sizes the desktop dialog (the drawer is the screen's width). */
export function ResponsiveDialogContent({ className, children }: { className?: string; children: ReactNode }) {
  return use(PhoneContext) ? (
    <DrawerContent>{children}</DrawerContent>
  ) : (
    <DialogContent className={cn('flex max-h-[90dvh] flex-col gap-4', className)}>{children}</DialogContent>
  )
}

export function ResponsiveDialogHeader({ children }: { children: ReactNode }) {
  return use(PhoneContext) ? <DrawerHeader>{children}</DrawerHeader> : <DialogHeader>{children}</DialogHeader>
}

export function ResponsiveDialogTitle({ className, children }: { className?: string; children: ReactNode }) {
  return use(PhoneContext) ? (
    <DrawerTitle className={className}>{children}</DrawerTitle>
  ) : (
    <DialogTitle className={className}>{children}</DialogTitle>
  )
}

export function ResponsiveDialogDescription({ className, children }: { className?: string; children: ReactNode }) {
  return use(PhoneContext) ? (
    <DrawerDescription className={className}>{children}</DrawerDescription>
  ) : (
    <DialogDescription className={className}>{children}</DialogDescription>
  )
}

/** What scrolls: everything between the header and the footer. */
export function ResponsiveDialogBody({ className, children }: { className?: string; children: ReactNode }) {
  const phone = use(PhoneContext)
  return (
    <div className={cn('min-h-0 flex-1 overflow-y-auto', phone ? 'p-4' : '-mx-6 px-6 pb-1', className)}>{children}</div>
  )
}

/** The pinned action bar, in the muted band the app's forms share. */
export function ResponsiveDialogFooter({ className, children }: { className?: string; children: ReactNode }) {
  return use(PhoneContext) ? (
    <DrawerFooter
      // Main action on top, as the dialog footer's column puts it on phones.
      className={cn(
        'flex-col-reverse rounded-b-[inherit] border-t bg-muted/50 pt-4 pb-[calc(1rem+env(safe-area-inset-bottom))]',
        className,
      )}
    >
      {children}
    </DrawerFooter>
  ) : (
    <DialogFooter className={cn('-mx-6 -mb-6 shrink-0 rounded-b-[inherit] border-t bg-muted/50 px-6 py-4', className)}>
      {children}
    </DialogFooter>
  )
}
