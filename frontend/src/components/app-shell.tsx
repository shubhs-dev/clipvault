import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link, Outlet, useRouter } from '@tanstack/react-router'
import { Download, Film, Inbox, LogOut } from 'lucide-react'
import { endpoints } from '@/api/endpoints'
import { useEvents } from '@/api/events'
import { useReviewCount } from '@/api/queries'
import { endSession } from '@/lib/session'
import { ThemeToggle } from '@/components/theme-toggle'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'

const NAV = [
  { to: '/downloads', label: 'Downloads', icon: Download },
  { to: '/library', label: 'Library', icon: Film },
  { to: '/review', label: 'Review', icon: Inbox },
] as const

function NavLinks({ layout }: { layout: 'side' | 'bottom' }) {
  const reviewCount = useReviewCount() ?? 0
  return NAV.map(({ to, label, icon: Icon }) => (
    <Link
      key={to}
      to={to}
      className={
        layout === 'bottom'
          ? 'text-muted-foreground data-[status=active]:text-foreground relative flex flex-1 flex-col items-center gap-0.5 py-2 text-xs'
          : 'text-muted-foreground hover:bg-muted data-[status=active]:bg-muted data-[status=active]:text-foreground flex items-center gap-2 rounded-md px-3 py-2 text-sm'
      }
    >
      <Icon className="size-5 md:size-4" />
      <span>{label}</span>
      {to === '/review' && reviewCount > 0 && (
        <Badge variant="destructive" className={layout === 'bottom' ? 'absolute top-1 right-1/4' : 'ml-auto'}>
          {reviewCount}
        </Badge>
      )}
    </Link>
  ))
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
      <aside className="bg-card hidden w-56 shrink-0 flex-col gap-1 border-r p-3 md:flex">
        <div className="px-3 py-2 text-lg font-semibold">clipvault</div>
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
        <span className="font-semibold">clipvault</span>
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
