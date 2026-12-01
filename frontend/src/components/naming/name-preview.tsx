import { TriangleAlert } from 'lucide-react'
import type { Draft } from '@/api/models'
import { Alert, AlertDescription } from '@/components/ui/alert'

interface NamePreviewProps {
  draft: Draft | undefined
  /** Shown when the name is empty, e.g. "Named after the video's own title". */
  empty: string
  /** The file's extension, when known; ".ext" otherwise. */
  ext?: string
}

/** "Saved as" the server's name, its problems, and the library videos it would duplicate. */
export function NamePreview({ draft, empty, ext = '.ext' }: NamePreviewProps) {
  const problems = draft?.stem ? draft.problems : []
  const sameAs = draft?.same_as ?? []
  return (
    <div className="flex flex-col gap-2" aria-live="polite">
      <div className="text-sm">
        <span className="text-muted-foreground mr-2">Saved as</span>
        {draft?.stem ? (
          <code className="bg-muted rounded px-1.5 py-0.5 break-all">{`${draft.stem}${ext}`}</code>
        ) : (
          <span className="text-muted-foreground">{empty}</span>
        )}
      </div>
      {problems.length > 0 && (
        <ul className="text-destructive list-disc pl-5 text-sm">
          {problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}
      {sameAs.length > 0 && (
        <Alert>
          <TriangleAlert />
          <AlertDescription>
            Already in the library as {sameAs.join(', ')}. clipvault will treat them as the same video and keep
            only the better copy. If they're different videos, change the title.
          </AlertDescription>
        </Alert>
      )}
    </div>
  )
}
