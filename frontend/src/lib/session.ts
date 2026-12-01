import type { QueryClient } from '@tanstack/react-query'

interface Navigator {
  navigate: (options: { to: '/login' }) => unknown
}

/** Forget everything the session could see (the login page then asks /api/me afresh), and go
 * to the login. After Log out, and whenever the server answers 401. */
export function endSession(queryClient: QueryClient, router: Navigator): void {
  queryClient.clear()
  void router.navigate({ to: '/login' })
}
