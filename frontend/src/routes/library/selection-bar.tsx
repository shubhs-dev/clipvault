import { useQueryClient } from '@tanstack/react-query'
import { Columns2, GitMerge, Trash2, X } from 'lucide-react'
import { toast } from 'sonner'
import { endpoints } from '@/api/endpoints'
import { keys } from '@/api/keys'
import type { Video } from '@/api/models'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { Button } from '@/components/ui/button'
import { ButtonGroup } from '@/components/ui/button-group'
import { Item, ItemContent, ItemGroup, ItemTitle } from '@/components/ui/item'

interface SelectionBarProps {
  /** The ticked videos, by id, in the order picked. */
  picked: Map<number, Video>
  onMerge: () => void
  /** Exactly two ticked: open them side by side. */
  onCompare: () => void
  /** Untick these (all of them when absent). */
  onClear: (ids?: number[]) => void
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** What to do with the ticked videos: Compare (two), Merge selected…, Move selected to Trash…
 * (confirmed, listing every file) and Clear. Sticks to the bottom of the page while anything is ticked. */
export function SelectionBar({ picked, onMerge, onCompare, onClear }: SelectionBarProps) {
  const queryClient = useQueryClient()
  const videos = [...picked.values()]

  const trash = async () => {
    const results = await endpoints.trashMany([...picked.keys()])
    void queryClient.invalidateQueries({ queryKey: keys.libraryAll })
    const gone = results.filter((r) => r.ok).map((r) => r.id)
    const failed = results.filter((r) => !r.ok)
    const why = failed.map((r) => `${picked.get(r.id)?.filename ?? r.path}: ${r.error}`).join('; ')
    // Nothing went: say why in the dialog, which stays open.
    if (gone.length === 0) throw new Error(why || 'Nothing was moved to the Trash')
    onClear(gone)
    if (failed.length) toast.error(`Moved ${plural(gone.length, 'video')} to the Trash; ${failed.length} stayed: ${why}`)
    else toast.success(`Moved ${plural(gone.length, 'video')} to the Trash`)
  }

  return (
    <div
      role="region"
      aria-label="Selection"
      className="bg-card sticky bottom-20 z-10 flex flex-wrap items-center gap-2 rounded-lg border p-2 shadow-md md:bottom-4"
    >
      <span className="px-1 text-sm tabular-nums">{picked.size} selected</span>
      <div className="ml-auto flex flex-wrap items-center gap-2">
        <ButtonGroup>
          <Button type="button" variant="outline" size="sm" onClick={() => onClear()}>
            <X data-icon="inline-start" />
            Clear
          </Button>
          <ConfirmDialog
            trigger={
              <Button type="button" variant="outline" size="sm">
                <Trash2 data-icon="inline-start" className="text-destructive" />
                Move selected to Trash…
              </Button>
            }
            title={`Move ${plural(picked.size, 'video')} to the Trash?`}
            description="They go to the Mac's Trash, not deleted, and the library forgets them. One that can't go stays where it is."
            confirmLabel="Move to Trash"
            destructive
            onConfirm={trash}
          >
            <ItemGroup className="max-h-48 gap-1 overflow-y-auto" aria-label="Videos to trash">
              {videos.map((v) => (
                <Item key={v.id} role="listitem" size="xs" variant="muted">
                  <ItemContent className="min-w-0">
                    <ItemTitle className="line-clamp-none font-normal break-words">{v.filename}</ItemTitle>
                  </ItemContent>
                </Item>
              ))}
            </ItemGroup>
          </ConfirmDialog>
        </ButtonGroup>
        <Button type="button" variant="outline" size="sm" disabled={picked.size !== 2} onClick={onCompare}>
          <Columns2 data-icon="inline-start" />
          Compare
        </Button>
        <Button type="button" size="sm" disabled={picked.size < 2} onClick={onMerge}>
          <GitMerge data-icon="inline-start" />
          Merge selected…
        </Button>
      </div>
    </div>
  )
}
