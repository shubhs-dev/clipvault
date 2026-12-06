import { useNavigate } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { Badge } from '@/components/ui/badge'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'

export interface PageTab<T extends string> {
  value: T
  label: string
  /** Shown next to the label; absent shows none. */
  count?: number
  /** Leaves the tab out (e.g. a tab that only matters while it has something in it). */
  hidden?: boolean
}

interface PageTabsProps<T extends string> {
  tabs: readonly PageTab<T>[]
  /** The open tab, as the route's search read it; absent opens the first shown tab. */
  value: T | undefined
  /** The search param that holds the tab: `tab` on most pages, `view` on the Library. */
  param?: string
  /** A toolbar on the tab row's right (the open tab's actions). */
  actions?: ReactNode
  /** The panels: `TabsContent` from `@/components/ui/tabs`, one per tab. */
  children: ReactNode
}

/** A page's tabs, with the open one in the URL (`?tab=…`): a sidebar sub-item links straight to
 * it, and Back steps through tabs. Picking a tab keeps the page's other search params. */
export function PageTabs<T extends string>({ tabs, value, param = 'tab', actions, children }: PageTabsProps<T>) {
  const navigate = useNavigate()
  const shown = tabs.filter((t) => !t.hidden)
  const open = shown.find((t) => t.value === value)?.value ?? shown[0]?.value

  return (
    <Tabs
      value={open}
      onValueChange={(next: T) =>
        void navigate({ to: '.', search: (prev: Record<string, unknown>) => ({ ...prev, [param]: next }) })
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="max-w-full overflow-x-auto overflow-y-hidden">
          <TabsList>
            {shown.map((t) => (
              <TabsTrigger key={t.value} value={t.value}>
                {t.label}
                {t.count !== undefined && (
                  <Badge variant="secondary" className="h-5 min-w-5 px-1.5 tabular-nums">
                    {t.count}
                  </Badge>
                )}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
        {actions && <div className="flex items-center gap-2">{actions}</div>}
      </div>
      {children}
    </Tabs>
  )
}
