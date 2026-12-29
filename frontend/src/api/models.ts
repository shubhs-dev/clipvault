// Short names for the generated schema's types (`schema.d.ts`, from the backend's Pydantic
// models). Nothing here is written by hand beyond the names.
import type { components, operations } from './schema'

type Schemas = components['schemas']

export type State = Schemas['State']
export type DownloadRow = Schemas['DownloadRow']
export type DownloadStatus = DownloadRow['status']
/** Where a waiting download or file goes in its line. */
export type MoveTo = Schemas['MoveIn']['to']
export type Overall = Schemas['Overall']
export type Pipeline = Schemas['Pipeline']
export type InProgress = Schemas['InProgress']
export type CurrentFile = Schemas['CurrentFile']
export type RecentFile = Schemas['RecentFile']
export type MergeJob = Schemas['MergeJob']
export type IndexProgress = Schemas['IndexProgress']
export type Me = Schemas['Me']

export type NamedPart = Schemas['NamedPart']
export type Found = Schemas['Found']
export type Draft = Schemas['Draft']
export type Segment = Schemas['Segment']
export type Role = Segment['role']
export type NameOut = Schemas['NameOut']
export type Seen = Schemas['Seen']

export type Video = Schemas['Video']
export type PendingEdit = Schemas['PendingEdit']
export type LibraryPage = Schemas['LibraryPage']
export type ReviewItem = Schemas['ReviewItem']
export type MediaInfo = Schemas['MediaInfo']
export type AudioTrack = Schemas['AudioTrack']

export type LibraryQuery = NonNullable<operations['library_api_library_get']['parameters']['query']>
export type VideoDetail = Schemas['VideoDetail']
export type CompareOut = Schemas['CompareOut']
/** Which of several copies to keep, and what each is best at (the server's `core.judge`). */
export type Judgement = Schemas['Judgement']
export type Fact = Judgement['best'][number][number]
/** The name a copy could have if it's kept, filled in from the ones that go. */
export type NameFill = Schemas['NameFill']
export type DuplicateSet = Schemas['DuplicateSet']
export type DuplicatesOut = Schemas['DuplicatesOut']
export type DuplicatesQuery = NonNullable<operations['duplicates_api_library_duplicates_get']['parameters']['query']>
export type SentLinkChoice = Schemas['SentLink']['choice']
export type CopyPreference = Schemas['CopyPreference']['prefer']
export type Storage = Schemas['Storage']
export type StorageMode = Storage['mode']
export type Conflict = Schemas['Conflict']
export type CopyFacts = Schemas['CopyFacts']
export type LibraryDisk = State['library_disk']
export type PartGroup = Schemas['PartGroup']
export type PartMember = Schemas['PartMember']
export type MergePlan = Schemas['MergePlan']
export type MergeNote = Schemas['MergeNote']
export type Remembered = Schemas['Remembered']
export type AcceptedSpelling = Schemas['AcceptedSpelling']
/** The views the server lists (`/api/library?view=`). */
export type LibraryView = 'all' | 'unnamed'
/** What the Library page can show: those, plus the sets of duplicates and of parts. */
export type LibraryScreen = LibraryView | 'duplicates' | 'parts'
