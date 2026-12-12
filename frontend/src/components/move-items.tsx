import { ArrowDown, ArrowDownToLine, ArrowUp, ArrowUpToLine } from 'lucide-react'
import type { MoveTo } from '@/api/models'
import { ContextMenuItem } from '@/components/ui/context-menu'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'

const MOVES = [
  { to: 'top', label: 'Move to top', icon: ArrowUpToLine },
  { to: 'up', label: 'Move up', icon: ArrowUp },
  { to: 'down', label: 'Move down', icon: ArrowDown },
  { to: 'bottom', label: 'Move to bottom', icon: ArrowDownToLine },
] as const satisfies readonly { to: MoveTo; label: string; icon: unknown }[]

/** Where an item stands in its line: the first can't go up, the last can't go down. */
export interface Place {
  index: number
  count: number
}

interface MoveItemsProps {
  place: Place
  onMove: (to: MoveTo) => void
  disabled?: boolean
}

function moveDisabled(to: MoveTo, { index, count }: Place): boolean {
  return to === 'top' || to === 'up' ? index === 0 : index === count - 1
}

/** Move to top / up / down / bottom, for a waiting item's ⋯ menu. */
export function DropdownMoveItems({ place, onMove, disabled }: MoveItemsProps) {
  return MOVES.map(({ to, label, icon: Icon }) => (
    <DropdownMenuItem key={to} disabled={disabled || moveDisabled(to, place)} onClick={() => onMove(to)}>
      <Icon />
      {label}
    </DropdownMenuItem>
  ))
}

/** The same moves, for the item's right-click menu. */
export function ContextMoveItems({ place, onMove, disabled }: MoveItemsProps) {
  return MOVES.map(({ to, label, icon: Icon }) => (
    <ContextMenuItem key={to} disabled={disabled || moveDisabled(to, place)} onClick={() => onMove(to)}>
      <Icon />
      {label}
    </ContextMenuItem>
  ))
}
