import { ImageOff } from 'lucide-react'
import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { stripUrl, thumbUrl, type VideoRef } from '@/api/client'
import { cn } from '@/lib/utils'
import { STRIP_FRAMES, frameAt } from './filmstrip'

interface ThumbnailProps {
  video: VideoRef
  className?: string
  /** No filmstrip: a still only. */
  still?: boolean
}

// Hovering waits this long before loading the filmstrip, so sweeping across a grid doesn't
// ask for every strip.
const HOVER_DELAY = 350
const STEP = 400

/**
 * A video's thumbnail, with its filmstrip (`/api/strip`: STRIP_FRAMES frames side by side in
 * one JPEG, no video streamed) as a preview. With a mouse: hover plays it, moving across scrubs.
 * On touch: press and drag sideways to scrub, release to go back to the still; vertical
 * drags still scroll the page (`touch-action: pan-y`).
 */
export function Thumbnail({ video, className, still = false }: ThumbnailProps) {
  const [broken, setBroken] = useState(false)
  const [strip, setStrip] = useState<{ url: string; ratio: number } | null>(null)
  const [frame, setFrame] = useState<number | null>(null)
  const wrap = useRef<HTMLSpanElement>(null)
  // A touch that scrubbed the strip must not also count as a tap on whatever holds the thumbnail.
  const touch = useRef<{ x: number; moved: boolean } | null>(null)
  const timers = useRef<{ delay?: ReturnType<typeof setTimeout>; play?: ReturnType<typeof setInterval> }>({})

  useEffect(() => {
    const t = timers.current
    return () => {
      clearTimeout(t.delay)
      clearInterval(t.play)
    }
  }, [])

  const stop = () => {
    clearTimeout(timers.current.delay)
    clearInterval(timers.current.play)
    setFrame(null)
  }

  /** Load the strip once; `then` runs when it's ready. */
  const withStrip = (then: () => void) => {
    if (strip) return then()
    const url = stripUrl(video)
    const probe = new Image()
    probe.onload = () => {
      const ratio = probe.naturalHeight ? probe.naturalWidth / STRIP_FRAMES / probe.naturalHeight : 16 / 9
      setStrip({ url, ratio })
      then()
    }
    probe.src = url
  }

  const scrub = (event: PointerEvent) => {
    const box = wrap.current?.getBoundingClientRect()
    if (box) setFrame(frameAt(event.clientX - box.left, box.width))
  }

  const onPointerEnter = (event: PointerEvent) => {
    if (still || broken || event.pointerType !== 'mouse') return
    timers.current.delay = setTimeout(
      () =>
        withStrip(() => {
          setFrame(0)
          if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
            timers.current.play = setInterval(() => setFrame((f) => (f === null ? null : (f + 1) % STRIP_FRAMES)), STEP)
          }
        }),
      HOVER_DELAY,
    )
  }
  const onPointerMove = (event: PointerEvent) => {
    if (touch.current && Math.abs(event.clientX - touch.current.x) > 8) touch.current.moved = true
    if (frame === null) return
    clearInterval(timers.current.play)
    scrub(event)
  }
  const onPointerDown = (event: PointerEvent) => {
    if (event.pointerType === 'mouse') return
    touch.current = { x: event.clientX, moved: false }
    if (still || broken) return
    withStrip(() => scrub(event))
  }

  return (
    <span
      ref={wrap}
      className={cn(
        'bg-muted relative block aspect-video shrink-0 touch-pan-y overflow-hidden rounded-md select-none [container-type:size]',
        className,
      )}
      onPointerEnter={onPointerEnter}
      onPointerLeave={stop}
      onPointerMove={onPointerMove}
      onPointerDown={onPointerDown}
      onPointerUp={(e) => e.pointerType !== 'mouse' && stop()}
      onClickCapture={(event) => {
        if (touch.current?.moved) event.stopPropagation()
        touch.current = null
      }}
      onPointerCancel={stop}
    >
      {broken ? (
        <span className="text-muted-foreground absolute inset-0 grid place-items-center">
          <ImageOff className="size-5" aria-hidden />
        </span>
      ) : (
        <img
          src={thumbUrl(video)}
          alt=""
          loading="lazy"
          draggable={false}
          onError={() => setBroken(true)}
          className="absolute inset-0 size-full object-contain"
        />
      )}
      {strip && frame !== null && (
        <>
          <span
            aria-hidden
            className="absolute top-1/2 left-1/2 -translate-1/2 bg-no-repeat"
            style={{
              width: `min(100cqw, calc(100cqh * ${strip.ratio}))`,
              aspectRatio: strip.ratio,
              backgroundImage: `url("${strip.url}")`,
              backgroundSize: `${STRIP_FRAMES * 100}% 100%`,
              backgroundPosition: `${(frame / (STRIP_FRAMES - 1)) * 100}% 0`,
            }}
          />
          <span aria-hidden className="absolute inset-x-2 bottom-1.5 flex gap-0.5">
            {Array.from({ length: STRIP_FRAMES }, (_, i) => (
              <i key={i} className={cn('h-0.5 flex-1 rounded-full', i === frame ? 'bg-primary' : 'bg-background/60')} />
            ))}
          </span>
        </>
      )}
    </span>
  )
}
