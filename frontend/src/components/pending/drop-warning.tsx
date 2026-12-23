import { TriangleAlert } from 'lucide-react'
import type { PendingEdit } from '@/api/models'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { PendingList } from './pending-list'

/** Before an edit that drops pending ones: every one that would go. */
export function DropWarning({ edits }: { edits: PendingEdit[] }) {
  const one = edits.length === 1
  return (
    <div className="flex flex-col gap-3">
      <Alert variant="destructive">
        <TriangleAlert />
        <AlertTitle>{one ? 'This drops a pending edit' : `This drops ${edits.length} pending edits`}</AlertTitle>
        <AlertDescription>
          {one ? "It hasn't been applied, and won't be." : "They haven't been applied, and won't be."}
        </AlertDescription>
      </Alert>
      <PendingList edits={edits} label="Pending edits that would be dropped" all />
    </div>
  )
}
