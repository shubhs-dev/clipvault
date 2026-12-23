import type { ReactNode } from 'react'
import type { PendingEdit } from '@/api/models'
import { CollapsibleList } from '@/components/collapsible-list'
import { Item, ItemActions, ItemContent, ItemDescription, ItemTitle } from '@/components/ui/item'
import { describeEdit } from './describe'

interface PendingListProps {
  edits: PendingEdit[]
  label: string
  /** Every one at once: for a warning, which mustn't hide any behind "Show all". */
  all?: boolean
  action?: (edit: PendingEdit) => ReactNode
}

/** Pending edits: each video, what will be done to it, and why the last try failed. */
export function PendingList({ edits, label, all = false, action }: PendingListProps) {
  return (
    <CollapsibleList
      items={edits}
      label={label}
      limit={all ? Infinity : undefined}
      filterText={all ? undefined : (e) => `${e.videos.map((v) => v.filename).join(' ')} ${describeEdit(e)}`}
      className={all ? 'max-h-[45dvh] overflow-y-auto' : undefined}
      render={(e) => (
        <Item key={e.id} role="listitem" variant="outline" size="xs">
          <ItemContent className="min-w-0">
            <ItemTitle className="line-clamp-none font-normal wrap-anywhere">{e.videos[0]?.filename}</ItemTitle>
            <ItemDescription className="line-clamp-none text-xs wrap-anywhere">{describeEdit(e)}</ItemDescription>
            {e.error && <p className="text-destructive text-xs wrap-anywhere">Couldn't apply it: {e.error}</p>}
          </ItemContent>
          {action && <ItemActions>{action(e)}</ItemActions>}
        </Item>
      )}
    />
  )
}
