// What the Add page does when a link comes from the browser (the extension) while the form holds
// one not yet added: ask, replace the form, or keep it and drop the link. Kept on the server
// (config.json), set from the dialog's "Remember my choice" or in Settings.
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { endpoints } from '@/api/endpoints'
import { keys } from '@/api/keys'
import type { SentLinkChoice, State } from '@/api/models'
import { useLiveSelect } from '@/api/queries'

export type ReplaceChoice = SentLinkChoice

const choiceOf = (s: State): ReplaceChoice => s.sent_link ?? 'ask'

/** The remembered answer; undefined until the server's state is in. */
export function useReplaceChoice(): ReplaceChoice | undefined {
  return useLiveSelect(choiceOf)
}

/** Remember an answer. It applies at once, before the server's next state confirms it. */
export function useSetReplaceChoice(): (choice: ReplaceChoice) => void {
  const queryClient = useQueryClient()
  const show = (choice: ReplaceChoice) =>
    queryClient.setQueryData<State>(keys.state, (s) => s && { ...s, sent_link: choice })
  const { mutate } = useMutation({
    mutationFn: endpoints.setSentLink,
    onMutate: (choice) => {
      const state = queryClient.getQueryData<State>(keys.state)
      show(choice)
      return state && choiceOf(state)
    },
    onError: (_error, _choice, before) => {
      if (before) show(before)
    },
  })
  return mutate
}
