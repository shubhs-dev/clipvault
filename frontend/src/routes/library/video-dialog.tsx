import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Fragment, useState, type ReactNode } from 'react'
import { Download, FolderSearch, Play, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { ApiError, downloadUrl } from '@/api/client'
import { endpoints } from '@/api/endpoints'
import { keys } from '@/api/keys'
import type { PendingEdit, VideoDetail } from '@/api/models'
import { meQuery, useLibraryVideo, usePendingFor } from '@/api/queries'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { mediaFacts } from '@/components/copies/facts'
import { Hint } from '@/components/hint'
import { NamingSection } from '@/components/naming/naming-section'
import { rememberNames } from '@/components/naming/recent'
import { useNaming } from '@/components/naming/use-naming'
import { toastQueued } from '@/components/pending/describe'
import { DropWarning } from '@/components/pending/drop-warning'
import { PendingList } from '@/components/pending/pending-list'
import {
  ResponsiveDialog,
  ResponsiveDialogBody,
  ResponsiveDialogContent,
  ResponsiveDialogDescription,
  ResponsiveDialogFooter,
  ResponsiveDialogHeader,
  ResponsiveDialogTitle,
} from '@/components/responsive-dialog'
import { Thumbnail } from '@/components/thumbnail'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { PRIMARY_ACTION } from '@/lib/dialog-shortcuts'
import { Separator } from '@/components/ui/separator'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { useIsPhone } from '@/hooks/use-phone'
import { humanDuration, humanSize } from '@/lib/format'
import { cn } from '@/lib/utils'
import { FacetButton } from './facet-button'
import { RESOLUTIONS, type FilterPatch } from './search'

interface VideoDialogProps {
  id: number
  onClose: () => void
  /** Filter the library by a person, collection, resolution or tag (closes the dialog). */
  onFacet: (patch: FilterPatch) => void
}

/** One video: a preview and its facts, Open (on the Mac) or Download (anywhere else), Trash,
 * and Rename with the same name form as a download. Open from the URL's `video` param. */
export function VideoDialog({ id, onClose, onFacet }: VideoDialogProps) {
  const video = useLibraryVideo(id)

  return (
    <ResponsiveDialog onOpenChange={(open) => !open && onClose()}>
      <ResponsiveDialogContent className="sm:max-w-4xl">
        {video.data ? (
          <VideoDetails video={video.data} onClose={onClose} onFacet={onFacet} />
        ) : (
          <>
            <ResponsiveDialogHeader>
              <ResponsiveDialogTitle>Video</ResponsiveDialogTitle>
              <ResponsiveDialogDescription className="flex items-center gap-2">
                {!video.error && <Spinner aria-hidden />}
                {video.error ? 'Could not load this video.' : 'Loading…'}
              </ResponsiveDialogDescription>
            </ResponsiveDialogHeader>
            <ResponsiveDialogBody>
              {video.error ? (
                <p className="text-destructive text-sm">{video.error.message}</p>
              ) : (
                <Skeleton className="h-40 w-full" />
              )}
            </ResponsiveDialogBody>
          </>
        )}
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  )
}

/** Facts that need the full row; the rest sit two to a row. */
const WIDE = new Set(['Folder', 'Title', 'Link', 'Audio', 'In review'])

function Facts({ video: v, onFacet }: { video: VideoDetail; onFacet: (patch: FilterPatch) => void }) {
  // Read from the file, so it comes after the rest, and not at all with the disk away.
  const probed = useQuery({
    queryKey: keys.libraryMedia(v.id ?? 0),
    queryFn: () => endpoints.media(v.id!),
    enabled: v.id != null && !v.media,
    meta: { quiet: true },
  })
  const media = v.media ?? probed.data
  const resolution = (RESOLUTIONS as readonly string[]).includes(v.resolution) ? (
    <FacetButton
      label={v.resolution}
      title={`Show ${v.resolution} videos`}
      filter={{ resolution: v.resolution }}
      onClick={() => onFacet({ resolution: v.resolution })}
    />
  ) : (
    v.resolution
  )
  const picture = [v.bit_depth > 8 ? `${v.bit_depth}-bit` : '', v.has_sub ? 'subtitles' : ''].filter(Boolean)
  const facts: [string, ReactNode][] = [
    ['Folder', v.folder === '.' ? 'library root' : v.folder],
    [
      'People',
      v.people.length > 0 &&
        v.people.map((person, i) => (
          <Fragment key={person}>
            {i > 0 && ', '}
            <FacetButton
              label={person}
              title={`Show ${person}'s videos`}
              filter={{ person }}
              onClick={() => onFacet({ person })}
            />
          </Fragment>
        )),
    ],
    ['Title', v.title],
    [
      'Collection',
      v.collection && (
        <FacetButton
          label={v.collection}
          title={`Show the ${v.collection} collection`}
          filter={{ collection: v.collection }}
          onClick={() => onFacet({ collection: v.collection })}
        />
      ),
    ],
    [
      'Video',
      (v.resolution || picture.length > 0) && (
        <>
          {resolution}
          {v.resolution && picture.length > 0 && ' · '}
          {picture.join(' · ')}
        </>
      ),
    ],
    ['Length', v.duration ? humanDuration(v.duration) : ''],
    ['Size', v.size ? humanSize(v.size) : ''],
    ...(media ? mediaFacts(media) : []),
    [
      'Link',
      /^https?:\/\//i.test(v.link) && (
        <a
          href={v.link}
          target="_blank"
          rel="noreferrer"
          className="focus-visible:ring-ring/50 rounded-sm break-all underline underline-offset-2 outline-none focus-visible:ring-2"
        >
          {v.link}
        </a>
      ),
    ],
    ['In review', v.status === 'review' ? `${v.reason}: compared with ${v.compared_with}` : ''],
  ]
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm">
      {facts
        .filter(([, value]) => value)
        .map(([label, value]) => (
          <div key={label} className={cn('min-w-0', WIDE.has(label) && 'col-span-2')}>
            <dt className="text-muted-foreground text-xs">{label}</dt>
            {/* pre-line: several audio tracks are a line each. */}
            <dd className="break-words whitespace-pre-line">{value}</dd>
          </div>
        ))}
      {v.tags.length > 0 && (
        <div className="col-span-2 min-w-0">
          <dt className="text-muted-foreground text-xs">Tags</dt>
          <dd className="flex flex-wrap gap-1">
            {v.tags.map((tag) => (
              <Hint key={tag} label={`Show videos tagged ${tag}`}>
                <Badge variant="outline" render={<button type="button" onClick={() => onFacet({ tag })} />}>
                  {tag}
                </Badge>
              </Hint>
            ))}
          </dd>
        </div>
      )}
    </dl>
  )
}

function VideoDetails({
  video: v,
  onClose,
  onFacet,
}: {
  video: VideoDetail
  onClose: () => void
  onFacet: (patch: FilterPatch) => void
}) {
  const queryClient = useQueryClient()
  const me = useQuery(meQuery)
  const local = me.data?.local === true
  const id = v.id
  const ref = { id, path: v.path }

  const tags = v.tags.length ? ` [${v.tags.join(' ')}]` : ''
  const extension = /\.[^.]+$/.exec(v.filename)?.[0] ?? ''
  const naming = useNaming({
    initial: { people: v.people.join(', '), title: v.title, collection: v.collection },
    fill: 'unknown',
    path: v.path,
  })
  const { values, draft, settled } = naming
  const unchanged = draft ? `${draft.stem}${tags}` === v.filename.replace(/\.[^.]+$/, '') : true

  const pending = usePendingFor(id)
  const refresh = () => queryClient.invalidateQueries({ queryKey: keys.libraryAll })
  // The pending edits this rename would drop, while the owner is asked about them.
  const [dropping, setDropping] = useState<PendingEdit[]>([])
  const rename = useMutation({
    mutationFn: (drop: number[]) => {
      if (id == null) throw new Error('This video has no id yet')
      return endpoints.rename(id, values, drop)
    },
    meta: { quiet: true },
    onError: (error) => {
      if (error instanceof ApiError && error.pending) setDropping(error.pending)
    },
    onSuccess: (moved) => {
      rememberNames(draft)
      if (moved.queued) toastQueued('Rename')
      else toast.success(`Renamed: now in ${moved.folder === '.' ? 'the library root' : moved.folder}`)
      // The id survives a rename, so the dialog stays on this video, with its new name.
      void refresh()
    },
  })
  const file = useMutation({
    mutationFn: (call: () => Promise<unknown>) => call(),
  })
  // On a phone the file's actions are icons (their names still read out), so the footer
  // stays one row: the icons on the left, Rename on the right.
  const compact = useIsPhone()
  const actionSize = compact ? 'icon' : 'default'
  const label = (text: string) => (compact ? <span className="sr-only">{text}</span> : text)

  return (
    <>
      <ResponsiveDialogHeader>
        <ResponsiveDialogTitle className="break-words">{v.filename}</ResponsiveDialogTitle>
        <ResponsiveDialogDescription className="sr-only">
          Details, rename and trash for this video
        </ResponsiveDialogDescription>
      </ResponsiveDialogHeader>

      {/* The body scrolls between the header and the pinned footer, so Rename stays in view. */}
      <ResponsiveDialogBody className="grid gap-4 md:grid-cols-[1fr_auto_1fr] md:gap-6">
        <div className="flex min-w-0 flex-col gap-3">
          <Thumbnail video={ref} className="w-full" />
          {pending && (
            <PendingList
              edits={[pending]}
              label="Pending edit"
              action={(e) => (
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  disabled={file.isPending}
                  onClick={() => file.mutate(() => endpoints.pending.remove(e.id))}
                >
                  Remove
                </Button>
              )}
            />
          )}
          <Facts video={v} onFacet={onFacet} />
        </div>

        <Separator className="md:hidden" />
        <Separator orientation="vertical" className="hidden md:block" />

        <form
          id="video-rename"
          aria-label="Rename"
          autoComplete="off"
          className="flex min-w-0 flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            if (settled && draft?.complete && !unchanged) rename.mutate([])
          }}
        >
          <h3 className="text-sm font-medium">Rename</h3>
          <NamingSection
            naming={naming}
            idPrefix="rename"
            preview={{ empty: 'Fill in at least one field', ext: `${tags}${extension}` }}
          />
          {rename.error && dropping.length === 0 && <p className="text-destructive text-sm">{rename.error.message}</p>}
        </form>
      </ResponsiveDialogBody>
      <ConfirmDialog
        open={dropping.length > 0}
        onOpenChange={(open) => {
          if (open) return
          setDropping([])
          rename.reset()
        }}
        title="Rename it anyway?"
        description={`The new name is ${draft?.stem ?? ''}${tags}${extension}`}
        confirmLabel={dropping.length === 1 ? 'Drop it and rename' : 'Drop them and rename'}
        cancelLabel={dropping.length === 1 ? 'Keep the pending edit' : 'Keep the pending edits'}
        destructive
        onConfirm={(drop) => rename.mutateAsync(drop.length ? drop : dropping.map((e) => e.id))}
      >
        <DropWarning edits={dropping} />
      </ConfirmDialog>

      <ResponsiveDialogFooter className="flex-row items-center justify-between">
        <div className="flex flex-wrap gap-2">
          {id != null && local ? (
            <>
              <Button
                type="button"
                variant="outline"
                size={actionSize}
                disabled={file.isPending}
                onClick={() => file.mutate(() => endpoints.open(id))}
              >
                <Play data-icon="inline-start" /> {label('Open')}
              </Button>
              <Button
                type="button"
                variant="outline"
                size={actionSize}
                disabled={file.isPending}
                onClick={() => file.mutate(() => endpoints.reveal(id))}
              >
                <FolderSearch data-icon="inline-start" /> {label('Show in Finder')}
              </Button>
            </>
          ) : (
            <Button
              variant="outline"
              size={actionSize}
              nativeButton={false}
              render={<a href={downloadUrl(ref)} target="_blank" rel="noreferrer" />}
            >
              <Download data-icon="inline-start" /> {label('Download')}
            </Button>
          )}
          {id != null && (
            <ConfirmDialog
              trigger={
                <Button type="button" variant="outline" size={actionSize}>
                  <Trash2 data-icon="inline-start" className="text-destructive" /> {label('Move to Trash…')}
                </Button>
              }
              title="Move this video to the Trash?"
              description="It leaves the library; you can put it back from the Trash."
              confirmLabel="Move to Trash"
              destructive
              onConfirm={async (drop) => {
                const { queued } = await endpoints.trash(id, drop)
                if (queued) toastQueued('Move to the Trash')
                await refresh()
                onClose()
              }}
            >
              <p className="text-sm font-medium break-words">{v.filename}</p>
            </ConfirmDialog>
          )}
        </div>
        <Button
          {...PRIMARY_ACTION}
          type="submit"
          form="video-rename"
          disabled={id == null || !settled || !draft?.complete || unchanged || rename.isPending}
        >
          Rename
        </Button>
      </ResponsiveDialogFooter>
    </>
  )
}
