import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'
import { frameUrl } from '@/api/client'
import type { Video } from '@/api/models'
import {
  ResponsiveDialog,
  ResponsiveDialogBody,
  ResponsiveDialogContent,
  ResponsiveDialogDescription,
  ResponsiveDialogFooter,
  ResponsiveDialogHeader,
  ResponsiveDialogTitle,
} from '@/components/responsive-dialog'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { humanDuration } from '@/lib/format'
import { cn } from '@/lib/utils'
import { mayNotLineUp, moments } from './frames'

interface FrameCompareProps {
  copies: { label: string; video: Video }[]
  onClose: () => void
}

/** A frame that arrived (its width in pixels), or one that couldn't be read. */
type Loaded = number | 'failed'

/**
 * The same moment of each copy at its own resolution, all in one place: picking a copy, or
 * clicking the picture for the next one, flips between them without moving, so what's sharper
 * shows. Full size gives every copy the widest one's pixels, to scroll around in; the place
 * scrolled to stays through a flip.
 */
export function FrameCompare({ copies, onClose }: FrameCompareProps) {
  const at = moments(copies.map((c) => c.video))
  const [moment, setMoment] = useState(Math.floor(at.length / 2))
  const [shown, setShown] = useState(0)
  const [full, setFull] = useState(false)
  // By URL, so a frame of another moment never counts as this one's.
  const [loaded, setLoaded] = useState<Record<string, Loaded>>({})
  const box = useRef<HTMLDivElement>(null)

  const seconds = at[moment] ?? 0
  const frames = copies.map(({ label, video }) => {
    const url = frameUrl(video, seconds)
    return { label, url, state: loaded[url] }
  })
  const current = frames[shown]
  const widest = Math.max(0, ...Object.values(loaded).filter((w) => w !== 'failed'))

  // Full size opens on the middle of the picture.
  useLayoutEffect(() => {
    const el = box.current
    if (full && el) el.scrollTo?.((el.scrollWidth - el.clientWidth) / 2, (el.scrollHeight - el.clientHeight) / 2)
  }, [full])

  const note = (url: string, state: Loaded) => setLoaded((now) => ({ ...now, [url]: state }))

  return (
    <ResponsiveDialog onOpenChange={(open) => !open && onClose()}>
      <ResponsiveDialogContent className="sm:max-w-[min(94vw,100rem)]">
        <ResponsiveDialogHeader>
          <ResponsiveDialogTitle>Compare frames</ResponsiveDialogTitle>
          <ResponsiveDialogDescription>
            The same second of each copy. Press the picture to flip to the next one.
            {mayNotLineUp(copies.map((c) => c.video)) &&
              " Their lengths differ or aren't known, so the pictures may not line up."}
          </ResponsiveDialogDescription>
        </ResponsiveDialogHeader>
        <ResponsiveDialogBody className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <ToggleGroup
              variant="outline"
              value={[String(shown)]}
              onValueChange={(next) => next[0] && setShown(Number(next[0]))}
              aria-label="Copy shown"
              className="flex-wrap"
            >
              {copies.map(({ label, video }, i) => (
                <ToggleGroupItem key={label} value={String(i)}>
                  {label}
                  <span className="text-muted-foreground">{video.resolution}</span>
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            <ToggleGroup
              variant="outline"
              value={[full ? 'full' : 'fit']}
              onValueChange={(next) => next[0] && setFull(next[0] === 'full')}
              aria-label="Size"
            >
              <ToggleGroupItem value="fit">Fit</ToggleGroupItem>
              <ToggleGroupItem value="full">Full size</ToggleGroupItem>
            </ToggleGroup>
          </div>
          <div className="relative">
            <div
              ref={box}
              className={cn(
                'bg-muted aspect-video max-h-[62dvh] w-full rounded-md',
                full ? 'overflow-auto' : 'overflow-hidden',
              )}
            >
              <button
                type="button"
                aria-label="Show the next copy"
                onClick={() => setShown((shown + 1) % copies.length)}
                className="grid min-h-full min-w-full cursor-pointer"
                style={full && widest > 0 ? { width: widest } : { width: '100%', height: '100%' }}
              >
                {frames.map(({ label, url, state }, i) => (
                  <img
                    key={url}
                    src={url}
                    alt={`${label} at ${humanDuration(seconds)}`}
                    draggable={false}
                    onLoad={(event) => note(url, event.currentTarget.naturalWidth)}
                    onError={() => note(url, 'failed')}
                    className={cn(
                      'col-start-1 row-start-1 min-h-0 w-full',
                      full ? 'h-auto self-center' : 'h-full object-contain',
                      (i !== shown || typeof state !== 'number') && 'invisible',
                    )}
                  />
                ))}
              </button>
            </div>
            {typeof current?.state !== 'number' && (
              <div className="text-muted-foreground pointer-events-none absolute inset-0 grid place-items-center text-sm">
                {current?.state === 'failed' ? <p>This copy has no frame to read here.</p> : <Spinner />}
              </div>
            )}
          </div>
        </ResponsiveDialogBody>
        <ResponsiveDialogFooter>
          <div className="flex items-center justify-center gap-2 sm:mr-auto">
            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label="Earlier moment"
              disabled={moment === 0}
              onClick={() => setMoment(moment - 1)}
            >
              <ChevronLeft aria-hidden />
            </Button>
            <span className="text-muted-foreground min-w-24 text-center text-sm tabular-nums" aria-live="polite">
              {humanDuration(seconds)} · {moment + 1} of {at.length}
            </span>
            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label="Later moment"
              disabled={moment >= at.length - 1}
              onClick={() => setMoment(moment + 1)}
            >
              <ChevronRight aria-hidden />
            </Button>
          </div>
          <Button type="button" onClick={onClose}>
            Done
          </Button>
        </ResponsiveDialogFooter>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  )
}
