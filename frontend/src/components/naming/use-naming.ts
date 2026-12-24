import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { useReducer, useState } from 'react'
import { toast } from 'sonner'
import { endpoints } from '@/api/endpoints'
import type { Draft, NameOut, Role } from '@/api/models'
import { useDebouncedValue } from '@/hooks/use-debounced-value'
import type { NameValues } from './name-fields'
import { withRole } from './roles'

const EMPTY: NameValues = { people: '', title: '', collection: '' }

/** How an edit came: typed (asked once the typing stops) or picked (a pill, a ×: asked at once). */
export type EditKind = 'typed' | 'picked'

interface NamingOptions {
  /** The fields to start from (a rename: the video's name as it is). */
  initial?: NameValues
  /** What the server fills a blank field with: a new download's Unknown/Clips, or a rename's
   * Unknown everywhere. */
  fill: 'download' | 'unknown'
  /** The library video being renamed, so it isn't called a duplicate of itself. */
  path?: string
  /** The add form: the page title to split, as typed, and the fields sent with the link
   * (laid over the split until a role is picked or the title changes). */
  split?: { pageTitle: string; named?: Partial<NameValues> | null }
  /** The user changed the name (a field, a pill, a role). */
  onEdit?: () => void
}

interface NamingState {
  /** split: the fields are what the page title's split gives; fields: typed or picked by hand. */
  mode: 'split' | 'fields'
  /** The segments' roles; null: the server guesses. */
  roles: Role[] | null
  /** Fields sent with the link, while they still apply. */
  named: Partial<NameValues>
  /** The fields, in `fields` mode. */
  values: NameValues
  /** The last edit was a pick: ask about it now, not once typing stops. */
  immediate: boolean
}

type Action =
  | { type: 'edit'; values: NameValues; immediate: boolean }
  | { type: 'roles'; roles: Role[] }
  | { type: 'newTitle' }
  | { type: 'useSplit' }
  | { type: 'retitle'; from: string; to: string }

function reducer(state: NamingState, action: Action): NamingState {
  switch (action.type) {
    case 'edit':
      return { ...state, mode: 'fields', values: action.values, immediate: action.immediate }
    case 'roles':
      return { ...state, mode: 'split', roles: action.roles, named: {}, immediate: true }
    case 'newTitle':
      return { ...state, mode: 'split', roles: null, named: {}, immediate: false }
    case 'useSplit':
      return { ...state, mode: 'split', immediate: true }
    case 'retitle':
      // Only while the Title still says what the change was worked out on.
      if (state.mode !== 'fields' || state.values.title !== action.from) return state
      return { ...state, values: { ...state.values, title: action.to }, immediate: true }
  }
}

const sameValues = (a: NameValues, b: NameValues) =>
  a.people === b.people && a.title === b.title && a.collection === b.collection

/**
 * The naming state behind every form that names a video (add, rename, Keep both, merge), and
 * the server's one answer for it. The form shows `values` in `NameFields`, the answer's name in
 * `NamePreview`, and on the add form the page title's segments; every change goes through the
 * actions here, so each form behaves the same. Holds no naming rules: the server makes the name.
 *
 * The values come from one place at a time: the page title's split (`/api/name`, which also
 * answers the fields it gives) or the fields as typed (`/api/name/fields`). An answer is shown
 * once it is for what's in the fields; until then the last one shown stays, so a click never
 * blanks the preview or brings an older answer back.
 */
export function useNaming({ initial = EMPTY, fill, path, split, onEdit }: NamingOptions) {
  const [state, dispatch] = useReducer(reducer, undefined, (): NamingState => ({
    mode: split ? 'split' : 'fields',
    roles: null,
    named: split?.named ?? {},
    values: initial,
    immediate: true,
  }))

  // The split: asked whenever there is something to split, also while the fields are typed
  // (the segments stay on screen, marked as no longer followed).
  const pageTitle = split?.pageTitle ?? ''
  const askedTitle = useDebouncedValue(pageTitle, 150)
  const named = Object.keys(state.named).length > 0 ? state.named : null
  const hasSplit = split !== undefined && (askedTitle.trim() !== '' || named !== null)
  const splitQuery = useQuery({
    queryKey: ['name', askedTitle, state.roles, named, fill],
    queryFn: () => endpoints.name(askedTitle, state.roles, named, fill === 'download'),
    enabled: hasSplit,
    placeholderData: keepPreviousData,
  })
  const splitAnswer: NameOut | undefined = hasSplit ? splitQuery.data : undefined
  const following = state.mode === 'split' && split !== undefined
  const values: NameValues = following ? (splitAnswer?.fields ?? EMPTY) : state.values

  // The fields as typed. Debounced as a string: a fresh object each render would never settle.
  const debounced = JSON.parse(useDebouncedValue(JSON.stringify(values), 150)) as NameValues
  const asked = state.immediate ? values : debounced
  const fieldsQuery = useQuery({
    queryKey: ['name', 'fields', fill, path ?? null, asked],
    queryFn: async () => ({
      asked,
      draft: await endpoints.nameFields({
        ...asked,
        ...(fill === 'download' ? { fill_download: true } : { fill_unknown: true }),
        path,
      }),
    }),
    enabled: !following,
    placeholderData: keepPreviousData,
  })

  // The answer for what's in the fields now, if it has come.
  const splitSettled = splitAnswer !== undefined && !splitQuery.isPlaceholderData && askedTitle === pageTitle
  const current: { draft: Draft; basis: string } | undefined = following
    ? splitSettled
      ? { draft: splitAnswer, basis: splitAnswer.fields.title }
      : undefined
    : fieldsQuery.data && !fieldsQuery.isPlaceholderData && sameValues(fieldsQuery.data.asked, values)
      ? { draft: fieldsQuery.data.draft, basis: fieldsQuery.data.asked.title }
      : undefined
  const [last, setLast] = useState(current)
  if (current && (current.draft !== last?.draft || current.basis !== last?.basis)) setLast(current)
  const shown = current ?? last

  const edit = (patch: Partial<NameValues>, how: EditKind = 'picked') => {
    dispatch({ type: 'edit', values: { ...values, ...patch }, immediate: how === 'picked' })
    onEdit?.()
  }

  const queryClient = useQueryClient()
  /** A person ignored: out of People and the Title now, and skipped from now on (the server's
   * list, which Settings shows). */
  const ignorePerson = (name: string) => {
    const left = (shown?.draft.people ?? []).map((p) => p.text).filter((p) => p !== name)
    const title = values.title
    edit({ people: left.join(', ') })
    endpoints.rememberSkip(name, title).then(
      (answer) => {
        // Out of the Title too, unless it was edited meanwhile.
        if (answer.title !== null) dispatch({ type: 'retitle', from: title, to: answer.title })
        return queryClient.invalidateQueries({ queryKey: ['name'] })
      },
      () => toast.error(`Couldn't remember to skip ${name}; it's out of this name only.`),
    )
  }

  return {
    /** The fields as they show. */
    values,
    /** The server's answer to show (the last one, until the one for `values` comes). */
    draft: shown?.draft,
    /** The title the answer's pills were worked out on. */
    basis: shown?.basis,
    /** The answer is the one for the fields as they are now: a form may save. */
    settled: current !== undefined,
    /** The page title's split (add form): its segments, and whether the fields follow it. */
    segments: splitAnswer?.segments ?? [],
    following,
    /** There's a page title (or sent fields) to name from. */
    hasSplit,
    /** The roles to save with (so the server can remember what was skipped). */
    roles: splitAnswer ? splitAnswer.segments.map((s) => s.role) : null,
    edit,
    ignorePerson,
    /** A segment's role picked: the fields follow the split again, with those roles. */
    pickRole: (index: number, role: Role) => {
      if (!splitAnswer) return
      dispatch({
        type: 'roles',
        roles: withRole(
          splitAnswer.segments.map((s) => s.role),
          index,
          role,
        ),
      })
      onEdit?.()
    },
    /** Drop the typed fields: follow the split again. */
    useSplit: () => {
      dispatch({ type: 'useSplit' })
      onEdit?.()
    },
    /** The page title changed: a fresh guess, followed. */
    newTitle: () => dispatch({ type: 'newTitle' }),
    /** Name it by hand, with nothing to split. */
    nameYourself: () => dispatch({ type: 'edit', values, immediate: true }),
  }
}

export type Naming = ReturnType<typeof useNaming>
