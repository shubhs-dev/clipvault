import type { Role, Segment } from '@/api/models'
import { ROLES } from './roles'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { cn } from '@/lib/utils'

const ORDER: Record<Role, number> = { people: 0, title: 1, collection: 2, skip: 3 }

interface SegmentRolesProps {
  segments: Segment[]
  onRole: (index: number, role: Role) => void
}

/**
 * The page title's segments, each with its role. Listed people → title → collection →
 * skipped (the saved name's order), each role's in title order; `index` stays a segment's
 * position in the title, which is what roles are sent by.
 */
export function SegmentRoles({ segments, onRole }: SegmentRolesProps) {
  const ordered = segments
    .map((segment, index) => ({ segment, index }))
    .sort((a, b) => ORDER[a.segment.role] - ORDER[b.segment.role] || a.index - b.index)

  return (
    <ol className="flex flex-col gap-1.5" aria-label="Segments">
      {ordered.map(({ segment, index }) => (
        <li
          key={index}
          data-role={segment.role}
          className="bg-muted/50 flex items-center justify-between gap-2 rounded-md py-1 pr-1 pl-2.5"
        >
          <span
            className={cn('min-w-0 text-sm break-words', segment.role === 'skip' && 'text-muted-foreground line-through')}
            title={segment.site ? "After the last | — usually the site's name" : undefined}
          >
            {segment.text}
          </span>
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
              <ToggleGroupItem key={role} value={role} aria-label={`${segment.text}: ${label}`} className="aria-pressed:bg-primary aria-pressed:text-primary-foreground w-8">
                {key}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </li>
      ))}
    </ol>
  )
}
