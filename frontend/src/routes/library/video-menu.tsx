import { useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckSquare, Download, Film, FolderSearch, Play, Square, Trash2, User } from 'lucide-react'
import { useState, type ReactElement } from 'react'
import { toast } from 'sonner'
import { downloadUrl } from '@/api/client'
import { endpoints } from '@/api/endpoints'
import { keys } from '@/api/keys'
import type { Video } from '@/api/models'
import { meQuery } from '@/api/queries'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { toastQueued } from '@/components/pending/describe'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '@/components/ui/context-menu'
import type { FilterPatch } from './search'

interface VideoMenuProps {
  video: Video
  onOpen: (video: Video) => void
  selected?: boolean
  onSelect?: (video: Video, selected: boolean) => void
  onFacet?: (patch: FilterPatch) => void
  /** The card or row it belongs to (rendered through Base UI's `render`). */
  children: ReactElement<Record<string, unknown>>
}

/**
 * A right-click (long press on touch) menu on a video's card or row: what its dialog and the
 * filters offer, one step closer. Move to Trash… asks first, as everywhere.
 */
export function VideoMenu({ video: v, onOpen, selected, onSelect, onFacet, children }: VideoMenuProps) {
  const [trashing, setTrashing] = useState(false)
  const queryClient = useQueryClient()
  const id = v.id

  return (
    <>
      <ContextMenu>
        <ContextMenuTrigger render={children} />
        <ContextMenuContent className="w-60">
          <MenuItems
            video={v}
            onOpen={onOpen}
            selected={selected}
            onSelect={onSelect}
            onFacet={onFacet}
            onTrash={() => setTrashing(true)}
          />
        </ContextMenuContent>
      </ContextMenu>
      {id != null && (
        <ConfirmDialog
          open={trashing}
          onOpenChange={setTrashing}
          title="Move this video to the Trash?"
          description="It leaves the library; you can put it back from the Trash."
          confirmLabel="Move to Trash"
          destructive
          onConfirm={async (drop) => {
            const { queued } = await endpoints.trash(id, drop)
            if (queued) toastQueued('Move to the Trash')
            else toast.success('Moved to the Trash')
            await queryClient.invalidateQueries({ queryKey: keys.libraryAll })
          }}
        >
          <p className="text-sm font-medium break-words">{v.filename}</p>
        </ConfirmDialog>
      )}
    </>
  )
}

/** The menu's items: mounted only while it's open, so a grid of cards asks nothing until then. */
function MenuItems({
  video: v,
  onOpen,
  selected,
  onSelect,
  onFacet,
  onTrash,
}: Omit<VideoMenuProps, 'children'> & { onTrash: () => void }) {
  const me = useQuery(meQuery)
  const id = v.id
  const ref = { id, path: v.path }
  return (
    <>
      <ContextMenuGroup>
        <ContextMenuItem onClick={() => onOpen(v)}>
          <Film />
          Details and rename
        </ContextMenuItem>
        {onSelect && id != null && (
          <ContextMenuItem onClick={() => onSelect(v, !selected)}>
            {selected ? <CheckSquare /> : <Square />}
            {selected ? 'Unselect' : 'Select'}
          </ContextMenuItem>
        )}
      </ContextMenuGroup>
      <ContextMenuSeparator />
      <ContextMenuGroup>
        {id != null && me.data?.local ? (
          <>
            <ContextMenuItem onClick={() => void endpoints.open(id)}>
              <Play />
              Open
            </ContextMenuItem>
            <ContextMenuItem onClick={() => void endpoints.reveal(id)}>
              <FolderSearch />
              Show in Finder
            </ContextMenuItem>
          </>
        ) : (
          <ContextMenuItem render={<a href={downloadUrl(ref)} target="_blank" rel="noreferrer" />}>
            <Download />
            Download
          </ContextMenuItem>
        )}
      </ContextMenuGroup>
      {onFacet && (v.people.length > 0 || v.collection) && (
        <>
          <ContextMenuSeparator />
          <ContextMenuGroup>
            {v.people.slice(0, 3).map((person) => (
              <ContextMenuItem key={person} onClick={() => onFacet({ person })}>
                <User />
                <span className="truncate">Show {person}’s videos</span>
              </ContextMenuItem>
            ))}
            {v.collection && (
              <ContextMenuItem onClick={() => onFacet({ collection: v.collection })}>
                <Film />
                <span className="truncate">Show the {v.collection} collection</span>
              </ContextMenuItem>
            )}
          </ContextMenuGroup>
        </>
      )}
      {id != null && (
        <>
          <ContextMenuSeparator />
          <ContextMenuItem variant="destructive" onClick={onTrash}>
            <Trash2 />
            Move to Trash…
          </ContextMenuItem>
        </>
      )}
    </>
  )
}
