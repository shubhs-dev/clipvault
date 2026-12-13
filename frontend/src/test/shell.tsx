import type { ReactNode } from 'react'
import { SidebarProvider } from '@/components/ui/sidebar'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useDialogShortcuts } from '@/lib/dialog-shortcuts'

/** What the app shell gives every page: the sidebar's context (each page's header holds its
 * toggle) and the tooltips'. */
export function Shell({ children }: { children: ReactNode }) {
  useDialogShortcuts()
  return (
    <TooltipProvider>
      <SidebarProvider>{children}</SidebarProvider>
    </TooltipProvider>
  )
}
