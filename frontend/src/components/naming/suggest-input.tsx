import { useState, type ComponentProps } from 'react'
import { Combobox, ComboboxContent, ComboboxInput, ComboboxItem, ComboboxList } from '@/components/ui/combobox'
import { isSubmitShortcut } from '@/lib/shortcut'
import { useSuggestions } from './use-suggestions'

interface SuggestInputProps extends Omit<ComponentProps<'input'>, 'value' | 'onChange' | 'defaultValue'> {
  value: string
  onChange: (value: string) => void
}

/**
 * The Collection field: a free-text input that offers the library's collections as you type.
 * The text is the value: picking a suggestion only completes it. The first suggestion is highlighted as you type; Tab or Enter takes the
 * highlighted one (the arrows move it), and Tab with none moves on as usual.
 */
export function SuggestInput({ value, onChange, onKeyDown, ...inputProps }: SuggestInputProps) {
  const [open, setOpen] = useState(false)
  const [highlighted, setHighlighted] = useState<string | undefined>(undefined)
  const items = useSuggestions('collections', value)

  return (
    <Combobox<string>
      items={items}
      filter={null}
      value={null}
      autoHighlight
      onOpenChange={setOpen}
      onItemHighlighted={(item) => setHighlighted(item ?? undefined)}
      inputValue={value}
      onInputValueChange={(text, details) => {
        // Only typing changes the text. Base UI's own writes (the picked label, or '' as the
        // list closes with nothing selected, which it reports as a clear) are ignored.
        if (details.reason === 'input-change') onChange(text)
      }}
      onValueChange={(picked) => {
        if (picked) onChange(picked)
      }}
    >
      <ComboboxInput
        showTrigger={false}
        autoComplete="off"
        spellCheck={false}
        className="w-full"
        {...inputProps}
        onKeyDown={(event) => {
          // ⌘/Ctrl+Enter is the form's shortcut (the page listens for it), whatever the list
          // shows: the combobox mustn't take it to pick the highlighted suggestion.
          if (isSubmitShortcut(event)) {
            event.preventBaseUIHandler()
            onKeyDown?.(event)
            return
          }
          // Enter picks a suggestion while the list is open; it mustn't also submit the form.
          if (event.key === 'Enter' && open && items.length > 0) event.preventDefault()
          // Tab completes the name ; once nothing is
          // offered, Tab moves on.
          if (
            event.key === 'Tab' &&
            !event.shiftKey &&
            open &&
            highlighted !== undefined &&
            items.includes(highlighted)
          ) {
            event.preventDefault()
            onChange(highlighted)
            setHighlighted(undefined)
          }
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
