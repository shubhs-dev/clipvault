import { Ban, X } from 'lucide-react'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import type { NamedPart } from '@/api/models'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Combobox,
  ComboboxChip,
  ComboboxChips,
  ComboboxChipsInput,
  ComboboxContent,
  ComboboxItem,
  ComboboxList,
  useComboboxAnchor,
} from '@/components/ui/combobox'
import { isSubmitShortcut } from '@/lib/shortcut'
import { cn } from '@/lib/utils'
import { useSuggestions } from './use-suggestions'

// Between two people: what the server splits a People field on.
const PEOPLE_SEP = /\s*(?:,|&|\+|×|\band\b|\bx\b)\s*/i
// The same while typing, when "and" or "x" may still be the start of a name (Andy, Xavier).
const TYPED_SEP = /\s*[,&+×]\s*|\s+(?:and|x)\s+/i

const split = (text: string) =>
  text
    .split(PEOPLE_SEP)
    .map((name) => name.trim())
    .filter(Boolean)
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/** The field as it's being edited: pills, the text in the box, and the pills after it (when
 * one in the middle was opened to correct). */
interface Editing {
  before: string[]
  text: string
  after: string[]
}

const joined = ({ before, text, after }: Editing) => [...before, text.trim(), ...after].filter(Boolean).join(', ')

/** The names in the box become pills, each person once. */
function committed({ before, text, after }: Editing): Editing {
  const names = [...before]
  for (const name of split(text)) {
    if (![...names, ...after].some((n) => same(n, name))) names.push(name)
  }
  return { before: [...names, ...after], text: '', after: [] }
}

interface PeopleInputProps {
  id: string
  /** The people as one text, "Alice, Bob": what the forms keep and the server reads. */
  value: string
  onChange: (value: string, how: 'typed' | 'picked') => void
  /** The server's verdict on each name. */
  parts: NamedPart[]
  /** "Did you mean" taken for a name: `value` is the field with it. */
  onAccept: (text: string, spelling: string, value: string) => void
  /** Take a person the library doesn't know out, and skip them from now on. */
  onIgnore?: (name: string) => void
  placeholder?: string
}

/**
 * The People field: a pill per person, with the library's names offered as you type. A comma
 * (or another separator), Enter, or leaving the field makes what's typed a pill; until then it
 * already counts in `value`. Clicking a pill's name, or Backspace in the empty box, opens it to
 * correct, in its place.
 */
export function PeopleInput({ id, value, onChange, parts, onAccept, onIgnore, placeholder }: PeopleInputProps) {
  const [state, setState] = useState<Editing & { value: string }>()
  const [wantsOpen, setOpen] = useState(false)
  // Left by pressing something else, with the press not over yet.
  const [leaving, setLeaving] = useState(false)
  const [highlighted, setHighlighted] = useState<string>()
  const input = useRef<HTMLInputElement>(null)
  const anchor = useComboboxAnchor()

  // The text being typed holds while the field still says what this box last made of it; any
  // other change (a suggestion under the field, the page title's split) is all pills.
  const editing: Editing = state?.value === value ? state : { before: split(value), text: '', after: [] }
  const { before, text, after } = editing
  const pills = [...before, ...after]
  const items = useSuggestions('people', text).filter((name) => !pills.some((pill) => same(pill, name)))

  // An open list hides everything around it from screen readers, the pills included, so it's
  // open only with something to offer.
  const open = wantsOpen && items.length > 0

  const update = (next: Editing, how: 'typed' | 'picked') => {
    // Unknown stands for nobody: it goes once there is somebody.
    if (joined(next).includes(',')) {
      const known = (name: string) => !same(name, 'Unknown')
      next = { ...next, before: next.before.filter(known), after: next.after.filter(known) }
    }
    const nextValue = joined(next)
    setState({ ...next, value: nextValue })
    if (nextValue !== value) onChange(nextValue, how)
  }
  const commit = () => {
    if (text.trim() || after.length > 0) update(committed(editing), 'picked')
  }
  // Leaving by a press waits for its click: a pill is wider than its text, so the row could
  // wrap and move the button from under the pointer.
  const left = useEffectEvent(() => {
    setLeaving(false)
    if (document.activeElement !== input.current) commit()
  })
  useEffect(() => {
    if (!leaving) return
    let timer: ReturnType<typeof setTimeout>
    const released = () => {
      timer = setTimeout(left)
    }
    window.addEventListener('mouseup', released)
    return () => {
      window.removeEventListener('mouseup', released)
      clearTimeout(timer)
    }
  }, [leaving])
  const pick = (name: string) => update(committed({ ...editing, text: name }), 'picked')
  const remove = (index: number) =>
    update(
      {
        before: before.filter((_, i) => i !== index),
        text,
        after: after.filter((_, i) => i !== index - before.length),
      },
      'picked',
    )
  /** Open a pill to correct it; what was being typed becomes one first. */
  const edit = (index: number) => {
    const name = pills[index]!
    const typed = split(text)
    const all = [...before, ...typed, ...after]
    const at = index < before.length ? index : index + typed.length
    update({ before: all.slice(0, at), text: name, after: all.slice(at + 1) }, 'typed')
    input.current?.focus()
  }

  const chip = (name: string, index: number) => {
    const part = parts.find((p) => same(p.text, name))
    return (
      <ComboboxChip
        // The same name can be there twice (typed so before): the place tells them apart.
        key={`${index}-${name}`}
        aria-label={name}
        data-role="people"
        showRemove={false}
        className="h-auto min-h-6 max-w-full flex-wrap justify-start gap-x-1.5 gap-y-0 bg-role-people-muted pr-0.5 dark:bg-role-people-muted"
        onKeyDown={(event) => {
          // The chip's own keys (arrows, Backspace) aren't for the buttons in it.
          if (event.target !== event.currentTarget) event.preventBaseUIHandler()
          else if (event.key === 'Enter') {
            event.preventBaseUIHandler()
            event.preventDefault()
            edit(index)
          }
        }}
      >
        <button
          type="button"
          tabIndex={-1}
          aria-label={`Edit ${name}`}
          title="Edit"
          className="min-w-0 cursor-text truncate"
          onClick={() => edit(index)}
        >
          {name}
        </button>
        {part?.match === 'new' && <Badge variant="outline">new</Badge>}
        {part?.match === 'loose' && part.suggestion && (
          <Button
            type="button"
            variant="link"
            size="xs"
            className="h-auto p-0"
            onClick={() => {
              const swap = (n: string, i: number) => (i === index ? part.suggestion : n)
              const next = committed({
                before: before.map(swap),
                text,
                after: after.map((n, i) => swap(n, before.length + i)),
              })
              onAccept(part.text, part.suggestion, joined(next))
            }}
          >
            did you mean {part.suggestion}?
          </Button>
        )}
        <span className="flex items-center">
          {onIgnore && part && part.match !== 'exact' && (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              className="size-5"
              aria-label={`Ignore ${name}`}
              title="Take out, and skip from now on"
              onClick={() => onIgnore(part.text)}
            >
              <Ban />
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            tabIndex={-1}
            className="size-5"
            aria-label={`Remove ${name}`}
            title="Remove"
            onClick={() => {
              remove(index)
              input.current?.focus()
            }}
          >
            <X />
          </Button>
        </span>
      </ComboboxChip>
    )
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
        const pasted = 'inputType' in details.event && details.event.inputType === 'insertFromPaste'
        const names = typed.split(TYPED_SEP)
        if (names.length === 1) update({ ...editing, text: typed }, 'typed')
        else if (pasted) update(committed({ ...editing, text: typed }), 'picked')
        else {
          // A separator finishes the names before it; the rest is still being typed.
          const rest = names.pop()!
          const done = committed({ before, text: names.join(', '), after: [] })
          const kept = done.before.filter((name) => !after.some((n) => same(n, name)))
          update({ before: kept, text: rest, after }, 'typed')
        }
      }}
      onValueChange={(next, details) => {
        // Escape is the dialog's to close it, never a way to empty the field.
        if (details.reason === 'escape-key') {
          details.allowPropagation()
          return
        }
        const added = next.find((name) => !pills.includes(name))
        if (added !== undefined) pick(added)
        else {
          // A pill focused with the arrows and deleted.
          const gone = pills.findIndex((name, i) => next[i] !== name)
          if (gone !== -1) remove(gone)
        }
      }}
    >
      <ComboboxChips ref={anchor} className="w-full">
        {before.map((name, i) => chip(name, i))}
        <ComboboxChipsInput
          key="input"
          ref={input}
          id={id}
          // As wide as its text, so a name corrected between two pills shows whole.
          className={cn('max-w-full basis-auto field-sizing-content', pills.length > 0 && 'min-w-8')}
          placeholder={pills.length > 0 ? '' : placeholder}
          autoComplete="off"
          spellCheck={false}
          onBlur={() => {
            if (document.querySelector(':active')) setLeaving(true)
            else commit()
          }}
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
              // Finishes the name; Enter in the empty box submits the form as usual.
              event.preventDefault()
              event.preventBaseUIHandler()
              commit()
            } else if (event.key === 'Tab' && !event.shiftKey && offered) {
              event.preventDefault()
              pick(highlighted)
              setHighlighted(undefined)
            } else if (event.key === 'Backspace' && text === '') {
              event.preventDefault()
              event.preventBaseUIHandler()
              if (before.length > 0) edit(before.length - 1)
            }
          }}
        />
        {after.map((name, i) => chip(name, before.length + i))}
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
