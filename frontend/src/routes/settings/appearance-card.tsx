import { Monitor, Moon, Sun } from 'lucide-react'
import { useTheme } from 'next-themes'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, FieldLabel } from '@/components/ui/field'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { ACCENT_LABEL, ACCENTS, setAccent, useAccent, type Accent } from '@/lib/accent'

const THEMES = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'system', label: 'Device', icon: Monitor },
] as const

/** How clipvault looks in this browser: light or dark (in the account menu too), and the accent
 * colour of its buttons, links and ticks. */
export function AppearanceCard() {
  const { theme, setTheme } = useTheme()
  const accent = useAccent()
  return (
    <Card>
      <CardHeader>
        <CardTitle>Appearance</CardTitle>
        <CardDescription>Kept in this browser only.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        <Field>
          <FieldLabel id="theme-label">Theme</FieldLabel>
          <ToggleGroup
            variant="outline"
            spacing={0}
            value={[theme ?? 'system']}
            // Pressing the pressed one would clear the group: a theme is always chosen.
            onValueChange={(next) => next[0] && setTheme(next[0])}
            aria-labelledby="theme-label"
          >
            {THEMES.map(({ value, label, icon: Icon }) => (
              <ToggleGroupItem key={value} value={value}>
                <Icon data-icon="inline-start" />
                {label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </Field>
        <Field>
          <FieldLabel id="accent-label">Accent colour</FieldLabel>
          <ToggleGroup
            variant="outline"
            value={[accent]}
            onValueChange={(next) => next[0] && setAccent(next[0] as Accent)}
            aria-labelledby="accent-label"
            className="flex-wrap"
          >
            {ACCENTS.map((value) => (
              <ToggleGroupItem key={value} value={value}>
                {/* `data-accent` gives the swatch that accent's own --primary. */}
                <span data-accent={value} aria-hidden className="bg-primary size-3 rounded-full" />
                {ACCENT_LABEL[value]}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </Field>
      </CardContent>
    </Card>
  )
}
