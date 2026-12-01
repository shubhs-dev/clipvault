import { MutationCache, QueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { ApiError } from '@/api/client'

declare module '@tanstack/react-query' {
  interface Register {
    // `meta: { quiet: true }` on a mutation that shows its own error (a form) instead of a toast.
    mutationMeta: { quiet?: boolean }
  }
}

/** A failed write shows the server's message as a toast, unless the mutation handles it
 * itself. A 401 shows nothing: the page is already on its way to the login. */
export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } },
    mutationCache: new MutationCache({
      onError: (error, _variables, _context, mutation) => {
        if (mutation.meta?.quiet) return
        if (error instanceof ApiError && error.status === 401) return
        toast.error(error.message)
      },
    }),
  })
}
