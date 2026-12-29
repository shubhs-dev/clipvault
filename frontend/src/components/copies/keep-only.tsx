import { Check, Trash2, TriangleAlert } from 'lucide-react'
import { useId, useState } from 'react'
import type { NameFill, Video } from '@/api/models'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Field, FieldContent, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Item, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from '@/components/ui/item'
import { cn } from '@/lib/utils'
import { KEEP_ONE } from './card-keys'

interface KeepOnlyProps {
  keep: Video
  trash: Video[]
  /** What becomes of the file that's kept, when it isn't left where it is. */
  kept?: string
  /** Shown in the confirm: why this may be the wrong thing to do. */
  warning?: string
  /** The name the kept copy could take from the others: offered, ticked, in the confirm. */
  fill?: NameFill | null
  onConfirm: (drop: number[], fill?: NameFill) => Promise<unknown>
}

/** Under a compared copy: keep it and move every other one to the Trash, after a confirm that
 * lists them all. */
export function KeepOnly({
  keep,
  trash,
  kept = 'The one you keep stays where it is.',
  warning,
  fill,
  onConfirm,
}: KeepOnlyProps) {
  const [rename, setRename] = useState(true)
  const renameId = useId()
  const others = trash.length === 1 ? 'the other' : `the other ${trash.length}`
  return (
    <ConfirmDialog
      trigger={
        // Destructive: an outline trigger with a red icon; the red is kept for the confirm.
        <Button type="button" variant="outline" size="sm" aria-label={`Keep only ${keep.filename}…`} {...KEEP_ONE}>
          <Trash2 data-icon="inline-start" className="text-destructive" />
          Keep only this…
        </Button>
      }
      title={`Keep this one and trash ${others}?`}
      description={`${trash.length === 1 ? 'It goes' : 'They go'} to the Mac's Trash, not deleted. ${fill && rename ? 'The one you keep is then renamed.' : kept}`}
      confirmLabel={trash.length === 1 ? 'Move 1 to Trash' : `Move ${trash.length} to Trash`}
      destructive
      onConfirm={(drop) => onConfirm(drop, (rename && fill) || undefined)}
    >
      {warning && (
        <Alert variant="destructive">
          <TriangleAlert />
          <AlertDescription>{warning}</AlertDescription>
        </Alert>
      )}
      <KeepPreview keep={keep} trash={trash} />
      {fill && (
        <Field orientation="horizontal">
          <Checkbox id={renameId} checked={rename} onCheckedChange={setRename} />
          <FieldContent>
            <FieldLabel htmlFor={renameId}>Complete its name from {others}</FieldLabel>
            <FieldDescription className="break-all">{fill.filename}</FieldDescription>
          </FieldContent>
        </Field>
      )}
    </ConfirmDialog>
  )
}

/** What a decision keeps and what it sends to the Trash, by file name. */
export function KeepPreview({ keep, trash }: { keep: Video; trash: Video[] }) {
  return (
    <ItemGroup className="max-h-[45dvh] gap-2 overflow-y-auto">
      <PreviewItem icon={Check} label="Keeps" video={keep} />
      {trash.map((video) => (
        <PreviewItem key={video.path} icon={Trash2} label="Trashes" video={video} destructive />
      ))}
    </ItemGroup>
  )
}

function PreviewItem({
  icon: Icon,
  label,
  video,
  destructive = false,
}: {
  icon: typeof Check
  label: string
  video: Video
  destructive?: boolean
}) {
  return (
    <Item role="listitem" variant="outline" size="xs">
      <ItemMedia variant="icon">
        <Icon className={cn(destructive && 'text-destructive')} aria-hidden />
      </ItemMedia>
      <ItemContent className="min-w-0">
        <ItemDescription className="text-xs">{label}</ItemDescription>
        <ItemTitle className="line-clamp-none font-normal break-all">{video.filename}</ItemTitle>
      </ItemContent>
    </Item>
  )
}
