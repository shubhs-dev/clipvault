import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { endpoints } from '@/api/endpoints'
import { keys } from '@/api/keys'
import { useDebouncedValue } from '@/hooks/use-debounced-value'

/** The library's people or collections matching what's being typed (`/api/suggest`), without
 * the name already typed in full. */
export function useSuggestions(kind: 'people' | 'collections', typed: string): string[] {
  const word = typed.trim()
  const query = useDebouncedValue(word, 120)
  const { data = [] } = useQuery({
    queryKey: keys.suggest(kind, query),
    queryFn: () => endpoints.suggest(kind, query),
    enabled: query.length > 0,
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  })
  return query && word ? data.filter((s) => s.toLowerCase() !== word.toLowerCase()) : []
}
