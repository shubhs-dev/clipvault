import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link, Outlet, useRouter } from '@tanstack/react-router'
import { Cpu, Download, Film, Inbox, LogOut, Plus } from 'lucide-react'
import { endpoints } from '@/api/endpoints'
import { useEvents } from '@/api/events'
import type { State } from '@/api/models'
import { useConnected, useLiveSelect, useReviewCount } from '@/api/queries'
import { endSession } from '@/lib/session'
import { ActivityBadge, DownloadsSummary, EncodingSummary, TabTitle } from '@/components/nav-activity'
import { ThemeToggle } from '@/components/theme-toggle'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'

const NAV = [
  { to: '/add', label: 'Add', icon: Plus },
  { to: '/downloads', label: 'Downloads', icon: Download },
  { to: '/encoding', label: 'Encoding', icon: Cpu },
  { to: '/library', label: 'Library', icon: Film },
  { to: '/review', label: 'Review', icon: Inbox },
] as const

const isDownloadOnly = (s: State) => s.mode === 'download-only'

/** The pages. The sidebar shows what the downloads and the encoder are doing under their
 * items; the bottom nav, a percent on their icons. No Encoding in download-only mode. */
export function NavLinks({ layout }: { layout: 'side' | 'bottom' }) {
  const reviewCount = useReviewCount() ?? 0
  const downloadOnly = useLiveSelect(isDownloadOnly)
  return NAV.filter(({ to }) => !(to === '/encoding' && downloadOnly)).map(({ to, label, icon: Icon }) => (
    <div key={to} className={layout === 'bottom' ? 'flex min-w-0 flex-1' : 'flex flex-col gap-1'}>
      <Link
        to={to}
        className={
          layout === 'bottom'
            ? 'text-muted-foreground data-[status=active]:text-foreground relative flex min-w-0 flex-1 flex-col items-center gap-0.5 py-2 text-xs'
            : 'text-muted-foreground hover:bg-muted data-[status=active]:bg-muted data-[status=active]:text-foreground flex items-center gap-2 rounded-md px-3 py-2 text-sm'
        }
      >
        <Icon className="size-5 md:size-4" />
        <span className="max-w-full truncate">{label}</span>
        {to === '/review' && reviewCount > 0 && (
          <Badge variant="destructive" className={layout === 'bottom' ? 'absolute top-0.5 left-1/2 ml-2' : 'ml-auto'}>
            {reviewCount}
          </Badge>
        )}
        {layout === 'bottom' && to === '/downloads' && <ActivityBadge page="downloads" />}
        {layout === 'bottom' && to === '/encoding' && <ActivityBadge page="encoding" />}
      </Link>
      {layout === 'side' && to === '/downloads' && <DownloadsSummary />}
      {layout === 'side' && to === '/encoding' && <EncodingSummary />}
    </div>
  ))
}

const libraryOf = (s: State) => ({ downloadOnly: s.mode === 'download-only', name: s.library_name, target: s.target })

/** Which library this is (or download-only mode), and whether live updates are arriving. */
function LibraryStatus() {
  const library = useLiveSelect(libraryOf)
  const connected = useConnected()
  return (
    <span className="flex min-w-0 items-center gap-2">
      <span
        role="status"
        aria-label={connected === false ? 'Reconnecting' : 'Live'}
        title={connected === false ? 'Reconnecting…' : 'Live updates'}
        className={connected === false ? 'bg-destructive size-2 shrink-0 animate-pulse rounded-full' : 'bg-primary/60 size-2 shrink-0 rounded-full'}
      />
      {library && (
        <Badge variant={library.downloadOnly ? 'outline' : 'secondary'} className="max-w-40 truncate" title={library.target}>
          {library.downloadOnly ? 'download only' : library.name}
        </Badge>
      )}
    </span>
  )
}

export function AppShell() {
  useEvents()

  const queryClient = useQueryClient()
  const router = useRouter()
  const { mutate: logout } = useMutation({
    mutationFn: endpoints.logout,
    onSuccess: () => endSession(queryClient, router),
  })

  return (
    <div className="flex min-h-dvh flex-col md:flex-row">
      <TabTitle />
      <aside className="bg-card hidden w-56 shrink-0 flex-col gap-1 border-r p-3 md:flex">
        <div className="flex flex-col gap-1 px-3 py-2">
          <span className="text-lg font-semibold">clipvault</span>
          <LibraryStatus />
        </div>
        <nav className="flex flex-col gap-1">
          <NavLinks layout="side" />
        </nav>
        <div className="mt-auto flex items-center justify-between">
          <ThemeToggle />
          <Button variant="ghost" size="icon" aria-label="Log out" onClick={() => logout()}>
            <LogOut className="size-4" />
          </Button>
        </div>
      </aside>

      <header className="bg-card sticky top-0 z-10 flex items-center justify-between border-b px-4 py-2 md:hidden">
        <span className="flex min-w-0 items-center gap-2">
          <span className="font-semibold">clipvault</span>
          <LibraryStatus />
        </span>
        <div className="flex">
          <ThemeToggle />
          <Button variant="ghost" size="icon" aria-label="Log out" onClick={() => logout()}>
            <LogOut className="size-4" />
          </Button>
        </div>
      </header>

      <main className="min-w-0 flex-1 p-4 pb-24 md:p-6 md:pb-6">
        <Outlet />
      </main>

      <nav className="bg-card fixed inset-x-0 bottom-0 z-10 flex border-t pb-[env(safe-area-inset-bottom)] md:hidden">
        <NavLinks layout="bottom" />
      </nav>
    </div>
  )
}
