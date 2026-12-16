import { Monitor, Moon, Sun } from 'lucide-react'
import { useTheme } from 'next-themes'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, FieldLabel } from '@/components/ui/field'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'

const THEMES = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'system', label: 'Device', icon: Monitor },
] as const

/** How clipvault looks in this browser. The theme is in the account menu too. */
export function AppearanceCard() {
  const { theme, setTheme } = useTheme()
  return (
    <Card>
      <CardHeader>
        <CardTitle>Appearance</CardTitle>
        <CardDescription>Kept in this browser only.</CardDescription>
      </CardHeader>
      <CardContent>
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
      </CardContent>
    </Card>
  )
}
