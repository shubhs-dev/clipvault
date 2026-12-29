import { useRef, useState } from 'react'
import type { NamedPart } from '@/api/models'
import {
  Combobox,
  ComboboxChips,
  ComboboxChipsInput,
  ComboboxContent,
  ComboboxItem,
  ComboboxList,
  useComboboxAnchor,
} from '@/components/ui/combobox'
import { isSubmitShortcut } from '@/lib/shortcut'
import { NameChip } from './name-chip'
import { useLeave } from './use-leave'
import { useSuggestions } from './use-suggestions'

interface CollectionInputProps {
  id: string
  value: string
  onChange: (value: string, how: 'typed' | 'picked') => void
  /** The server's verdict on the collection. */
  part: NamedPart | null | undefined
  /** "Did you mean" taken. */
  onAccept: (text: string, spelling: string) => void
  placeholder?: string
}

/**
 * The Collection field: one name, a pill once it's entered, with the library's collections
 * offered as you type. What's typed counts in `value` at once; Enter, picking a suggestion or
 * leaving the field makes it the pill. Going into the field opens the pill to correct it, and
 * typing beside one (after Enter) starts another in its place.
 */
export function CollectionInput({ id, value, onChange, part, onAccept, placeholder }: CollectionInputProps) {
  // Whether the name is text in the box, rather than a pill.
  const [editing, setEditing] = useState(false)
  const [wantsOpen, setOpen] = useState(false)
  const [highlighted, setHighlighted] = useState<string>()
  const input = useRef<HTMLInputElement>(null)
  const anchor = useComboboxAnchor()

  const name = value.trim()
  const pills = name && !editing ? [name] : []
  const text = editing ? value : ''
  const items = useSuggestions('collections', text)
  // An open list hides everything around it from screen readers, so only with something in it.
  const open = wantsOpen && items.length > 0

  const onBlur = useLeave(input, () => setEditing(false))
  const edit = () => {
    setEditing(true)
    input.current?.focus()
  }
  const pick = (picked: string) => {
    onChange(picked, 'picked')
    setEditing(false)
  }
  const remove = () => {
    onChange('', 'picked')
    edit()
  }

  return (
    <Combobox<string, true>
      multiple
      items={items}
      filter={null}
      value={pills}
      autoHighlight
      open={open}
      onOpenChange={setOpen}
      onItemHighlighted={(item) => setHighlighted(item ?? undefined)}
      inputValue={text}
      onInputValueChange={(typed, details) => {
        // Only typing changes the text; Base UI's own writes (a pick, the list closing) don't.
        if (details.reason !== 'input-change') return
        setEditing(true)
        onChange(typed, 'typed')
      }}
      onValueChange={(next, details) => {
        // Escape is the dialog's to close it, never a way to empty the field.
        if (details.reason === 'escape-key') {
          details.allowPropagation()
          return
        }
        const picked = next.find((item) => !pills.includes(item))
        if (picked !== undefined) pick(picked)
        else if (pills.length > 0 && next.length === 0) remove() // the pill focused with the arrows and deleted
      }}
    >
      <ComboboxChips ref={anchor} className="w-full">
        {pills.map((pill) => (
          <NameChip
            key={pill}
            name={pill}
            role="collection"
            // The answer for an earlier text says nothing about this one.
            part={part?.text === pill ? part : undefined}
            onEdit={edit}
            onRemove={remove}
            onAccept={({ text: typed, suggestion }) => onAccept(typed, suggestion)}
          />
        ))}
        <ComboboxChipsInput
          key="input"
          ref={input}
          id={id}
          className={pills.length > 0 ? 'min-w-8' : undefined}
          placeholder={pills.length > 0 ? '' : placeholder}
          autoComplete="off"
          spellCheck={false}
          onFocus={() => setEditing(true)}
          onBlur={onBlur}
          onKeyDown={(event) => {
            // ⌘/Ctrl+Enter is the form's shortcut (the page listens for it), whatever the list
            // shows: the combobox mustn't take it to pick the highlighted suggestion.
            if (isSubmitShortcut(event)) {
              event.preventBaseUIHandler()
              return
            }
            // An input method's own Enter and Backspace.
            if (event.nativeEvent.isComposing) return
            const offered = open && highlighted !== undefined && items.includes(highlighted)
            if (event.key === 'Enter' && !offered && text.trim()) {
              // Makes the pill, with the server's verdict on it; Enter again submits the form.
              event.preventDefault()
              event.preventBaseUIHandler()
              setEditing(false)
            } else if (event.key === 'Tab' && !event.shiftKey && offered) {
              event.preventDefault()
              pick(highlighted)
              setHighlighted(undefined)
            } else if (event.key === 'Backspace' && pills.length > 0) {
              event.preventDefault()
              event.preventBaseUIHandler()
              edit()
            }
          }}
        />
      </ComboboxChips>
      <ComboboxContent anchor={anchor} className="min-w-(--anchor-width)">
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
