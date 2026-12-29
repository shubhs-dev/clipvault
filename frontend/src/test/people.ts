import { screen } from '@testing-library/react'

/** What a field of pills holds, as the form keeps it: its pills, then what's being typed. */
function shown(label: string): string {
  const input = screen.getByLabelText<HTMLInputElement>(label)
  const pills = [...input.parentElement!.querySelectorAll('[data-slot="combobox-chip"]')]
  return [...pills.map((pill) => pill.getAttribute('aria-label')), input.value].filter(Boolean).join(', ')
}

export const peopleShown = () => shown('People')
export const collectionShown = () => shown('Collection')
