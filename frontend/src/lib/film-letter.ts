// The logo's letters: each a strip of film folded into the letter, on a 32-unit grid, with
// sprocket holes along its middle. V is clipvault's own mark, drawn by hand (public/favicon.svg);
// the rest are strokes a strip's width wide. Digits too, for a library named "2024".

type Point = readonly [x: number, y: number]

const WIDTH = 5.4
const HOLE = 1.6
const HOLE_EVERY = 4
const HOLE_APART = 2.9

const V_PATH = 'M6 7h6.4L16 19.5 19.6 7H26l-7 18.5h-6z'
const V_HOLES: Point[] = [
  [8.8, 9.8],
  [23.2, 9.8],
  [10.2, 13.8],
  [21.8, 13.8],
  [11.6, 17.8],
  [20.4, 17.8],
  [13.2, 21.8],
  [18.8, 21.8],
]

// The middle line of each strip: "x,y x,y …", one string per strip.
const STROKES: Record<string, string[]> = {
  A: ['8.7,25.5 8.7,13 12.3,9.7 19.7,9.7 23.3,13 23.3,25.5', '10.9,18.3 21.1,18.3'],
  B: [
    '9.2,16.2 9.2,9.7 19,9.7 22,12 22,14 19.6,16.2 22.8,18.6 22.8,20.4 19.8,22.8 9.2,22.8 9.2,16.2',
    '11.4,16.2 20,16.2',
  ],
  C: ['25,9.7 12.6,9.7 9.2,13 9.2,19.5 12.6,22.8 25,22.8'],
  D: ['9.2,16.2 9.2,9.7 18.6,9.7 22.8,13.6 22.8,18.9 18.6,22.8 9.2,22.8 9.2,16.2'],
  E: ['24.5,9.7 9.7,9.7 9.7,22.8 24.5,22.8', '11.9,16.2 22,16.2'],
  F: ['24.5,9.7 9.7,9.7 9.7,25.5', '11.9,17 22,17'],
  G: ['24.5,9.7 12.6,9.7 9.2,13 9.2,19.5 12.6,22.8 22.8,22.8 22.8,16.2 16.5,16.2'],
  H: ['9.2,7 9.2,25.5', '22.8,7 22.8,25.5', '11.4,16.2 20.6,16.2'],
  I: ['16,7 16,25.5'],
  J: ['21.5,7 21.5,19.5 18.2,22.8 9,22.8'],
  K: ['9.7,7 9.7,25.5', '23.8,7.6 14,16.2 23.8,24.9'],
  L: ['10.2,7 10.2,22.8 24.5,22.8'],
  M: ['7.7,25.5 7.7,9.7 24.3,9.7 24.3,25.5', '16,11.5 16,21.5'],
  N: ['9.2,25.5 9.2,9.7 19.4,9.7 22.8,13 22.8,25.5'],
  O: ['16,9.7 19.4,9.7 22.8,13 22.8,19.5 19.4,22.8 12.6,22.8 9.2,19.5 9.2,13 12.6,9.7 16,9.7'],
  P: ['9.2,25.5 9.2,9.7 19.4,9.7 22.8,12.4 22.8,15.6 19.4,18.3 11.9,18.3'],
  Q: ['16,9.7 19.4,9.7 22.8,13 22.8,19.5 19.4,22.8 12.6,22.8 9.2,19.5 9.2,13 12.6,9.7 16,9.7', '17,17 24.4,24.4'],
  R: ['9.2,25.5 9.2,9.7 19.4,9.7 22.8,12 22.8,14.6 19.4,17 11.9,17', '15.5,17.2 22.4,25.2'],
  S: ['24,9.7 12,9.7 9.2,12 9.2,14 12,16.2 20,16.2 22.8,18.6 22.8,20.5 20,22.8 8,22.8'],
  T: ['6.5,9.7 25.5,9.7', '16,11.5 16,25.5'],
  U: ['9.2,7 9.2,19.5 12.6,22.8 19.4,22.8 22.8,19.5 22.8,7'],
  W: ['7.7,7 7.7,22.8 24.3,22.8 24.3,7', '16,11 16,21'],
  X: ['8.8,7.4 23.2,25.1', '23.2,7.4 8.8,25.1'],
  Y: ['8.4,7.4 16,16.6 23.6,7.4', '16,16.6 16,25.5'],
  Z: ['7.5,9.7 22,9.7 10,22.8 24.5,22.8'],
  0: ['16,9.7 19.4,9.7 22.8,13 22.8,19.5 19.4,22.8 12.6,22.8 9.2,19.5 9.2,13 12.6,9.7 16,9.7'],
  1: ['10.5,9.7 17,9.7 17,25.5'],
  2: ['8,9.7 20,9.7 22.8,12 22.8,14 20,16.2 12,16.2 9.2,18.6 9.2,22.8 24.5,22.8'],
  3: ['8,9.7 20,9.7 22.8,12 22.8,20.5 20,22.8 8,22.8', '11.5,16.2 20.1,16.2'],
  4: ['9.2,7 9.2,17.5 25.5,17.5', '20.5,9.5 20.5,25.5'],
  5: ['24,9.7 9.2,9.7 9.2,16.2 20,16.2 22.8,18.6 22.8,20.5 20,22.8 8,22.8'],
  6: ['23,9.7 12.6,9.7 9.2,13 9.2,22.8 20,22.8 22.8,20.5 22.8,18.6 20,16.2 11.9,16.2'],
  7: ['7.5,9.7 23,9.7 14.5,25.3'],
  8: [
    '16,9.7 20,9.7 22.4,12 22.4,13.8 20,16.2 22.8,18.6 22.8,20.4 20,22.8 12,22.8 9.2,20.4 9.2,18.6 12,16.2 9.6,13.8 9.6,12 12,9.7 16,9.7',
    '13,16.2 19,16.2',
  ],
  9: ['9,22.8 19.4,22.8 22.8,19.5 22.8,9.7 12,9.7 9.2,12 9.2,14 12,16.2 20.1,16.2'],
}

export interface FilmLetter {
  /** The strip, filled. */
  fill?: string
  /** The strips' middle lines, stroked `width` wide. */
  strokes: string[]
  width: number
  /** The holes' top left corners, `hole` wide. */
  holes: Point[]
  hole: number
}

const round = (n: number) => Math.round(n * 100) / 100

/** Holes evenly along a line, the same distance from both ends. */
function holesAlong(points: Point[]): Point[] {
  const lengths = points.slice(1).map(([x, y], i) => Math.hypot(x - points[i]![0], y - points[i]![1]))
  const total = lengths.reduce((sum, l) => sum + l, 0)
  const count = Math.max(1, Math.floor((total - HOLE) / HOLE_EVERY) + 1)
  const holes: Point[] = []
  for (let n = 0; n < count; n++) {
    let at = (total - (count - 1) * HOLE_EVERY) / 2 + n * HOLE_EVERY
    let i = 0
    while (i < lengths.length - 1 && at > lengths[i]!) at -= lengths[i++]!
    const [[x1, y1], [x2, y2]] = [points[i]!, points[i + 1]!]
    const t = at / lengths[i]!
    holes.push([round(x1 + (x2 - x1) * t), round(y1 + (y2 - y1) * t)])
  }
  return holes
}

/** The letter a library's logo shows: the first letter or digit of its name that can be drawn,
 * without its accent; V, for clipvault, when there's none. */
export function logoLetter(name: string | undefined): string {
  const plain = (name ?? '').normalize('NFKD').toUpperCase()
  return [...plain].find((c) => c === 'V' || c in STROKES) ?? 'V'
}

export function filmLetter(letter: string): FilmLetter {
  const corner = ([x, y]: Point): Point => [round(x - HOLE / 2), round(y - HOLE / 2)]
  const lines = STROKES[letter]
  if (!lines) return { fill: V_PATH, strokes: [], width: WIDTH, holes: V_HOLES.map(corner), hole: HOLE }
  // Where strips cross, one hole does for both.
  const holes: Point[] = []
  const points = lines.map((line) => line.split(' ').map((p) => p.split(',').map(Number) as unknown as Point))
  for (const [x, y] of points.flatMap(holesAlong))
    if (holes.every(([a, b]) => Math.hypot(a - x, b - y) >= HOLE_APART)) holes.push([x, y])
  return {
    strokes: points.map((line) => `M${line.map(([x, y]) => `${x} ${y}`).join('L')}`),
    width: WIDTH,
    holes: holes.map(corner),
    hole: HOLE,
  }
}

/** The whole logo as an SVG file: the letter on a rounded tile, as the browser tab shows it. */
export function logoSvg(letter: string, tile: string, ink: string): string {
  const { fill, strokes, width, holes, hole } = filmLetter(letter)
  const strip = fill ? `<path d="${fill}" fill="${ink}"/>` : ''
  const lines = strokes.map((d) => `<path d="${d}"/>`).join('')
  const cut = holes.map(([x, y]) => `<rect x="${x}" y="${y}" width="${hole}" height="${hole}" rx=".3"/>`).join('')
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">` +
    `<rect width="32" height="32" rx="8" fill="${tile}"/>${strip}` +
    `<g fill="none" stroke="${ink}" stroke-width="${width}">${lines}</g><g fill="${tile}">${cut}</g></svg>`
  )
}
