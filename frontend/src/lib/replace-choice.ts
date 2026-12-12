// What the Add page does when a link comes from the browser (video-helper) while the form holds
// one not yet added: ask, replace the form, or keep it and drop the link. Kept in
// localStorage: a preference of this browser, set from the dialog's "Remember my choice" or
// in Settings.
import { useSyncExternalStore } from 'react'

export type ReplaceChoice = 'ask' | 'replace' | 'keep'

export const REPLACE_CHOICE_KEY = 'clipvault.sent-replace'
const CHOICES: readonly ReplaceChoice[] = ['ask', 'replace', 'keep']

const listeners = new Set<() => void>()

export function getReplaceChoice(): ReplaceChoice {
  try {
    const stored = localStorage.getItem(REPLACE_CHOICE_KEY)
    return CHOICES.find((c) => c === stored) ?? 'ask'
  } catch {
    return 'ask'
  }
}

export function setReplaceChoice(choice: ReplaceChoice): void {
  try {
    if (choice === 'ask') localStorage.removeItem(REPLACE_CHOICE_KEY)
    else localStorage.setItem(REPLACE_CHOICE_KEY, choice)
  } catch {
    // Storage refused (private mode): the choice isn't kept, and the page goes on asking.
  }
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useReplaceChoice(): ReplaceChoice {
  return useSyncExternalStore(subscribe, getReplaceChoice)
}
