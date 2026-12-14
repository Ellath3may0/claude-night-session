/**
 * The handle on the billboard (and the banner's prompt line), set by the person through
 * the mod's `handle` option (plugin.json `userConfig`): at install, or later in the
 * config menu, which reloads the mod with the new value.
 *
 * The block letters are a 3x4 pixel font (5x4 for m and w) folded into two rows of
 * half-block characters, the same way the city is drawn: each cell shows an upper and a
 * lower pixel. Glyphs are written as pixels ('#' on, '.' off) so they are easy to read
 * and to add to; `glyph()` folds them.
 */

/** Shown when the option is missing or holds nothing the font can draw. */
export const FALLBACK_HANDLE = 'your-handle'
/** Longest handle drawn; the billboard has to fit a narrow terminal. */
export const MAX_HANDLE_LENGTH = 16
/**
 * Narrowest the block letters are padded to, so the billboard frame still holds its
 * REC and channel labels on top and the season tag below.
 */
const MIN_BANNER_COLUMNS = 28

type Pixels = readonly [string, string, string, string]

const PIXELS: Record<string, Pixels> = {
  a: ['.##', '#.#', '###', '#.#'],
  b: ['#..', '###', '#.#', '###'],
  c: ['###', '#..', '#..', '###'],
  d: ['..#', '###', '#.#', '###'],
  e: ['###', '#..', '##.', '###'],
  f: ['###', '#..', '##.', '#..'],
  g: ['###', '#..', '#.#', '###'],
  h: ['#.#', '#.#', '###', '#.#'],
  i: ['###', '.#.', '.#.', '###'],
  j: ['..#', '..#', '#.#', '###'],
  k: ['#.#', '##.', '#.#', '#.#'],
  l: ['#..', '#..', '#..', '###'],
  m: ['##.##', '#.#.#', '#.#.#', '#...#'],
  n: ['##.', '#.#', '#.#', '#.#'],
  o: ['###', '#.#', '#.#', '###'],
  p: ['###', '#.#', '###', '#..'],
  q: ['##.', '#.#', '.##', '..#'],
  r: ['###', '#.#', '##.', '#.#'],
  s: ['###', '#..', '..#', '###'],
  t: ['###', '.#.', '.#.', '.#.'],
  u: ['#.#', '#.#', '#.#', '###'],
  v: ['#.#', '#.#', '#.#', '.#.'],
  w: ['#...#', '#...#', '#.#.#', '.#.#.'],
  x: ['#.#', '.#.', '.#.', '#.#'],
  y: ['#.#', '###', '.#.', '.#.'],
  z: ['###', '..#', '#..', '###'],
  '0': ['###', '#.#', '#.#', '###'],
  '1': ['.#.', '##.', '.#.', '###'],
  '2': ['##.', '..#', '.#.', '###'],
  '3': ['###', '..#', '.##', '###'],
  '4': ['#.#', '#.#', '###', '..#'],
  '5': ['###', '##.', '..#', '##.'],
  '6': ['#..', '###', '#.#', '###'],
  '7': ['###', '..#', '.#.', '.#.'],
  '8': ['###', '###', '#.#', '###'],
  '9': ['###', '#.#', '###', '..#'],
  '-': ['...', '###', '...', '...'],
  _: ['...', '...', '...', '###'],
  '.': ['...', '...', '...', '.#.'],
  ' ': ['...', '...', '...', '...'],
}

/** The characters the font draws. */
export const HANDLE_CHARACTERS = Object.keys(PIXELS).join('')

/** One cell from its upper and lower pixel. */
const HALF: Record<string, string> = { '..': ' ', '#.': '▀', '.#': '▄', '##': '█' }

/** Folds a glyph's four pixel rows into two rows of half-block characters. */
export const glyph = (pixels: Pixels): [string, string] => {
  const fold = (upper: string, lower: string) => [...upper].map((p, i) => HALF[p + lower[i]]!).join('')
  return [fold(pixels[0], pixels[1]), fold(pixels[2], pixels[3])]
}

/**
 * The handle as the person typed it, cleaned to what the font can draw: lowercased,
 * other characters dropped, trimmed and capped at MAX_HANDLE_LENGTH.
 */
export const normalizeHandle = (raw: unknown): string => {
  const text = typeof raw === 'string' ? raw.toLowerCase() : ''
  const kept = [...text].filter(c => c in PIXELS).join('').trim().slice(0, MAX_HANDLE_LENGTH).trim()
  return kept === '' ? FALLBACK_HANDLE : kept
}

/** The handle ready to draw: its text and its two rows of block letters. */
export type Handle = {
  readonly text: string
  /** Two rows of equal length, centered in at least MIN_BANNER_COLUMNS. */
  readonly rows: readonly [string, string]
  readonly columns: number
}

export const makeHandle = (raw: unknown): Handle => {
  const text = normalizeHandle(raw)
  const letters = [...text].map(c => glyph(PIXELS[c]!))
  const row = (i: 0 | 1) => letters.map(l => l[i]).join(' ')
  const width = Math.max(MIN_BANNER_COLUMNS, row(0).length)
  const pad = (line: string) => {
    const left = Math.floor((width - line.length) / 2)
    return ' '.repeat(left) + line + ' '.repeat(width - line.length - left)
  }
  return { text, rows: [pad(row(0)), pad(row(1))], columns: width }
}
