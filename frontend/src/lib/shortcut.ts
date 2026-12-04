// ⌘/Ctrl+Enter submits a form from any field, a textarea included (the Add page's two forms).

/** The modifier key's name on this device, for the hint beside the button. */
export const MOD_KEY = /Mac|iPhone|iPad/.test(navigator.userAgent) ? '⌘' : 'Ctrl'

export const isSubmitShortcut = (e: { key: string; metaKey: boolean; ctrlKey: boolean }) =>
  e.key === 'Enter' && (e.metaKey || e.ctrlKey)
