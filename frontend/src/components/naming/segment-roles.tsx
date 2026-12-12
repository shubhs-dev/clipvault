import type { Role, Segment } from '@/api/models'
import { Hint } from '@/components/hint'
import { Button } from '@/components/ui/button'
import { Item, ItemActions, ItemContent, ItemGroup, ItemTitle } from '@/components/ui/item'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { cn } from '@/lib/utils'
import { ROLES } from './roles'

const ORDER: Record<Role, number> = {
  people: 0,
  title: 1,
  collection: 2,
  skip: 3,
}

// Whole class names, so Tailwind sees them. The row takes the role's soft colour; the pressed
// toggle its strong one (title: the neutral grey, skip: the border colour).
const ROW: Record<Role, string> = {
  people: 'bg-role-people-muted',
  title: 'bg-muted',
  collection: 'bg-role-collection-muted',
  skip: 'border-dashed border-border bg-transparent',
}
const PRESSED: Record<Role, string> = {
  people: 'aria-pressed:border-role-people aria-pressed:bg-role-people aria-pressed:text-role-people-foreground',
  title: 'aria-pressed:border-muted-foreground aria-pressed:bg-muted-foreground aria-pressed:text-background',
  collection:
    'aria-pressed:border-role-collection aria-pressed:bg-role-collection aria-pressed:text-role-collection-foreground',
  skip: 'aria-pressed:border-border aria-pressed:bg-border aria-pressed:text-foreground',
}

interface SegmentRolesProps {
  segments: Segment[]
  onRole: (index: number, role: Role) => void
  /** The fields were edited by hand, so they no longer follow these roles: the segments dim,
   * and this puts the split's name back (as picking a role does). */
  onFollow?: () => void
}

/**
 * The page title's segments, each with its role. Listed people → title → collection →
 * skipped (the saved name's order), each role's in title order; `index` stays a segment's
 * position in the title, which is what roles are sent by.
 */
export function SegmentRoles({ segments, onRole, onFollow }: SegmentRolesProps) {
  const ordered = segments
    .map((segment, index) => ({ segment, index }))
    .sort((a, b) => ORDER[a.segment.role] - ORDER[b.segment.role] || a.index - b.index)

  return (
    <div className="flex flex-col gap-2">
      {onFollow && (
        <div className="text-muted-foreground flex flex-wrap items-center justify-between gap-2 text-sm">
          <span>The name is edited by hand.</span>
          <Button type="button" variant="outline" size="sm" onClick={onFollow}>
            Use the split again
          </Button>
        </div>
      )}
      <ItemGroup className={cn('gap-1 transition-opacity', onFollow && 'opacity-60')} aria-label="Segments">
        {ordered.map(({ segment, index }) => (
          <Item
            key={index}
            role="listitem"
            size="xs"
            data-role={segment.role}
            className={cn('flex-nowrap py-0.5 pr-0.5', ROW[segment.role])}
          >
            <ItemContent className="min-w-0">
              <Hint label={segment.site && "After the last | — usually the site's name"}>
                <ItemTitle
                  className={cn(
                    'line-clamp-none font-normal break-words',
                    segment.role === 'skip' && 'text-muted-foreground line-through',
                  )}
                >
                  {segment.text}
                </ItemTitle>
              </Hint>
            </ItemContent>
            <ItemActions>
              <ToggleGroup
                size="sm"
                variant="outline"
                spacing={0}
                value={[segment.role]}
                onValueChange={(value: string[]) => {
                  const role = ROLES.find((r) => r.role === value[0])?.role
                  if (role) onRole(index, role)
                }}
              >
                {ROLES.map(({ role, key, label }) => (
                  <ToggleGroupItem
                    key={role}
                    value={role}
                    aria-label={`${segment.text}: ${label}`}
                    className={cn('w-8', PRESSED[role])}
                  >
                    {key}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </ItemActions>
          </Item>
        ))}
      </ItemGroup>
    </div>
  )
}
