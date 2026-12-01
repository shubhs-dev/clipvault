import type { QueryClient } from '@tanstack/react-query'
import {
  createRootRouteWithContext,
  createRoute,
  createRouter,
  Outlet,
  redirect,
  useRouterState,
} from '@tanstack/react-router'
import { setUnauthorizedHandler } from '@/api/client'
import type { LibraryView } from '@/api/types'
import { AppShell } from '@/components/app-shell'
import { DownloadsPage } from '@/routes/downloads'
import { LibraryPage } from '@/routes/library'
import { LoginPage } from '@/routes/login'
import { ReviewPage } from '@/routes/review'

interface RouterContext {
  queryClient: QueryClient
}

// /login is bare; every other page sits in the shell (which also owns the event stream, so
// it is not opened before signing in).
function Root() {
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  return pathname === '/login' ? <Outlet /> : <AppShell />
}

const rootRoute = createRootRouteWithContext<RouterContext>()({ component: Root })

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  beforeLoad: () => {
    throw redirect({ to: '/downloads' })
  },
})
const downloadsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/downloads',
  component: DownloadsPage,
})

const VIEWS: readonly LibraryView[] = ['all', 'unnamed', 'duplicates', 'review']
const text = (v: unknown) => (typeof v === 'string' && v ? v : undefined)

const libraryRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/library',
  validateSearch: (search: Record<string, unknown>) => ({
    view: VIEWS.find((v) => v === search.view),
    q: text(search.q),
    person: text(search.person),
    collection: text(search.collection),
    tag: text(search.tag),
    resolution: text(search.resolution),
    sort: text(search.sort),
  }),
  component: LibraryPage,
})
const reviewRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/review',
  component: ReviewPage,
})
const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/login',
  component: LoginPage,
})

const routeTree = rootRoute.addChildren([indexRoute, downloadsRoute, libraryRoute, reviewRoute, loginRoute])

export function createAppRouter(queryClient: QueryClient) {
  const router = createRouter({ routeTree, context: { queryClient }, defaultPreload: 'intent' })
  setUnauthorizedHandler(() => {
    if (router.state.location.pathname !== '/login') void router.navigate({ to: '/login' })
  })
  return router
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof createAppRouter>
  }
}
