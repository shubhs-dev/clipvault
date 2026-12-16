import { Kbd } from '@/components/ui/kbd'
import { useCardKeys } from './card-keys'

const KEYS: [keys: string[], does: string][] = [
  [['J', 'K'], 'next, previous'],
  [['1', '2'], 'keep only that copy'],
  [['B'], 'keep them all'],
  [['F'], 'compare frames'],
]

/** Turns the copy cards' keys on, and says what they are where there's likely a keyboard. */
export function CardKeys() {
  useCardKeys()
  return (
    <p className="text-muted-foreground hidden flex-wrap items-center gap-x-4 gap-y-1 text-xs md:flex pointer-coarse:hidden">
      {KEYS.map(([keys, does]) => (
        <span key={does} className="flex items-center gap-1">
          {keys.map((key) => (
            <Kbd key={key}>{key}</Kbd>
          ))}
          {does}
        </span>
      ))}
    </p>
  )
}
