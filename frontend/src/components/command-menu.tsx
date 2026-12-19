import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate, useRouter } from '@tanstack/react-router'
import {
  CirclePlus,
  Cpu,
  Download,
  Film,
  FolderInput,
  Inbox,
  ListPlus,
  LogOut,
  Monitor,
  Moon,
  Pause,
  Play,
  Search,
  Sun,
  Settings,
  type LucideIcon,
} from 'lucide-react'
import { useTheme } from 'next-themes'
import { createContext, use, useEffect, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { endpoints } from '@/api/endpoints'
import type { State } from '@/api/models'
import { useLiveSelect } from '@/api/queries'
import { Thumbnail } from '@/components/thumbnail'
import { Button } from '@/components/ui/button'
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from '@/components/ui/command'
import { Kbd, KbdGroup } from '@/components/ui/kbd'
import { SidebarMenuButton } from '@/components/ui/sidebar'
import { useDebouncedValue } from '@/hooks/use-debounced-value'
import { libraryLinkSearch } from '@/lib/library-memory'
import { endSession } from '@/lib/session'
import { MOD_KEY } from '@/lib/shortcut'
import {
  DOWNLOAD_TAB_LABEL,
  DOWNLOAD_TABS,
  ENCODING_TAB_LABEL,
  ENCODING_TABS,
  LIBRARY_TAB_LABEL,
  LIBRARY_TABS,
  SETTINGS_TAB_LABEL,
  SETTINGS_TABS,
  type SettingsTab,
} from '@/lib/tabs'
import { groupDownloads } from '@/routes/downloads/state'

const OpenContext = createContext<() => void>(() => {})

/** Opens the command menu (from a button). */
const useOpenCommandMenu = () => use(OpenContext)

/** The keyboard opens it: ⌘K / Ctrl+K, from anywhere (even a text field: it's a shortcut, not a letter). */
const isMenuShortcut = (e: KeyboardEvent) =>
  e.key.toLowerCase() === 'k' && (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey

/** Holds the command menu for the app shell: ⌘K / Ctrl+K toggles it, and `useOpenCommandMenu`
 * opens it from the sidebar's Search… or the phone's search button. */
export function CommandMenuProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isMenuShortcut(e)) return
      e.preventDefault()
      setOpen((was) => !was)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])
  return (
    <OpenContext value={() => setOpen(true)}>
      {children}
      <CommandDialog
        open={open}
        onOpenChange={setOpen}
        title="Command menu"
        description="Go to a page, run an action or find a video"
      >
        {/* Mounted only while open, so the search box starts empty each time. */}
        {open && <CommandMenu close={() => setOpen(false)} />}
      </CommandDialog>
    </OpenContext>
  )
}

interface Live {
  downloadOnly: boolean
  paused: boolean | undefined
  waiting: number
}
const live = (s: State): Live => ({
  downloadOnly: s.mode === 'download-only',
  paused: s.pipeline?.paused,
  waiting: groupDownloads(s).waiting.length,
})

/** What's on each Settings tab, for finding it by the setting's own name. */
const SETTINGS_WORDS: Record<SettingsTab, string[]> = {
  general: ['appearance', 'theme', 'accent', 'colour', 'color', 'version', 'about'],
  library: ['copies', 'prefer', 'quality', 'smaller files', 'disk', 'free space'],
  downloads: ['speed limit', 'auto retry', 'per site', 'at once'],
  naming: ['spellings', 'skipped'],
  extension: ['token', 'video helper', 'browser'],
}

function CommandMenu({ close }: { close: () => void }) {
  const navigate = useNavigate()
  const router = useRouter()
  const queryClient = useQueryClient()
  const { setTheme } = useTheme()
  const state = useLiveSelect(live)
  const [text, setText] = useState('')
  const q = useDebouncedValue(text.trim(), 200)
  const videos = useQuery({
    queryKey: ['library', 'command-menu', q],
    queryFn: () => endpoints.library({ q, view: 'all' }),
    enabled: q.length >= 2,
  })
  const found = q.length >= 2 ? (videos.data?.videos ?? []).filter((v) => v.id != null).slice(0, 8) : []

  const act = useMutation({ mutationFn: (call: () => Promise<unknown>) => call() })
  const run = (fn: () => void) => () => {
    close()
    fn()
  }
  const go = (to: string, search?: object) => run(() => void navigate({ to, search: search ?? {} }))

  return (
    <Command>
      <CommandInput placeholder="Search pages, actions and videos…" value={text} onValueChange={setText} />
      <CommandList className="max-h-[min(24rem,60dvh)]">
        <CommandEmpty>{q.length >= 2 && videos.isFetching ? 'Searching…' : 'Nothing matches.'}</CommandEmpty>

        {found.length > 0 && (
          <CommandGroup heading="Videos">
            {found.map((v) => (
              <CommandItem
                key={v.path}
                value={`video ${v.id} ${v.filename}`}
                // The server matched it: what's typed is a keyword, so cmdk's own filter keeps it.
                keywords={[text]}
                onSelect={go('/library', { video: v.id ?? undefined })}
              >
                <Thumbnail video={v} still className="w-12 rounded-sm" />
                <span className="min-w-0 flex-1 truncate">
                  {v.complete ? `${v.people.join(', ')} — ${v.title}` : v.filename}
                </span>
                <span className="text-muted-foreground shrink-0 text-xs">{v.collection}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}

        <CommandGroup heading="Pages">
          <Page icon={CirclePlus} label="Add a link" keywords={['new', 'download', 'one link']} onSelect={go('/add')} />
          <Page
            icon={ListPlus}
            label="Add many links"
            keywords={['bulk', 'paste']}
            onSelect={go('/add', { tab: 'many' })}
          />
          {DOWNLOAD_TABS.map((t) => (
            <Page
              key={t}
              icon={Download}
              label={`Downloads: ${DOWNLOAD_TAB_LABEL[t]}`}
              onSelect={go('/downloads', { tab: t })}
            />
          ))}
          {!state?.downloadOnly &&
            ENCODING_TABS.map((t) => (
              <Page
                key={t}
                icon={Cpu}
                label={`Encoding: ${ENCODING_TAB_LABEL[t]}`}
                onSelect={go('/encoding', { tab: t })}
              />
            ))}
          {LIBRARY_TABS.map((v) => (
            <Page
              key={v}
              icon={Film}
              label={`Library: ${LIBRARY_TAB_LABEL[v]}`}
              onSelect={go('/library', libraryLinkSearch(v))}
            />
          ))}
          <Page icon={Inbox} label="Review" onSelect={go('/review')} />
          {SETTINGS_TABS.map((t) => (
            <Page
              key={t}
              icon={Settings}
              label={`Settings: ${SETTINGS_TAB_LABEL[t]}`}
              keywords={SETTINGS_WORDS[t]}
              onSelect={go('/settings', { tab: t })}
            />
          ))}
        </CommandGroup>

        <CommandSeparator />
        <CommandGroup heading="Actions">
          {state &&
            !state.downloadOnly &&
            state.paused !== undefined &&
            (state.paused ? (
              <Page
                icon={Play}
                label="Resume encoding"
                onSelect={run(() =>
                  act.mutate(() => endpoints.pipeline.resume().then(() => toast.success('Encoding resumed'))),
                )}
              />
            ) : (
              <Page
                icon={Pause}
                label="Pause encoding"
                keywords={['stop']}
                onSelect={run(() =>
                  act.mutate(() => endpoints.pipeline.pause().then(() => toast.success('Encoding paused'))),
                )}
              />
            ))}
          {state && state.waiting > 0 && (
            <Page
              icon={FolderInput}
              label={`Move ${state.waiting} waiting into the library`}
              keywords={['import', 'downloads']}
              onSelect={run(() =>
                act.mutate(() =>
                  endpoints.downloads.importWaiting().then(({ moved, problems }) => {
                    if (problems.length) toast.error(`Moved ${moved}; ${problems.join('; ')}`)
                    else toast.success(`Moved ${moved} into the library`)
                  }),
                ),
              )}
            />
          )}
          <Page icon={Sun} label="Light theme" keywords={['appearance']} onSelect={run(() => setTheme('light'))} />
          <Page icon={Moon} label="Dark theme" keywords={['appearance']} onSelect={run(() => setTheme('dark'))} />
          <Page
            icon={Monitor}
            label="Theme follows the device"
            keywords={['appearance', 'system']}
            onSelect={run(() => setTheme('system'))}
          />
          <Page
            icon={LogOut}
            label="Log out"
            keywords={['sign out']}
            onSelect={run(() => act.mutate(() => endpoints.logout().then(() => endSession(queryClient, router))))}
          />
        </CommandGroup>
      </CommandList>
    </Command>
  )
}

function Page({
  icon: Icon,
  label,
  keywords,
  onSelect,
}: {
  icon: LucideIcon
  label: string
  keywords?: string[]
  onSelect: () => void
}) {
  return (
    <CommandItem value={label} keywords={keywords} onSelect={onSelect}>
      <Icon />
      {label}
    </CommandItem>
  )
}

/** The sidebar's way in, with the shortcut beside it. */
export function CommandMenuSidebarButton() {
  const open = useOpenCommandMenu()
  return (
    <SidebarMenuButton tooltip={`Search (${MOD_KEY} K)`} onClick={open} className="text-muted-foreground">
      <Search />
      <span>Search…</span>
      <KbdGroup className="ml-auto group-data-[collapsible=icon]:hidden" aria-hidden>
        <Kbd>{MOD_KEY}</Kbd>
        <Kbd>K</Kbd>
      </KbdGroup>
    </SidebarMenuButton>
  )
}

/** The phone's way in: a search button in the page header (phones have no keyboard shortcut). */
export function CommandMenuHeaderButton() {
  const open = useOpenCommandMenu()
  return (
    <Button type="button" variant="ghost" size="icon-sm" aria-label="Search" className="md:hidden" onClick={open}>
      <Search />
    </Button>
  )
}
