import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

export type GridSize = 's' | 'm' | 'l'

const COLUMNS: Record<GridSize, string> = {
  s: 'grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-6 xl:grid-cols-8',
  m: 'grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5',
  l: 'grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3',
}

/** The grid every video list uses, in three sizes: medium is two columns on a phone and more as
 * the screen allows; small fits more, large fewer. */
export function CardGrid({ children, label, size = 'm' }: { children: ReactNode; label?: string; size?: GridSize }) {
  return (
    <ul aria-label={label} className={cn('grid', COLUMNS[size])}>
      {children}
    </ul>
  )
}
