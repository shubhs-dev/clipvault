import { DiskWarnings } from '@/components/disk-meter'
import { Link, Outlet } from '@tanstack/react-router'
import { Cpu, Download, Film, Inbox, Plus } from 'lucide-react'
import { useEvents } from '@/api/events'
import type { State } from '@/api/models'
import { useLiveSelect, useReviewCount } from '@/api/queries'
import { AppSidebar } from '@/components/app-sidebar'
import { CommandMenuProvider } from '@/components/command-menu'
import { ActivityBadge, TabTitle } from '@/components/nav-activity'
import { Badge } from '@/components/ui/badge'
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar'
import { useLibraryLinkSearch } from '@/lib/library-memory'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useDialogShortcuts } from '@/lib/dialog-shortcuts'

const BOTTOM_NAV = [
  { to: '/add', label: 'Add', icon: Plus },
  { to: '/downloads', label: 'Downloads', icon: Download },
  { to: '/encoding', label: 'Encoding', icon: Cpu },
  { to: '/library', label: 'Library', icon: Film },
  { to: '/review', label: 'Review', icon: Inbox },
] as const

const isDownloadOnly = (s: State) => s.mode === 'download-only'

/** The phone's bottom nav (quicker one-handed than the sidebar's sheet): the pages, with a
 * percent on Downloads and Encoding while they run. No Encoding in download-only mode. */
export function BottomNav() {
  const reviewCount = useReviewCount() ?? 0
  const downloadOnly = useLiveSelect(isDownloadOnly)
  const librarySearch = useLibraryLinkSearch()
  return (
    <nav
      aria-label="Pages"
      className="bg-sidebar fixed inset-x-0 bottom-0 z-20 flex border-t pb-[env(safe-area-inset-bottom)] md:hidden"
    >
      {BOTTOM_NAV.filter(({ to }) => !(to === '/encoding' && downloadOnly)).map(({ to, label, icon: Icon }) => (
        <Link
          key={to}
          to={to}
          search={to === '/library' ? librarySearch : undefined}
          className="text-muted-foreground data-[status=active]:text-foreground relative flex min-w-0 flex-1 flex-col items-center gap-0.5 py-2 text-xs"
        >
          <Icon className="size-5" />
          <span className="max-w-full truncate">{label}</span>
          {to === '/review' && reviewCount > 0 && (
            <Badge variant="destructive" className="absolute top-0.5 left-1/2 ml-2">
              {reviewCount}
            </Badge>
          )}
          {to === '/downloads' && <ActivityBadge page="downloads" />}
          {to === '/encoding' && <ActivityBadge page="encoding" />}
        </Link>
      ))}
    </nav>
  )
}

/** The sidebar's open/collapsed state as `SidebarProvider` last saved it in its cookie. */
function sidebarOpenAtStart(): boolean {
  return !document.cookie.split('; ').includes('sidebar_state=false')
}

/** Every page but the login: the sidebar, and the page in the inset beside it. Each page puts
 * its own `PageHeader` at the top of the inset. ⌘B / Ctrl+B collapses the sidebar to icons;
 * ⌘K / Ctrl+K opens the command menu. */
export function AppShell() {
  useEvents()
  useDialogShortcuts()

  return (
    <TooltipProvider>
      <CommandMenuProvider>
        <SidebarProvider defaultOpen={sidebarOpenAtStart()}>
          <TabTitle />
          <DiskWarnings />
          <AppSidebar />
          {/* On desktop the inset is its own scroller, so the page header sticks inside the
              rounded card instead of the card's top scrolling away. */}
          <SidebarInset className="min-w-0 md:h-[calc(100svh-1rem)] md:overflow-y-auto">
            <Outlet />
          </SidebarInset>
          <BottomNav />
        </SidebarProvider>
      </CommandMenuProvider>
    </TooltipProvider>
  )
}
