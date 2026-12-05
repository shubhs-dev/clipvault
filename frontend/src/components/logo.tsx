import type { SVGProps } from 'react'

/** The clipvault mark: a film strip folded into a V, sprocket holes cut out. Draws in `currentColor`
 * on a 32-unit grid, so it fills a square the same way public/favicon.svg does. */
export function Logo(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" fill="currentColor" {...props}>
      <path
        fillRule="evenodd"
        d="M6 7h6.4L16 19.5 19.6 7H26l-7 18.5h-6zM8 9h1.6v1.6h-1.6zM22.4 9h1.6v1.6h-1.6zM9.4 13h1.6v1.6h-1.6zM21.0 13h1.6v1.6h-1.6zM10.8 17h1.6v1.6h-1.6zM19.6 17h1.6v1.6h-1.6zM12.4 21h1.6v1.6h-1.6zM18.0 21h1.6v1.6h-1.6z"
      />
    </svg>
  )
}
