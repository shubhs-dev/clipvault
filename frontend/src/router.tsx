import type { QueryClient } from '@tanstack/react-query'
import {
  createRootRouteWithContext,
  createRoute,
  createRouter,
  lazyRouteComponent,
  Outlet,
  redirect,
} from '@tanstack/react-router'
import { setUnauthorizedHandler } from '@/api/client'
import { meQuery } from '@/api/queries'
import { AppShell } from '@/components/app-shell'
import { RouteError } from '@/components/route-error'
import { ADD_PATH, captureSendOnLoad, listenForSends } from '@/lib/sent'
import { endSession } from '@/lib/session'
import { ADD_TABS, DOWNLOAD_TABS, ENCODING_TABS, SETTINGS_TABS, tabSearch } from '@/lib/tabs'
import { parseSearch } from '@/routes/library/search'

interface RouterContext {
  queryClient: QueryClient
}

const rootRoute = createRootRouteWithContext<RouterContext>()({ component: Outlet })

// Each page is its own chunk, loaded when its route is first visited.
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
    throw redirect({ to: '/add' })
  },
})
const addRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/add',
  validateSearch: tabSearch(ADD_TABS),
  component: lazyRouteComponent(() => import('@/routes/add'), 'AddPage'),
})
const downloadsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/downloads',
  validateSearch: tabSearch(DOWNLOAD_TABS),
  component: lazyRouteComponent(() => import('@/routes/downloads'), 'DownloadsPage'),
})
const encodingRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/encoding',
  validateSearch: tabSearch(ENCODING_TABS),
  component: lazyRouteComponent(() => import('@/routes/encoding'), 'EncodingPage'),
})

const libraryRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/library',
  validateSearch: parseSearch,
  component: lazyRouteComponent(() => import('@/routes/library'), 'LibraryPage'),
})
const reviewRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/review',
  component: lazyRouteComponent(() => import('@/routes/review'), 'ReviewPage'),
})
const settingsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/settings',
  validateSearch: tabSearch(SETTINGS_TABS),
  component: lazyRouteComponent(() => import('@/routes/settings'), 'SettingsPage'),
})
const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/login',
  beforeLoad: async ({ context }) => {
    const me = await context.queryClient.ensureQueryData(meQuery)
    if (me.logged_in) throw redirect({ to: '/add' })
  },
  component: lazyRouteComponent(() => import('@/routes/login'), 'LoginPage'),
  errorComponent: RouteError,
})

const routeTree = rootRoute.addChildren([
  appRoute.addChildren([indexRoute, addRoute, downloadsRoute, encodingRoute, libraryRoute, reviewRoute, settingsRoute]),
  loginRoute,
])

export function createAppRouter(queryClient: QueryClient) {
  // A link sent from the browser extension comes off the address before the router reads it,
  // and the address becomes /add, whichever page the link was sent to.
  captureSendOnLoad()
  const router = createRouter({ routeTree, context: { queryClient }, defaultPreload: 'intent' })
  setUnauthorizedHandler(() => {
    if (router.state.location.pathname !== '/login') endSession(queryClient, router)
  })
  listenForSends(() => {
    if (router.state.location.pathname !== ADD_PATH) void router.navigate({ to: '/add' })
  })
  return router
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof createAppRouter>
  }
}
