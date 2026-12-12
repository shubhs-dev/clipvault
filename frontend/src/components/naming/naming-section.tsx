import { NameFields, type NameValues } from './name-fields'
import { NamePreview } from './name-preview'
import type { Naming } from './use-naming'

interface NamingSectionProps {
  naming: Naming
  idPrefix: string
  /** Tighter spacing, for a form with room for little else. */
  compact?: boolean
  /** What a blank field becomes, shown as its placeholder. */
  blankAs?: NameValues
  /** "Will be saved as" under the fields; false when the form places it itself. */
  preview?: false | { empty: string; ext?: string }
}

/**
 * The naming part of every form that names a video (add, rename, Keep both, merge): People /
 * Title / Collection with the server's chips and pills, the × on a person the library doesn't
 * know, and the name it makes. All of it runs on `useNaming`, so a change to how naming
 * behaves reaches every form at once.
 */
export function NamingSection({ naming, idPrefix, compact = false, blankAs, preview }: NamingSectionProps) {
  return (
    <>
      <NameFields
        idPrefix={idPrefix}
        values={naming.values}
        onEdit={naming.edit}
        draft={naming.draft}
        basis={naming.basis}
        blankAs={blankAs}
        onIgnorePerson={naming.ignorePerson}
        compact={compact}
      />
      {preview && <NamePreview draft={naming.draft} empty={preview.empty} ext={preview.ext} />}
    </>
  )
}
