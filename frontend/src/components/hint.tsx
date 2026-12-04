import type { ReactElement, ReactNode } from 'react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

interface HintProps {
  /** The tooltip's text; nothing shows a tooltip-less child. */
  label: ReactNode
  /** The element that shows the tooltip on hover and focus (it keeps its own accessible name). */
  children: ReactElement<Record<string, unknown>>
  side?: 'top' | 'right' | 'bottom' | 'left'
  /** Milliseconds before it opens: for elements repeated across a grid, so moving the mouse
   * over them doesn't flash a tooltip on each. */
  delay?: number
}

/** shadcn's Tooltip around one element, in place of a `title` attribute. Pointer and keyboard
 * only: phones don't hover, so nothing may depend on it. */
export function Hint({ label, children, side, delay }: HintProps) {
  if (!label) return children
  return (
    <Tooltip>
      <TooltipTrigger render={children} delay={delay} />
      <TooltipContent side={side}>{label}</TooltipContent>
    </Tooltip>
  )
}
