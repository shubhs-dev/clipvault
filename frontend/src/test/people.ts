import { screen } from '@testing-library/react'

/** What the People field holds, as the form keeps it: its pills, then what's being typed. */
export function peopleShown(): string {
  const input = screen.getByLabelText<HTMLInputElement>('People')
  const pills = [...input.parentElement!.querySelectorAll('[data-slot="combobox-chip"]')]
  return [...pills.map((pill) => pill.getAttribute('aria-label')), input.value].filter(Boolean).join(', ')
}
