/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ACCENTS, type Accent } from './lib/accent'

type Colour = [number, number, number]
const accents = readFileSync('src/accents.css', 'utf8')
const base = readFileSync('src/index.css', 'utf8')

const colour = (text: string): Colour => {
  const m = /oklch\(([\d.]+) ([\d.]+) ([\d.]+)\)/.exec(text)
  if (!m) throw new Error(`no colour in ${text}`)
  return [Number(m[1]), Number(m[2]), Number(m[3])]
}
/** A variable's colour in the first rule of `css` whose selector starts with `selector`. */
const variable = (css: string, selector: string, name: string): Colour => {
  const rule = css.slice(css.indexOf(`\n${selector}`))
  return colour(rule.slice(rule.indexOf(`${name}:`), rule.indexOf('}')))
}

/** WCAG relative luminance of an OKLCH colour, clipped to sRGB as a browser shows it. */
function luminance([l, c, h]: Colour): number {
  const a = c * Math.cos((h * Math.PI) / 180)
  const b = c * Math.sin((h * Math.PI) / 180)
  const L = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const M = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const S = (l - 0.0894841775 * a - 1.291485548 * b) ** 3
  const clip = (x: number) => Math.min(1, Math.max(0, x))
  return (
    0.2126 * clip(4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S) +
    0.7152 * clip(-1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S) +
    0.0722 * clip(-0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S)
  )
}
function contrast(one: Colour, two: Colour): number {
  const [a, b] = [luminance(one), luminance(two)]
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

const SURFACES = ['--background', '--card', '--sidebar', '--muted']
const MODES = [
  { mode: 'light', page: ':root {', root: ':root' },
  { mode: 'dark', page: '.dark {', root: '.dark' },
] as const

describe('the accent colours', () => {
  const picked = ACCENTS.filter((a) => a !== 'indigo')
  it.each(MODES.flatMap((m) => picked.map((accent) => ({ ...m, accent }))))(
    '$accent reads at 4.5:1 in $mode mode',
    ({ page, root, accent }) => {
      const primary = variable(accents, `${root}[data-accent='${accent}']`, '--primary')
      const text = variable(accents, `${root}[data-accent]:not(`, '--primary-foreground')
      expect(contrast(primary, text)).toBeGreaterThanOrEqual(4.5)
      for (const surface of SURFACES)
        expect(contrast(primary, variable(base, page, surface)), surface).toBeGreaterThanOrEqual(4.5)
    },
  )

  it.each(MODES)("indigo is the theme's own in $mode mode", ({ page, root }) => {
    const indigo: Accent = 'indigo'
    for (const name of ['--primary', '--primary-foreground', '--sidebar-primary', '--sidebar-primary-foreground'])
      expect(variable(accents, `${root}[data-accent='${indigo}']`, name), name).toEqual(variable(base, page, name))
  })
})
