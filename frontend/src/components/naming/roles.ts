import type { Role } from '@/api/models'

export const ROLES: readonly { role: Role; key: string; label: string }[] = [
  { role: 'people', key: 'P', label: 'people' },
  { role: 'title', key: 'T', label: 'title' },
  { role: 'collection', key: 'C', label: 'collection' },
  { role: 'skip', key: '×', label: 'skip' },
]

/** A segment's role, changed by the user: there is one collection, so picking a new one
 * makes the previous one part of the title (as the server's `set_role` does). */
export function withRole(roles: Role[], index: number, role: Role): Role[] {
  return roles.map((r, i) => (i === index ? role : role === 'collection' && r === 'collection' ? 'title' : r))
}
