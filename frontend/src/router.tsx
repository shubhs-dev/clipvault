import type { QueryClient } from '@tanstack/react-query'
import { createRootRouteWithContext, createRoute, createRouter, Outlet, redirect } from '@tanstack/react-router'
import { setUnauthorizedHandler } from '@/api/client'
import type { LibraryView } from '@/api/models'
import { meQuery } from '@/api/queries'
import { AppShell } from '@/components/app-shell'
import { RouteError } from '@/components/route-error'
import { endSession } from '@/lib/session'
import { DownloadsPage } from '@/routes/downloads'
import { LibraryPage } from '@/routes/library'
import { LoginPage } from '@/routes/login'
import { ReviewPage } from '@/routes/review'

interface RouterContext {
  queryClient: QueryClient
}

const rootRoute = createRootRouteWithContext<RouterContext>()({ component: Outlet })

// Every page but /login sits in the shell, which also owns the event stream, so the stream is
// never opened before logging in. /api/me answers whether this browser is logged in.
const appRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: '_app',
  beforeLoad: async ({ context }) => {
    const me = await context.queryClient.ensureQueryData(meQuery)
    if (!me.logged_in) throw redirect({ to: '/login' })
  },
  component: AppShell,
  errorComponent: RouteError,
})

const indexRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/',
  beforeLoad: () => {
    throw redirect({ to: '/downloads' })
  },
})
const downloadsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/downloads',
  component: DownloadsPage,
})

const VIEWS: readonly LibraryView[] = ['all', 'unnamed', 'duplicates', 'review']
const text = (v: unknown) => (typeof v === 'string' && v ? v : undefined)

const libraryRoute = createRoute({
  getParentRoute: () => appRoute,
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
  getParentRoute: () => appRoute,
  path: '/review',
  component: ReviewPage,
})
const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/login',
  beforeLoad: async ({ context }) => {
    const me = await context.queryClient.ensureQueryData(meQuery)
    if (me.logged_in) throw redirect({ to: '/downloads' })
  },
  component: LoginPage,
  errorComponent: RouteError,
})

const routeTree = rootRoute.addChildren([
  appRoute.addChildren([indexRoute, downloadsRoute, libraryRoute, reviewRoute]),
  loginRoute,
])

export function createAppRouter(queryClient: QueryClient) {
  const router = createRouter({ routeTree, context: { queryClient }, defaultPreload: 'intent' })
  setUnauthorizedHandler(() => {
    if (router.state.location.pathname !== '/login') endSession(queryClient, router)
  })
  return router
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof createAppRouter>
  }
}
