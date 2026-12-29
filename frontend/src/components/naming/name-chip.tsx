import { Ban, X } from 'lucide-react'
import type { NamedPart } from '@/api/models'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ComboboxChip } from '@/components/ui/combobox'
import { cn } from '@/lib/utils'

// Whole class names, so Tailwind sees them.
const COLOUR = {
  people: 'bg-role-people-muted dark:bg-role-people-muted',
  collection: 'bg-role-collection-muted dark:bg-role-collection-muted',
}

interface NameChipProps {
  name: string
  role: keyof typeof COLOUR
  /** The server's verdict on the name, once it has answered. */
  part: NamedPart | undefined
  onEdit: () => void
  onRemove: () => void
  /** "Did you mean" taken. */
  onAccept: (part: NamedPart) => void
  /** Offered for a name the library doesn't know. */
  onIgnore?: (part: NamedPart) => void
}

/** A name in the People or Collection field, as a pill: "new" or "did you mean" on it, a click
 * on the name (or Enter) to correct it, × to take it out. */
export function NameChip({ name, role, part, onEdit, onRemove, onAccept, onIgnore }: NameChipProps) {
  return (
    <ComboboxChip
      aria-label={name}
      data-role={role}
      showRemove={false}
      className={cn('h-auto min-h-6 max-w-full flex-wrap justify-start gap-x-1.5 gap-y-0 pr-0.5', COLOUR[role])}
      onKeyDown={(event) => {
        // The chip's own keys (arrows, Backspace) aren't for the buttons in it.
        if (event.target !== event.currentTarget) event.preventBaseUIHandler()
        else if (event.key === 'Enter') {
          event.preventBaseUIHandler()
          event.preventDefault()
          onEdit()
        }
      }}
    >
      <button
        type="button"
        tabIndex={-1}
        aria-label={`Edit ${name}`}
        title="Edit"
        className="min-w-0 cursor-text truncate"
        onClick={onEdit}
      >
        {name}
      </button>
      {part?.match === 'new' && <Badge variant="outline">new</Badge>}
      {part?.match === 'loose' && part.suggestion && (
        <Button type="button" variant="link" size="xs" className="h-auto p-0" onClick={() => onAccept(part)}>
          did you mean {part.suggestion}?
        </Button>
      )}
      <span className="flex items-center">
        {onIgnore && part && part.match !== 'exact' && (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            className="size-5"
            aria-label={`Ignore ${name}`}
            title="Take out, and skip from now on"
            onClick={() => onIgnore(part)}
          >
            <Ban />
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          tabIndex={-1}
          className="size-5"
          aria-label={`Remove ${name}`}
          title="Remove"
          onClick={onRemove}
        >
          <X />
        </Button>
      </span>
    </ComboboxChip>
  )
}
