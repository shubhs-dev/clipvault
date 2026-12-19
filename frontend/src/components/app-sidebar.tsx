import { Link, useLocation } from '@tanstack/react-router'
import { ChevronRight, CirclePlus, Cpu, Download, Film, Inbox, Settings, type LucideIcon } from 'lucide-react'
import { useState, type ReactElement, type ReactNode } from 'react'
import type { State } from '@/api/models'
import { useConnected, useLiveSelect, useReviewCount } from '@/api/queries'
import { ClearFinishedButton } from '@/components/clear-finished'
import { CommandMenuSidebarButton } from '@/components/command-menu'
import { DiskMeter } from '@/components/disk-meter'
import { Hint } from '@/components/hint'
import { NavUser } from '@/components/nav-user'
import { DownloadsSummary, EncodingSummary } from '@/components/nav-activity'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarRail,
  useSidebar,
} from '@/components/ui/sidebar'
import {
  DOWNLOAD_TAB_LABEL,
  DOWNLOAD_TABS,
  ENCODING_TAB_LABEL,
  ENCODING_TABS,
  LIBRARY_TAB_LABEL,
  LIBRARY_TABS,
  SETTINGS_TAB_LABEL,
  SETTINGS_TABS,
  type DownloadTab,
  type EncodingTab,
} from '@/lib/tabs'
import { Logo } from '@/components/logo'
import { useLibraryLinkSearch } from '@/lib/library-memory'
import { cn } from '@/lib/utils'
import { groupDownloads } from '@/routes/downloads/state'

/** The app's sidebar (shadcn's inset sidebar, collapsing to icons): which library this is, Add,
 * the pages with their tabs as sub-items, and the account menu. On phones it's a sheet opened
 * from the page header. */
export function AppSidebar() {
  return (
    <Sidebar variant="inset" collapsible="icon">
      <SidebarHeader>
        <LibraryStatus />
        <DiskMeter className="px-1.5 group-data-[collapsible=icon]:hidden" />
      </SidebarHeader>
      <SidebarContent>
        <NavMain />
      </SidebarContent>
      <SidebarFooter>
        <NavSettings />
        <NavUser />
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  )
}

/** Settings, at the foot of the nav beside the account. */
function NavSettings() {
  const { pathname, search } = useLocation()
  const tab = (search as { tab?: string }).tab ?? 'general'
  const onSettings = pathname === '/settings'
  return (
    <SidebarMenu>
      <NavItem
        label="Settings"
        icon={Settings}
        active={onSettings}
        link={<Link to="/settings" />}
        sub={SETTINGS_TABS.map((t) => ({
          key: t,
          label: SETTINGS_TAB_LABEL[t],
          active: onSettings && tab === t,
          link: <Link to="/settings" search={{ tab: t }} />,
        }))}
      />
    </SidebarMenu>
  )
}

const libraryOf = (s: State) => ({ downloadOnly: s.mode === 'download-only', name: s.library_name, target: s.target })

/** Which library this is (or download-only mode), and whether live updates are arriving. */
function LibraryStatus() {
  const library = useLiveSelect(libraryOf)
  const connected = useConnected()
  return (
    <Hint
      side="right"
      label={
        <span className="flex flex-col">
          <span>{connected === false ? 'Reconnecting…' : 'Live updates'}</span>
          {library?.target && <span className="break-all opacity-70">{library.target}</span>}
        </span>
      }
    >
      <div className="flex h-12 items-center gap-2 px-1.5 group-data-[collapsible=icon]:px-0">
        <div className="bg-sidebar-primary text-sidebar-primary-foreground relative flex size-8 shrink-0 items-center justify-center rounded-lg">
          <Logo className="size-full" />
          <span
            role="status"
            aria-label={connected === false ? 'Reconnecting' : 'Live'}
            className={cn(
              'ring-sidebar absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full ring-2',
              connected === false ? 'bg-destructive animate-pulse' : 'bg-primary',
            )}
          />
        </div>
        <div className="grid min-w-0 flex-1 text-left text-sm leading-tight group-data-[collapsible=icon]:hidden">
          <span className="truncate font-semibold">clipvault</span>
          <span className="text-muted-foreground truncate text-xs">
            {library ? (library.downloadOnly ? 'download only' : library.name) : '…'}
          </span>
        </div>
      </div>
    </Hint>
  )
}

const isDownloadOnly = (s: State) => s.mode === 'download-only'

const downloadCounts = (s: State): Record<DownloadTab, number> => {
  const g = groupDownloads(s)
  return {
    naming: g.naming.length,
    active: g.active.length,
    waiting: g.waiting.length,
    failed: g.failed.length,
    done: g.done.length,
  }
}
const encodingCounts = (s: State): Partial<Record<EncodingTab, number>> =>
  s.pipeline ? { merges: s.pipeline.merges.length, results: s.pipeline.recent.length } : {}

/** Add, then the pages. Downloads, Encoding, Library and Settings open (by their chevron) to show their tabs; no Encoding in
 * download-only mode. */
export function NavMain() {
  const { pathname, search } = useLocation()
  const tab = (search as { tab?: string }).tab
  const view = (search as { view?: string }).view ?? 'all'
  const downloadOnly = useLiveSelect(isDownloadOnly)
  const reviewCount = useReviewCount() ?? 0
  const downloads = useLiveSelect(downloadCounts)
  const encoding = useLiveSelect(encodingCounts) ?? {}

  // Needs a name and Waiting only matter while they hold something, as on the page.
  const downloadTabs = DOWNLOAD_TABS.filter((t) => !((t === 'naming' || t === 'waiting') && !downloads?.[t]))
  const onDownloads = pathname === '/downloads'
  const onEncoding = pathname === '/encoding'
  const onLibrary = pathname === '/library'
  const librarySearch = useLibraryLinkSearch()

  return (
    <>
      <SidebarGroup>
        {/* As shadcn's dashboard block: the filled primary action, then a gap-2 before the rest. */}
        <SidebarGroupContent className="flex flex-col gap-2">
          <SidebarMenu>
            <SidebarMenuItem className="flex items-center gap-2 group-data-[collapsible=icon]:flex-col">
              <SidebarMenuButton
                tooltip="Add"
                render={<Link to="/add" />}
                className="bg-primary text-primary-foreground hover:bg-primary/90 hover:text-primary-foreground active:bg-primary/90 active:text-primary-foreground data-active:bg-primary data-active:text-primary-foreground min-w-8 flex-1"
              >
                <CirclePlus />
                <span>Add</span>
              </SidebarMenuButton>
              <ClearFinishedButton />
            </SidebarMenuItem>
          </SidebarMenu>
          <SidebarMenu>
            <SidebarMenuItem>
              <CommandMenuSidebarButton />
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarGroupContent>
      </SidebarGroup>
      <SidebarGroup>
        <SidebarGroupContent>
          <SidebarMenu>
            <NavItem
              label="Downloads"
              icon={Download}
              active={onDownloads}
              link={<Link to="/downloads" />}
              summary={<DownloadsSummary />}
              sub={downloadTabs.map((t) => ({
                key: t,
                label: DOWNLOAD_TAB_LABEL[t],
                count: downloads?.[t],
                active: onDownloads && (tab ?? downloadTabs[0]) === t,
                link: <Link to="/downloads" search={{ tab: t }} />,
              }))}
            />
            {!downloadOnly && (
              <NavItem
                label="Encoding"
                icon={Cpu}
                active={onEncoding}
                link={<Link to="/encoding" />}
                summary={<EncodingSummary />}
                sub={ENCODING_TABS.map((t) => ({
                  key: t,
                  label: ENCODING_TAB_LABEL[t],
                  count: encoding[t],
                  active: onEncoding && (tab ?? 'now') === t,
                  link: <Link to="/encoding" search={{ tab: t }} />,
                }))}
              />
            )}
            <NavItem
              label="Library"
              icon={Film}
              active={onLibrary}
              link={<Link to="/library" search={librarySearch} />}
              sub={LIBRARY_TABS.map((v) => ({
                key: v,
                label: LIBRARY_TAB_LABEL[v],
                active: onLibrary && view === v,
                link: <Link to="/library" search={{ ...librarySearch, view: v === 'all' ? undefined : v }} />,
              }))}
            />
            <NavItem
              label="Review"
              icon={Inbox}
              active={pathname === '/review'}
              link={<Link to="/review" />}
              badge={reviewCount > 0 ? reviewCount : undefined}
            />
          </SidebarMenu>
        </SidebarGroupContent>
      </SidebarGroup>
    </>
  )
}

interface SubItem {
  key: string
  label: string
  count?: number
  active: boolean
  link: ReactElement
}

interface NavItemProps {
  label: string
  icon: LucideIcon
  active: boolean
  link: ReactElement
  /** Live progress under the item (hidden while collapsed to icons). */
  summary?: ReactNode
  /** The page's tabs; the item opens and closes to show them. */
  sub?: SubItem[]
  badge?: number
}

/** One page in the nav. The item itself links to the page; with tabs, only the chevron beside it
 * opens and closes the list. */
function NavItem({ label, icon: Icon, active, link, summary, sub, badge }: NavItemProps) {
  const { isMobile, setOpenMobile } = useSidebar()
  // Closed until the chevron opens it: opening the page leaves it as it is.
  const [open, setOpen] = useState(false)
  // On a phone the sidebar is a sheet: following a link closes it.
  const close = () => {
    if (isMobile) setOpenMobile(false)
  }

  const button = (
    <SidebarMenuButton tooltip={label} isActive={active} render={link} onClick={close}>
      <Icon />
      <span>{label}</span>
    </SidebarMenuButton>
  )

  if (!sub?.length) {
    return (
      <SidebarMenuItem>
        {button}
        {badge !== undefined && (
          <SidebarMenuBadge className="bg-destructive/10 text-destructive">{badge}</SidebarMenuBadge>
        )}
        {summary}
      </SidebarMenuItem>
    )
  }

  return (
    <Collapsible open={open} onOpenChange={setOpen} render={<SidebarMenuItem />}>
      {button}
      <CollapsibleTrigger
        render={<SidebarMenuAction className="data-panel-open:rotate-90" />}
        aria-label={`${label} tabs`}
      >
        <ChevronRight />
      </CollapsibleTrigger>
      {summary}
      <CollapsibleContent>
        <SidebarMenuSub>
          {sub.map((s) => (
            <SidebarMenuSubItem key={s.key}>
              <SidebarMenuSubButton isActive={s.active} render={s.link} onClick={close}>
                <span className="min-w-0 flex-1 truncate">{s.label}</span>
                {s.count !== undefined && s.count > 0 && (
                  <span className="text-muted-foreground ml-auto text-xs tabular-nums">{s.count}</span>
                )}
              </SidebarMenuSubButton>
            </SidebarMenuSubItem>
          ))}
        </SidebarMenuSub>
      </CollapsibleContent>
    </Collapsible>
  )
}
