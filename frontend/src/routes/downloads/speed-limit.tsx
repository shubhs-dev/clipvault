import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import { endpoints } from '@/api/endpoints'
import type { State } from '@/api/models'
import { useLiveSelect } from '@/api/queries'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { paceLine } from './state'

const NONE = 'none'
const CUSTOM = 'custom'
const PRESETS = [1, 2, 5, 10]
const ITEMS = [
  { value: NONE, label: 'No limit' },
  ...PRESETS.map((n) => ({ value: String(n), label: `${n} MB/s` })),
  { value: CUSTOM, label: 'Custom…' },
]

const pace = (state: State) => state.pace

/** The cap on total download speed, and how many downloads run at once under it. The page
 * shows what the server reports: a choice only calls the route, the new `pace` comes back
 * through the state stream. */
export function SpeedLimit() {
  const live = useLiveSelect(pace)
  const [customOpen, setCustomOpen] = useState(false)
  // What's typed in the custom field; null shows the current custom cap.
  const [typed, setTyped] = useState<string | null>(null)
  const set = useMutation({ mutationFn: endpoints.downloads.setLimit })

  if (!live) return null
  const limit = live.limit_mbps
  const isPreset = limit !== null && PRESETS.includes(limit)
  const selected = customOpen || (limit !== null && !isPreset) ? CUSTOM : limit === null ? NONE : String(limit)
  const showCustom = selected === CUSTOM
  const custom = typed ?? (limit !== null && !isPreset ? String(limit) : '')
  const value = Number(custom)
  const valid = custom.trim() !== '' && Number.isFinite(value) && value > 0

  function choose(next: string | null) {
    if (next === null) return
    if (next === CUSTOM) {
      setTyped(null)
      setCustomOpen(true)
      return
    }
    setCustomOpen(false)
    set.mutate(next === NONE ? null : Number(next))
  }

  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-4">
      <div className="flex flex-wrap items-center gap-2">
        <span id="speed-limit-label" className="text-sm whitespace-nowrap text-muted-foreground">
          Speed limit
        </span>
        <Select items={ITEMS} value={selected} onValueChange={choose} disabled={set.isPending}>
          <SelectTrigger aria-labelledby="speed-limit-label" className="min-w-32">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {ITEMS.map((item) => (
              <SelectItem key={item.value} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {showCustom && (
          <form
            className="flex items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              if (!valid) return
              setCustomOpen(false)
              setTyped(null)
              set.mutate(value)
            }}
          >
            <Input
              type="number"
              inputMode="decimal"
              min="0"
              step="any"
              aria-label="Custom speed limit in MB/s"
              placeholder="MB/s"
              className="w-20"
              value={custom}
              onChange={(e) => setTyped(e.target.value)}
            />
            <Button type="submit" size="sm" disabled={!valid || set.isPending}>
              Set
            </Button>
          </form>
        )}
      </div>
      <p className="text-sm text-muted-foreground" data-testid="pace-line">
        {paceLine(live)}
      </p>
    </div>
  )
}
