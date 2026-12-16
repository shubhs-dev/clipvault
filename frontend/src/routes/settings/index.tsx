import { useSearch } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import type { State } from '@/api/models'
import { useLiveSelect } from '@/api/queries'
import { PageBody, PageHeader } from '@/components/page-header'
import { PageTabs } from '@/components/page-tabs'
import { TabsContent } from '@/components/ui/tabs'
import { SETTINGS_TAB_LABEL, SETTINGS_TABS, type SettingsTab } from '@/lib/tabs'
import { AboutCard } from './about-card'
import { AppearanceCard } from './appearance-card'
import { ArrivingLinkCard } from './arriving-link-card'
import { CopiesCard } from './copies-card'
import { DiskCard } from './disk-card'
import { DownloadsCard } from './downloads-card'
import { ExtensionCard } from './extension-card'
import { NamingCard } from './naming-card'
import { SiteMaxCard } from './site-max-card'

const isDownloadOnly = (s: State) => s.mode === 'download-only'

/**
 * Everything that can be set, in tabs, a card for each subject. What isn't marked as this
 * browser's own is kept on the server, so it's the same on every device. Settings used in the
 * middle of a page's work (the speed limit, auto retry, which copy to prefer, the theme) are
 * here and there both.
 */
export function SettingsPage() {
  const { tab } = useSearch({ strict: false }) as { tab?: string }
  const downloadOnly = useLiveSelect(isDownloadOnly)
  const open = SETTINGS_TABS.find((t) => t === tab) ?? 'general'

  const cards: Record<SettingsTab, ReactNode> = {
    general: (
      <>
        <AppearanceCard />
        <AboutCard />
      </>
    ),
    library: (
      <>
        {!downloadOnly && <CopiesCard />}
        <DiskCard />
      </>
    ),
    downloads: (
      <>
        <DownloadsCard />
        <SiteMaxCard />
      </>
    ),
    naming: <NamingCard />,
    extension: (
      <>
        <ExtensionCard />
        <ArrivingLinkCard />
      </>
    ),
  }

  return (
    <>
      <PageHeader title="Settings" />
      <PageBody className="mx-auto w-full max-w-3xl">
        <PageTabs tabs={SETTINGS_TABS.map((value) => ({ value, label: SETTINGS_TAB_LABEL[value] }))} value={open}>
          {SETTINGS_TABS.map((value) => (
            <TabsContent key={value} value={value} className="mt-4 flex flex-col gap-4">
              {cards[value]}
            </TabsContent>
          ))}
        </PageTabs>
      </PageBody>
    </>
  )
}
