import { useMutation } from '@tanstack/react-query'
import {
  CheckCheck,
  ChevronRight,
  Download,
  EllipsisVertical,
  FolderInput,
  Pause,
  PenLine,
  Play,
  RotateCcw,
  TriangleAlert,
} from 'lucide-react'
import { memo, useState } from 'react'
import { toast } from 'sonner'
import { endpoints } from '@/api/endpoints'
import type { DownloadRow, DownloadStatus, MoveTo, State } from '@/api/models'
import { useDownload, useLiveSelect } from '@/api/queries'
import { EmptyState } from '@/components/empty-state'
import { Hint } from '@/components/hint'
import { ContextMoveItems, DropdownMoveItems, type Place } from '@/components/move-items'
import { PageTabs } from '@/components/page-tabs'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '@/components/ui/context-menu'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemFooter,
  ItemGroup,
  ItemMedia,
  ItemTitle,
} from '@/components/ui/item'
import { Progress } from '@/components/ui/progress'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { TabsContent } from '@/components/ui/tabs'
import { DOWNLOAD_TAB_LABEL, DOWNLOAD_TABS, type DownloadTab } from '@/lib/tabs'
import { AutoRetrySwitch } from './auto-retry'
import { SpeedLimit } from './speed-limit'
import { awayFolderOf, encodeBadge, groupDownloads, maxRetriesOf, retryText, siteLine, type SiteGroup } from './state'

const STATUS_TEXT: Record<DownloadStatus, string> = {
  naming: 'needs a name',
  queued: 'queued',
  paused: 'paused',
  downloading: 'downloading',
  downloaded: 'downloaded',
  imported: 'in library',
  failed: 'failed',
  cancelled: 'cancelled',
}

interface QueueProps {
  /** Open a row waiting for its name in the add form. */
  onName: (row: DownloadRow) => void
  /** Open a cancelled or failed row in the add form, to change it and add it again. */
  onReAdd: (row: DownloadRow) => void
}

const EMPTY: Record<DownloadTab, { icon: typeof Download; title: string; description: string }> = {
  naming: { icon: PenLine, title: 'Nothing needs a name', description: 'Links added without a name show up here.' },
  active: { icon: Download, title: 'Nothing downloading', description: 'Add a link on the Add page.' },
  waiting: {
    icon: FolderInput,
    title: 'Nothing waiting',
    description: 'Downloads that are not in the library yet show up here.',
  },
  failed: { icon: TriangleAlert, title: 'Nothing failed', description: 'Downloads that went wrong show up here.' },
  done: {
    icon: CheckCheck,
    title: 'Nothing finished yet',
    description: 'Imported and cancelled downloads show up here.',
  },
}

/** The Downloads page: every download, in tabs by what it's waiting for. `tab` is the one in
 * the URL; absent opens the first tab that has items, preferring Needs a name. */
export function Queue({ tab, onName, onReAdd }: QueueProps & { tab?: string }) {
  const groups = useLiveSelect(groupDownloads)
  const importWaiting = useMutation({
    mutationFn: endpoints.downloads.importWaiting,
    onSuccess: ({ moved, problems }) => {
      if (problems.length) toast.error(`Moved ${moved}; ${problems.join('; ')}`)
      else toast.success(`Moved ${moved} into the library`)
    },
  })
  const clear = useMutation({ mutationFn: endpoints.downloads.clear })
  const retryAll = useMutation({ mutationFn: endpoints.downloads.retryFailed })
  const pauseAll = useMutation({ mutationFn: endpoints.downloads.pauseAll })
  const resumeAll = useMutation({ mutationFn: endpoints.downloads.resumeAll })

  if (groups === undefined) {
    return (
      <div className="flex flex-col gap-4">
        <DownloadSettings />
        <Skeleton className="h-32 w-full" />
      </div>
    )
  }

  const tabs = DOWNLOAD_TABS.map((value) => ({
    value,
    label: DOWNLOAD_TAB_LABEL[value],
    count: groups[value].length,
    hidden: groups[value].length === 0 && (value === 'naming' || value === 'waiting'),
  }))
  const shown = tabs.filter((t) => !t.hidden)
  const first = shown.find((t) => t.count > 0)?.value ?? 'active'
  const open = shown.find((t) => t.value === tab)?.value ?? first

  const toolbar =
    open === 'waiting' ? (
      <Button size="sm" disabled={importWaiting.isPending} onClick={() => importWaiting.mutate()}>
        <FolderInput data-icon="inline-start" />
        Move {groups.waiting.length} into library
      </Button>
    ) : open === 'active' && groups.active.length > 0 ? (
      <div className="flex flex-wrap gap-2">
        {groups.active.length > groups.paused.length && (
          <Button size="sm" variant="outline" disabled={pauseAll.isPending} onClick={() => pauseAll.mutate()}>
            <Pause data-icon="inline-start" />
            Pause all
          </Button>
        )}
        {groups.paused.length > 0 && (
          <Button size="sm" variant="outline" disabled={resumeAll.isPending} onClick={() => resumeAll.mutate()}>
            <Play data-icon="inline-start" />
            Resume all
          </Button>
        )}
      </div>
    ) : open === 'failed' && groups.failed.length > 0 ? (
      <Button size="sm" variant="outline" disabled={retryAll.isPending} onClick={() => retryAll.mutate()}>
        <RotateCcw data-icon="inline-start" />
        Retry all
      </Button>
    ) : open === 'done' && groups.done.length > 0 ? (
      <Button size="sm" variant="outline" disabled={clear.isPending} onClick={() => clear.mutate()}>
        <CheckCheck data-icon="inline-start" />
        Clear finished
      </Button>
    ) : undefined

  return (
    <div className="flex flex-col gap-4">
      <DownloadSettings />
      <PageTabs tabs={tabs} value={open} actions={toolbar}>
        {DOWNLOAD_TABS.map((value) => (
          <TabsContent key={value} value={value} className="mt-4 flex flex-col gap-3">
            {value === 'waiting' && groups.waiting.length > 0 && (
              <p className="text-muted-foreground text-xs [overflow-wrap:anywhere]">
                {groups.downloadFolder
                  ? `Saved in ${groups.downloadFolder}. Move them into the library once its disk is connected.`
                  : "These couldn't be moved into the library root, usually because a file of that name is already there."}
              </p>
            )}
            {groups[value].length === 0 ? (
              <EmptyState {...EMPTY[value]} />
            ) : value === 'active' ? (
              groups.sites.map((g) => <SiteGroupList key={g.site} group={g} onName={onName} onReAdd={onReAdd} />)
            ) : (
              <ItemGroup className="gap-2" aria-label={DOWNLOAD_TAB_LABEL[value]}>
                {groups[value].map((id) => (
                  <DownloadItem key={id} id={id} onName={onName} onReAdd={onReAdd} />
                ))}
              </ItemGroup>
            )}
          </TabsContent>
        ))}
      </PageTabs>
    </div>
  )
}

const paceOf = (state: State) => state.pace

/** One site's downloads in the In progress tab, under a header with its counts and speed,
 * collapsible. Its waiting downloads move among themselves: across sites, the lanes decide
 * which starts next (the server's lanes.py). */
function SiteGroupList({ group, onName, onReAdd }: { group: SiteGroup } & QueueProps) {
  const pace = useLiveSelect(paceOf)
  const [open, setOpen] = useState(true)
  const lane = pace?.sites?.find((s) => s.site === group.site)
  const label = group.site || 'other'
  return (
    <Collapsible open={open} onOpenChange={setOpen} className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <CollapsibleTrigger
          render={<Button size="icon-sm" variant="ghost" className="data-panel-open:rotate-90" />}
          aria-label={`${open ? 'Hide' : 'Show'} ${label}'s downloads`}
        >
          <ChevronRight />
        </CollapsibleTrigger>
        <h3 className="text-muted-foreground min-w-0 truncate text-sm font-medium">{siteLine(group.site, pace)}</h3>
        {lane?.class === 'site' && (
          <Hint label="This site holds each download back, so its downloads run beside the others without slowing them.">
            <Badge variant="outline">held back by the site</Badge>
          </Hint>
        )}
        {group.site && pace && <SiteMaxSelect site={group.site} pace={pace} />}
      </div>
      <CollapsibleContent>
        <ItemGroup className="gap-2" aria-label={`${label}: ${DOWNLOAD_TAB_LABEL.active}`}>
          {group.ids.map((id) => {
            const index = group.line.indexOf(id)
            return (
              <DownloadItem
                key={id}
                id={id}
                onName={onName}
                onReAdd={onReAdd}
                place={index < 0 ? undefined : { index, count: group.line.length }}
              />
            )
          })}
        </ItemGroup>
      </CollapsibleContent>
    </Collapsible>
  )
}

/** The settings that apply to every download, above the tabs: the speed limit and auto retry. */
function DownloadSettings() {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-start sm:gap-x-6">
      <SpeedLimit />
      <div className="sm:pt-1.5">
        <AutoRetrySwitch />
      </div>
    </div>
  )
}

const DEFAULT = 'default'
const COUNTS = Array.from({ length: 10 }, (_, i) => String(i + 1))

/** How many of one site's downloads run at once, beside its group: the default (Settings) or
 * this site's own. Kept on the server, as in Settings' exceptions list. */
function SiteMaxSelect({ site, pace }: { site: string; pace: State['pace'] }) {
  const set = useMutation({ mutationFn: endpoints.setSiteMax })
  const own = pace.site_maxes?.[site]
  const fallback = pace.site_max ?? 3
  const items = [
    { value: DEFAULT, label: `${fallback} at once (default)` },
    ...COUNTS.map((n) => ({ value: n, label: `${n} at once` })),
  ]
  return (
    <Select
      items={items}
      value={own === undefined ? DEFAULT : String(own)}
      disabled={set.isPending}
      onValueChange={(v) => v && set.mutate({ site, max: v === DEFAULT ? null : Number(v) })}
    >
      <SelectTrigger size="sm" className="ml-auto shrink-0" aria-label={`At once from ${site}`}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent align="end">
        {items.map((item) => (
          <SelectItem key={item.value} value={item.value}>
            {item.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

/**
 * One download, subscribed to its own cache entry: a progress tick re-renders this row only,
 * and in place. Its buttons are the same elements from one update to the next (a button
 * replaced between mousedown and mouseup gets no click), and act on the row's latest data.
 */
export const DownloadItem = memo(function DownloadItem({
  id,
  onName,
  onReAdd,
  place,
}: {
  id: number
  /** Where a queued download waits in the line; given, it can be moved. */
  place?: Place
} & QueueProps) {
  const row = useDownload(id)
  const maxRetries = useLiveSelect(maxRetriesOf)
  const awayFolder = useLiveSelect(awayFolderOf) ?? null
  const act = useMutation({ mutationFn: (call: () => Promise<unknown>) => call() })
  if (!row) return null

  const name =
    row.status === 'naming'
      ? row.page_title || (row.fetching ? 'Fetching title…' : row.url)
      : row.name || "Named after the video's own title"
  const sub =
    row.status === 'imported' && row.library_path
      ? row.library_path
      : row.status === 'downloaded' && row.file
        ? row.file
        : row.url
  const active = row.status === 'downloading' || row.status === 'queued'
  const paused = row.status === 'paused'
  // Still in the queue one way or another: it can be cancelled, not removed.
  const pending = active || paused
  const retry = active ? retryText(row, maxRetries) : ''
  const encode = encodeBadge(row, awayFolder)
  // Its file is being encoded: it stays on the list until that's done.
  const encoding = row.encode === 'encoding' && row.status === 'downloaded'
  const encodeNote = row.status === 'downloaded' ? row.encode_note : ''
  const stats =
    row.status === 'downloading'
      ? [`${row.percent.toFixed(1)}%`, row.speed, row.eta && `ETA ${row.eta}`].filter(Boolean).join(' · ')
      : ''

  const main =
    row.status === 'naming' ? (
      <Button size="sm" onClick={() => onName(row)}>
        Name
      </Button>
    ) : pending ? (
      <>
        {paused ? (
          <Hint label="Resume: it carries on from where it stopped">
            <Button
              size="icon-sm"
              variant="outline"
              aria-label="Resume"
              disabled={act.isPending}
              onClick={() => act.mutate(() => endpoints.downloads.resume(id))}
            >
              <Play />
            </Button>
          </Hint>
        ) : (
          <Hint label="Pause: its partial file is kept">
            <Button
              size="icon-sm"
              variant="outline"
              aria-label="Pause"
              disabled={act.isPending || row.pausing}
              onClick={() => act.mutate(() => endpoints.downloads.pause(id))}
            >
              <Pause />
            </Button>
          </Hint>
        )}
        <Button
          size="sm"
          variant="outline"
          disabled={act.isPending}
          onClick={() => act.mutate(() => endpoints.downloads.cancel(id))}
        >
          Cancel
        </Button>
      </>
    ) : row.status === 'failed' || row.status === 'cancelled' ? (
      <Button
        size="sm"
        variant="outline"
        disabled={act.isPending}
        onClick={() => act.mutate(() => endpoints.downloads.retry(id))}
      >
        Retry
      </Button>
    ) : null
  const canReAdd = row.status === 'failed' || row.status === 'cancelled'
  const remove = () => act.mutate(() => endpoints.downloads.remove(id))
  const movable = place !== undefined && row.status === 'queued' && place.count > 1
  const move = (to: MoveTo) => act.mutate(() => endpoints.downloads.move(id, to))

  // Right-click (long press) offers the row's action and its ⋯ menu's in one place.
  return (
    <ContextMenu>
      <ContextMenuTrigger render={<Item variant="outline" size="sm" role="listitem" data-testid={`download-${id}`} />}>
        {row.status === 'naming' && row.fetching && !row.page_title && (
          <ItemMedia variant="icon">
            <Spinner aria-hidden />
          </ItemMedia>
        )}
        <ItemContent className="min-w-0 max-sm:basis-full">
          <ItemTitle className="line-clamp-none break-words">{name}</ItemTitle>
          <Hint label={sub} delay={500}>
            <ItemDescription className="truncate text-xs">{sub}</ItemDescription>
          </Hint>
        </ItemContent>
        <ItemActions className="max-sm:w-full max-sm:justify-end">
          {retry && <Badge variant="outline">{retry}</Badge>}
          {encode && (
            <Badge variant={encode.destructive ? 'destructive' : 'outline'}>
              {encoding && <Spinner aria-hidden />}
              {encode.text}
            </Badge>
          )}
          <Badge variant={row.status === 'failed' ? 'destructive' : 'secondary'}>
            {row.pausing ? 'pausing' : row.retry_waiting ? 'waiting to retry' : STATUS_TEXT[row.status]}
          </Badge>
          {main}
          {(!pending || movable) && (
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button size="icon-sm" variant="ghost" aria-label="More actions" />}>
                <EllipsisVertical />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-44">
                {movable && <DropdownMoveItems place={place} onMove={move} disabled={act.isPending} />}
                {canReAdd && <DropdownMenuItem onClick={() => onReAdd(row)}>Edit and re-add</DropdownMenuItem>}
                {!pending && (
                  <DropdownMenuItem variant="destructive" disabled={act.isPending || encoding} onClick={remove}>
                    Remove
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </ItemActions>
        {(pending || stats || row.error || encodeNote) && (
          <ItemFooter className="flex-col items-stretch gap-1.5">
            {pending && <Progress value={row.percent} aria-label={`${name}: downloaded`} />}
            {stats && <div className="text-muted-foreground text-xs tabular-nums">{stats}</div>}
            {encodeNote && <div className="text-muted-foreground text-xs break-words">{encodeNote}</div>}
            {row.error && <div className="text-destructive text-xs break-words">{row.error}</div>}
          </ItemFooter>
        )}
      </ContextMenuTrigger>
      <ContextMenuContent className="w-48">
        {row.status === 'naming' && <ContextMenuItem onClick={() => onName(row)}>Name</ContextMenuItem>}
        {active && (
          <ContextMenuItem
            disabled={act.isPending || row.pausing}
            onClick={() => act.mutate(() => endpoints.downloads.pause(id))}
          >
            Pause
          </ContextMenuItem>
        )}
        {paused && (
          <ContextMenuItem disabled={act.isPending} onClick={() => act.mutate(() => endpoints.downloads.resume(id))}>
            Resume
          </ContextMenuItem>
        )}
        {pending && (
          <ContextMenuItem disabled={act.isPending} onClick={() => act.mutate(() => endpoints.downloads.cancel(id))}>
            Cancel
          </ContextMenuItem>
        )}
        {movable && (
          <>
            <ContextMenuSeparator />
            <ContextMoveItems place={place} onMove={move} disabled={act.isPending} />
          </>
        )}
        {canReAdd && (
          <>
            <ContextMenuItem disabled={act.isPending} onClick={() => act.mutate(() => endpoints.downloads.retry(id))}>
              Retry
            </ContextMenuItem>
            <ContextMenuItem onClick={() => onReAdd(row)}>Edit and re-add</ContextMenuItem>
          </>
        )}
        {!pending && (
          <>
            {(row.status === 'naming' || canReAdd) && <ContextMenuSeparator />}
            <ContextMenuItem variant="destructive" disabled={act.isPending} onClick={remove}>
              Remove
            </ContextMenuItem>
          </>
        )}
      </ContextMenuContent>
    </ContextMenu>
  )
})
