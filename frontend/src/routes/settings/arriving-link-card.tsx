import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useReplaceChoice, useSetReplaceChoice, type ReplaceChoice } from '@/lib/replace-choice'

const CHOICE_ITEMS: { value: ReplaceChoice; label: string }[] = [
  { value: 'ask', label: 'Ask each time' },
  { value: 'replace', label: 'Replace the form' },
  { value: 'keep', label: 'Keep the form' },
]

/** What the Add form does with a link the extension sends while it holds another. */
export function ArrivingLinkCard() {
  const choice = useReplaceChoice()
  const setReplaceChoice = useSetReplaceChoice()
  if (!choice) return null
  return (
    <Card>
      <CardHeader>
        <CardTitle>Links it sends</CardTitle>
      </CardHeader>
      <CardContent>
        <Field>
          <FieldLabel htmlFor="replace-choice">A link that arrives while the Add form holds another</FieldLabel>
          <Select
            items={CHOICE_ITEMS}
            value={choice}
            onValueChange={(v) => {
              if (v) setReplaceChoice(v)
            }}
          >
            <SelectTrigger id="replace-choice" className="w-full sm:w-64">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {CHOICE_ITEMS.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <FieldDescription>Keeping the form drops the link that came in.</FieldDescription>
        </Field>
      </CardContent>
    </Card>
  )
}
