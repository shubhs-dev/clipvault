import { useId, type SVGProps } from 'react'
import { filmLetter } from '@/lib/film-letter'

/** The mark: a film strip folded into the library's letter, sprocket holes cut out. Draws in
 * `currentColor` on a 32-unit grid, so it fills a square the same way the favicon does. */
export function Logo({ letter, ...props }: SVGProps<SVGSVGElement> & { letter: string }) {
  const { fill, strokes, width, holes, hole } = filmLetter(letter)
  const cut = useId()
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" {...props}>
      <mask id={cut}>
        <rect width="32" height="32" fill="white" />
        {holes.map(([x, y]) => (
          <rect key={`${x} ${y}`} x={x} y={y} width={hole} height={hole} rx=".3" fill="black" />
        ))}
      </mask>
      <g mask={`url(#${cut})`} fill="none" stroke="currentColor" strokeWidth={width}>
        {fill && <path d={fill} fill="currentColor" stroke="none" />}
        {strokes.map((d) => (
          <path key={d} d={d} />
        ))}
      </g>
    </svg>
  )
}
