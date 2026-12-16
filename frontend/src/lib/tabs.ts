// The pages' tabs: the sidebar lists them as each page's sub-items, and the pages render them
// with `PageTabs`. The open tab lives in the URL (`?tab=…`; the Library keeps `?view=…`), so a
// sidebar link opens it and Back steps through tabs.

/** The Add page: one link with its name, or many links to name later. */
export const ADD_TABS = ['one', 'many'] as const
export type AddTab = (typeof ADD_TABS)[number]
export const ADD_TAB_LABEL: Record<AddTab, string> = {
  one: 'One link',
  many: 'Many links',
}

export const DOWNLOAD_TABS = ['naming', 'active', 'waiting', 'failed', 'done'] as const
export type DownloadTab = (typeof DOWNLOAD_TABS)[number]
export const DOWNLOAD_TAB_LABEL: Record<DownloadTab, string> = {
  naming: 'Needs a name',
  active: 'In progress',
  waiting: 'Waiting',
  failed: 'Failed',
  done: 'Done',
}

export const ENCODING_TABS = ['now', 'merges', 'results'] as const
export type EncodingTab = (typeof ENCODING_TABS)[number]
export const ENCODING_TAB_LABEL: Record<EncodingTab, string> = {
  now: 'Now',
  merges: 'Merges',
  results: 'Results',
}

/** The Library's views, in `?view=` (absent is All). Review items have their own page. */
export const LIBRARY_TABS = ['all', 'duplicates', 'unnamed', 'parts'] as const
export type LibraryTab = (typeof LIBRARY_TABS)[number]
export const LIBRARY_TAB_LABEL: Record<LibraryTab, string> = {
  all: 'All',
  duplicates: 'Duplicates',
  unnamed: 'Badly named',
  parts: 'Parts',
}

export const SETTINGS_TABS = ['general', 'library', 'downloads', 'naming', 'extension'] as const
export type SettingsTab = (typeof SETTINGS_TABS)[number]
export const SETTINGS_TAB_LABEL: Record<SettingsTab, string> = {
  general: 'General',
  library: 'Library',
  downloads: 'Downloads',
  naming: 'Naming',
  extension: 'Extension',
}

export interface TabSearch<T extends string> {
  /** Absent: the page's first (or most useful) tab. */
  tab?: T
}

/** A router `validateSearch` that keeps `tab` when it names one of `tabs`, and drops it
 * otherwise. */
export const tabSearch =
  <T extends string>(tabs: readonly T[]) =>
  (search: Record<string, unknown>): TabSearch<T> => ({ tab: tabs.find((t) => t === search.tab) })
