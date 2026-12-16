import { useEffect } from 'react'
import { isSubmitShortcut } from './shortcut'

/** Marks a dialog's main button: ⌘/Ctrl+Enter anywhere in the dialog presses it. Esc is the
 * other way out: it closes the dialog, as its Cancel (or Close) does. */
export const PRIMARY_ACTION = { 'data-primary-action': '' } as const

/** The open dialog on top: dialogs are portalled into the body in the order they opened, so a
 * confirm opened from a dialog comes after it. */
function topDialog(): Element | null {
  const open = document.querySelectorAll('[role="dialog"], [role="alertdialog"]')
  return open[open.length - 1] ?? null
}

/** Whether a dialog (or drawer, or confirm) is open: a page's own keys stay quiet then. */
export const dialogOpen = () => topDialog() !== null

/**
 * ⌘/Ctrl+Enter presses the top dialog's main button (PRIMARY_ACTION), from any field in it.
 * One listener for the whole app, so every dialog behaves alike; a dialog without a marked
 * button (the command menu) is left to its own keys. Pages that take ⌘/Ctrl+Enter themselves
 * (the Add form) stay quiet while a dialog is open.
 */
export function useDialogShortcuts() {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !isSubmitShortcut(e)) return
      const button = topDialog()?.querySelector<HTMLButtonElement>('[data-primary-action]')
      if (!button) return
      e.preventDefault()
      if (e.repeat || button.disabled || button.getAttribute('aria-disabled') === 'true') return
      button.click()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [])
}
