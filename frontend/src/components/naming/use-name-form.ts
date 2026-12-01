import { zodResolver } from '@hookform/resolvers/zod'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useForm, useWatch } from 'react-hook-form'
import { z } from 'zod'
import { endpoints } from '@/api/endpoints'
import { useDebouncedValue } from '@/hooks/use-debounced-value'
import type { NameValues } from './name-fields'

const schema = z.object({ people: z.string(), title: z.string(), collection: z.string() })

interface Options {
  /** The library video being renamed, so the preview doesn't call it a duplicate of itself. */
  path?: string
}

/**
 * The state behind a rename-style form (the video dialog, Keep both, the merge's name): the
 * three fields in react-hook-form, and the server's verdict on them (`/api/name/fields`, blanks
 * filled with "Unknown" as a rename does) as a query keyed by what was asked. `settled` is
 * true once the verdict is for the fields as they are now, so a form can hold its save button
 * back until then. The form holds no naming rules.
 */
export function useNameForm(initial: NameValues, { path }: Options = {}) {
  const form = useForm<NameValues>({ resolver: zodResolver(schema), defaultValues: initial })
  const [people, title, collection] = useWatch({ control: form.control, name: ['people', 'title', 'collection'] })
  const values: NameValues = { people, title, collection }

  // Debounced as a string: a fresh object each render would never settle.
  const asked = JSON.parse(useDebouncedValue(JSON.stringify(values), 150)) as NameValues
  const answer = useQuery({
    queryKey: ['name', 'fields', 'rename', path ?? null, asked],
    queryFn: async () => ({ asked, draft: await endpoints.nameFields({ ...asked, fill_unknown: true, path }) }),
    placeholderData: keepPreviousData,
  })

  const edit = (patch: Partial<NameValues>) => {
    for (const [name, value] of Object.entries(patch) as [keyof NameValues, string][]) form.setValue(name, value)
  }
  const settled =
    answer.data !== undefined &&
    answer.data.asked.people === people &&
    answer.data.asked.title === title &&
    answer.data.asked.collection === collection

  return {
    form,
    values,
    edit,
    draft: answer.data?.draft,
    /** The title the verdict's pills were worked out on. */
    basis: answer.data?.asked.title,
    settled,
  }
}
