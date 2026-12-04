import { Grid2x2, Grid3x3, List, Square } from 'lucide-react'
import { Hint } from '@/components/hint'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { LAYOUT_LABEL, LAYOUTS, type Layout } from './layout'

const ICON = { list: List, 'grid-s': Grid3x3, 'grid-m': Grid2x2, 'grid-l': Square } as const

/** List, or a small, medium or large grid: the tab toolbar's layout picker. */
export function LayoutSwitch({ value, onChange }: { value: Layout; onChange: (layout: Layout) => void }) {
  return (
    <ToggleGroup
      variant="outline"
      size="sm"
      spacing={0}
      value={[value]}
      // Pressing the pressed one would clear the group: a layout is always chosen.
      onValueChange={(next) => next[0] && onChange(next[0] as Layout)}
      aria-label="Layout"
    >
      {LAYOUTS.map((layout) => {
        const Icon = ICON[layout]
        return (
          <Hint key={layout} label={LAYOUT_LABEL[layout]}>
            <ToggleGroupItem value={layout} aria-label={LAYOUT_LABEL[layout]}>
              <Icon />
            </ToggleGroupItem>
          </Hint>
        )
      })}
    </ToggleGroup>
  )
}
