import type { ReactNode } from 'react'
import { CommandMenuHeaderButton } from '@/components/command-menu'
import { Separator } from '@/components/ui/separator'
import { SidebarTrigger } from '@/components/ui/sidebar'
import { cn } from '@/lib/utils'

/** The slim bar at the top of every page, inside the inset: the sidebar's toggle (the sheet's,
 * on phones), the page's title, and its page-level actions on the right (plus, on phones, the
 * command menu's search button). Sticks while the page scrolls. */
export function PageHeader({ title, children }: { title: ReactNode; children?: ReactNode }) {
  return (
    <header className="bg-background/95 supports-backdrop-filter:bg-background/80 sticky top-0 z-10 flex h-12 shrink-0 items-center gap-2 border-b px-4 backdrop-blur md:rounded-t-2xl lg:px-6">
      <SidebarTrigger className="-ml-1" />
      <Separator orientation="vertical" className="mx-1 data-vertical:h-4 data-vertical:self-center" />
      <h1 className="flex min-w-0 items-center gap-2 truncate text-base font-medium">{title}</h1>
      <div className="ml-auto flex shrink-0 items-center gap-2">
        {children}
        <CommandMenuHeaderButton />
      </div>
    </header>
  )
}

/** The page's content under its header: the padding, and room for the phone's bottom nav. */
export function PageBody({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn('flex flex-1 flex-col gap-4 p-4 pb-24 md:p-6 md:pb-6', className)}>{children}</div>
}
