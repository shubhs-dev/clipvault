import { CopyPreferenceField } from '@/components/copies/preference'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'

/** Which of several copies of a video the page ticks and suggests. Kept on the server. */
export function CopiesCard() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Comparing copies</CardTitle>
        <CardDescription>
          What Review, Duplicates and Compare tick and suggest. Nothing is moved until you choose, and what the pipeline
          replaces by itself doesn't change.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <CopyPreferenceField />
      </CardContent>
    </Card>
  )
}
