import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useState, type ComponentProps } from 'react'
import { endpoints } from '@/api/endpoints'
import { keys } from '@/api/keys'
import { Combobox, ComboboxContent, ComboboxInput, ComboboxItem, ComboboxList } from '@/components/ui/combobox'
import { useDebouncedValue } from '@/hooks/use-debounced-value'

// Where one person's name ends in a People field: the separators the server splits on.
const PEOPLE_SEP = /(\s*(?:,|&|\+|\band\b|\bx\b|×)\s*)/i

/** The People field completes only the name being typed, after the last separator. */
function splitLast(kind: 'people' | 'collections', text: string): { head: string; word: string } {
  if (kind !== 'people') return { head: '', word: text }
  const parts = text.split(PEOPLE_SEP)
  const word = parts.pop() ?? ''
  return { head: parts.join(''), word }
}

interface SuggestInputProps extends Omit<ComponentProps<'input'>, 'value' | 'onChange' | 'defaultValue'> {
  kind: 'people' | 'collections'
  value: string
  onChange: (value: string) => void
}

/**
 * A free-text input that offers the library's people or collections as you type
 * (`/api/suggest`). The text is the value: picking a suggestion only completes the word
 * being typed.
 */
export function SuggestInput({ kind, value, onChange, onKeyDown, ...inputProps }: SuggestInputProps) {
  const [open, setOpen] = useState(false)
  const { head, word } = splitLast(kind, value)
  const query = useDebouncedValue(word.trim(), 120)
  const { data = [] } = useQuery({
    queryKey: keys.suggest(kind, query),
    queryFn: () => endpoints.suggest(kind, query),
    enabled: query.length > 0,
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  })
  const items = query ? data.filter((s) => s.toLowerCase() !== word.trim().toLowerCase()) : []

  return (
    <Combobox<string>
      items={items}
      filter={null}
      value={null}
      onOpenChange={setOpen}
      inputValue={value}
      onInputValueChange={(text, details) => {
        // Only typing changes the text. Base UI's own writes (the picked label, or '' as the
        // list closes with nothing selected, which it reports as a clear) are ignored.
        if (details.reason === 'input-change') onChange(text)
      }}
      onValueChange={(picked) => {
        if (picked) onChange(kind === 'people' ? `${head}${picked}` : picked)
      }}
    >
      <ComboboxInput
        showTrigger={false}
        autoComplete="off"
        spellCheck={false}
        className="w-full"
        {...inputProps}
        onKeyDown={(event) => {
          // Enter picks a suggestion while the list is open; it mustn't also submit the form.
          if (event.key === 'Enter' && open && items.length > 0) event.preventDefault()
          onKeyDown?.(event)
        }}
      />
      <ComboboxContent className="min-w-(--anchor-width)">
        <ComboboxList>
          {(item: string) => (
            <ComboboxItem key={item} value={item}>
              {item}
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  )
}
