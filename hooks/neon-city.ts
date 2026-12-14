/**
 * Night Session header art: a rain-soaked neon megacity at night with the person's
 * handle on a glitching holographic billboard hung across the skyline.
 *
 * Rendering: the backdrop is painted into a pixel buffer twice as tall as the scene's
 * rows and folded into half-block cells (U+2580 "▀": foreground = upper pixel,
 * background = lower pixel). Text (neon signs, the billboard) is a glyph overlay
 * that replaces the half-block in its cell, keeping the backdrop as its background
 * unless it brings its own.
 *
 * Layers, back to front:
 *   1. Smoggy sky with a magenta haze low down.
 *   2. Skyline (architecture.ts): five depth layers of varied buildings, from hazy
 *      megastructures to street-level shopfronts, plus a blinking roof beacon.
 *   4. Wet street with neon reflections.
 *   5. Air traffic: a vehicle crossing now and then, tail light blinking. Searchlights,
 *      a blimp and distant cars (ambient.ts) are painted between the depth layers.
 *   6. Weather for the moment (weather.ts, environment.ts): live rain, snow, cloud,
 *      fog or storms, the sun or the moon, stars, and the season's petals, leaves,
 *      fireworks and fireflies. The sky is relit for dawn, day, dusk or night (sky.ts).
 *   7. Overlay: vertical neon signs in halfwidth katakana, and the billboard.
 *
 * The skyline and signs are seeded, so the city is the same every session; weather,
 * flicker and glitches are live. Colors and the billboard tag come from the look's
 * palette.
 */

/**
 * Terminal rows the scene takes: as many as the band has room for, between these.
 * Pixel height is twice the rows; the skyline, billboard, traffic and weather all
 * scale with it.
 */
export const CITY_MIN_ROWS = 10
export const CITY_MAX_ROWS = 40
/** Narrowest city worth drawing (the billboard plus some skyline), and the widest: the band's own cap, so it spans the terminal. */
export const CITY_MIN_COLUMNS = 56
export const CITY_MAX_COLUMNS = 512

import { Ambience } from './ambient'
import { buildSkyline, type SkylineLayer } from './architecture'
import { weatherKey, type Look } from './environment'
import type { Canvas, Palette, Weather } from './seasons'
import { lookPalette } from './sky'
import { createWeather } from './weather'

const UPPER_HALF = 0x2580
const SPACE = 0x20
const DEFAULT_COLOR = 0x01000000
const DEBRIS = [0x2591, 0x2592, 0x2593]

/** Fixed colors: towers, traffic, hologram backing. Seasonal ones live in seasons.ts. */
const C = {
  beacon: 0xff003c,
  car: 0x3a4560,
  headlight: 0xfff6c0,
  yellow: 0xfcee0a,
  cyan: 0x00f0ff,
  magenta: 0xff2a6d,
  red: 0xff003c,
  violet: 0xd95be6,
  holoBg: 0x12031a,
  signBg: 0x0a0410,
  strut: 0x1a1f2e,
} as const

/** Vertical sign texts, all width-1: halfwidth katakana and ASCII. */
const SIGNS = ['ﾈｵﾝ', 'ﾎﾃﾙ', 'BAR', 'ｻｹ', '24H', 'ﾈｯﾄ'] as const

/** Index of the near layer in buildSkyline's list. */
const NEAR_LAYER = 3
/** The haze and far layers: searchlights go after the haze, the blimp after the far towers. */
const HAZE_LAYER = 0
const FAR_LAYER = 1

type Glyph = { ch: number; fg: number; bg?: number }
type Sign = { x: number; row: number; text: string; color: number; darkUntil: number }
type Vehicle = { x: number; y: number; dir: 1 | -1 }

/** Linear blend of two 0xRRGGBB colors, t in 0..1. */
const mix = (a: number, b: number, t: number): number => {
  const k = Math.max(0, Math.min(1, t))
  const ch = (shift: number) => Math.round(((a >> shift) & 0xff) * (1 - k) + ((b >> shift) & 0xff) * k)
  return (ch(16) << 16) | (ch(8) << 8) | ch(0)
}

/** Small seeded PRNG (mulberry32) so the skyline is the same every session. */
const seeded = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

const toBase64 = (words: Uint32Array): string => {
  const bytes = new Uint8Array(words.buffer)
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}

/** The holographic billboard: the handle in block letters inside a neon frame. */
class Billboard {
  readonly width: number
  readonly x: number
  /** Cell rows: top border, two letter rows, bottom border. */
  readonly rows = 4

  /** @param top the cell row the billboard's top border sits on */
  constructor(
    readonly sceneColumns: number,
    private readonly logo: readonly string[],
    /** Swapped by NeonCity.setLook as the light changes. */
    public palette: Palette,
    readonly top: number,
  ) {
    this.width = logo[0]!.length + 4
    this.x = Math.floor((sceneColumns - this.width) / 2)
  }

  /** Columns the billboard's struts come down at, relative to the scene. */
  get struts(): [number, number] {
    return [this.x + 3, this.x + this.width - 4]
  }

  draw(put: (x: number, row: number, g: Glyph) => void, f: number): void {
    const right = this.x + this.width - 1
    const bottom = this.top + this.rows - 1
    // A glitch lasts 3 frames out of every 50; a hologram dropout is a single frame.
    const isGlitching = f > 0 && f % 50 < 3
    const isDropout = Math.random() < 0.015
    const dim = (color: number) => (isDropout ? mix(color, C.holoBg, 0.6) : color)
    const frameColor = dim(isGlitching ? C.red : this.palette.frame)

    // Frame, with a blinking REC tag on top and the theme's tag below.
    for (let x = this.x; x <= right; x++) {
      const isCorner = x === this.x || x === right
      put(x, this.top, { ch: isCorner ? (x === this.x ? 0x250f : 0x2513) : 0x2501, fg: frameColor, bg: C.holoBg })
      put(x, bottom, { ch: isCorner ? (x === this.x ? 0x2517 : 0x251b) : 0x2501, fg: frameColor, bg: C.holoBg })
    }
    this.label(put, this.x + 2, this.top, ' REC ', f % 16 < 10 ? dim(C.red) : frameColor)
    this.label(put, right - 11, this.top, ' ﾎﾛ-AD/01 ', dim(C.cyan))
    const tag = ` ${this.palette.tag} `
    this.label(put, right - tag.length - 1, bottom, tag, dim(C.violet))
    for (let row = this.top + 1; row < bottom; row++) {
      put(this.x, row, { ch: 0x2503, fg: frameColor, bg: C.holoBg })
      put(right, row, { ch: 0x2503, fg: frameColor, bg: C.holoBg })
      for (let x = this.x + 1; x < right; x++) put(x, row, { ch: SPACE, fg: DEFAULT_COLOR, bg: C.holoBg })
    }

    // The handle: a wash between the season's two logo colors, with a bright sweep.
    const tornRow = isGlitching ? (f / 50) % 2 | 0 : -1
    const tear = isGlitching ? (f % 2 === 0 ? 2 : -2) : 0
    const sweep = (f * 0.9) % (this.width + 20) - 10
    for (let y = 0; y < 2; y++) {
      const line = this.logo[y]!
      for (let i = 0; i < line.length; i++) {
        const ch = line.charCodeAt(i)
        if (ch === SPACE) continue
        const isTorn = y === tornRow
        const base = mix(this.palette.logo[0], this.palette.logo[1], i / line.length)
        const lit = mix(base, 0xffffff, Math.max(0, 1 - Math.abs(i - sweep) / 4) * 0.7)
        const x = this.x + 2 + i + (isTorn ? tear : 0)
        if (x > this.x && x < right) put(x, this.top + 1 + y, { ch, fg: dim(isTorn ? C.yellow : lit), bg: C.holoBg })
      }
    }
    if (isGlitching) {
      for (let k = 0; k < 6; k++) {
        const x = this.x + 1 + Math.floor(Math.random() * (this.width - 2))
        const ch = DEBRIS[Math.floor(Math.random() * DEBRIS.length)]!
        put(x, this.top + 1 + (k % 2), { ch, fg: k % 2 ? C.cyan : C.red, bg: C.holoBg })
      }
    }
  }

  private label(put: (x: number, row: number, g: Glyph) => void, x: number, row: number, text: string, fg: number) {
    for (let i = 0; i < text.length; i++) put(x + i, row, { ch: text.charCodeAt(i), fg, bg: C.holoBg })
  }
}

export class NeonCity implements Canvas {
  /** Pixel buffer height: two pixels per terminal row; the last two are street. */
  readonly height: number
  readonly street: number
  private readonly pixels: Uint32Array
  private readonly overlay: Array<Glyph | undefined>
  /** Back to front; index NEAR_LAYER carries the neon signs. */
  private readonly layers: SkylineLayer[]
  private readonly ambience: Ambience
  private readonly signs: Sign[] = []
  private readonly billboard: Billboard
  private palette: Palette
  private readonly weather: Weather
  /** Rebuild the scene when this differs from weatherKey(look); recolor it otherwise. */
  readonly key: string
  private vehicle: Vehicle | undefined
  private frameCount = 0

  /**
   * @param columns the scene's width in cells
   * @param logo the handle's two rows of block letters, shown on the billboard
   * @param look the moment to draw: season, time of day, weather (environment.ts)
   * @param rows the scene's height in cells, CITY_MIN_ROWS..CITY_MAX_ROWS
   */
  constructor(
    readonly columns: number,
    logo: readonly string[],
    look: Look,
    readonly rows: number = CITY_MAX_ROWS,
  ) {
    this.height = rows * 2
    this.street = this.height - 2
    this.pixels = new Uint32Array(columns * this.height)
    this.overlay = new Array(columns * rows)
    this.key = weatherKey(look)
    this.palette = lookPalette(look)
    this.weather = createWeather(look, columns, this.height)
    // The billboard hangs about a seventh of the way down, so taller cities show sky above it.
    this.billboard = new Billboard(columns, logo, this.palette, Math.max(1, Math.round(rows * 0.14)))
    const rand = seeded(0x3f04)

    this.layers = buildSkyline(rand, columns, this.height, this.palette.haze)
    this.ambience = new Ambience(this.layers[FAR_LAYER]!.buildings, columns, this.height)

    // Neon signs hang on the near towers that stand clear of the billboard's sides;
    // a tall tower gets a second sign lower down, on its other edge.
    const billboardBottom = this.billboard.top + this.billboard.rows
    let s = 0
    for (const t of this.near) {
      if (t.width < 3) continue
      let row = Math.ceil(t.top / 2) + 1
      let isLeftEdge = !(t.width > 4 && rand() < 0.5)
      for (let n = 0; n < 2; n++) {
        const text = SIGNS[s % SIGNS.length]!
        const x = isLeftEdge ? t.x + 1 : t.x + t.width - 2
        const isUnderBillboard =
          x >= this.billboard.x - 1 && x <= this.billboard.x + this.billboard.width && row <= billboardBottom
        if (row + text.length > rows - 1 || x >= columns) break
        if (!isUnderBillboard) {
          this.signs.push({ x, row, text, color: this.palette.signs[s % this.palette.signs.length]!, darkUntil: 0 })
          s++
        }
        row += text.length + 2
        isLeftEdge = !isLeftEdge
        if (t.width <= 4) break
      }
    }
  }

  /**
   * Recolors the sky and street for a look with the same weatherKey (twilight moving
   * on); a look with a different key needs a new NeonCity.
   */
  setLook(look: Look): void {
    this.palette = lookPalette(look)
    this.billboard.palette = this.palette
  }

  /** Advances one frame and returns the encoded cells. */
  step(): string {
    this.frameCount++
    return this.encode()
  }

  /** Paints the current frame and folds it into Raster cells. */
  encode(): string {
    this.overlay.fill(undefined)
    this.paintSky()
    this.weather.paintBack?.(this, this.frameCount)
    this.layers.forEach((layer, i) => {
      layer.paint(this, this.frameCount, this.palette.roofCap)
      if (i === HAZE_LAYER) this.ambience.paintSearchlights(this, this.frameCount)
      if (i === FAR_LAYER) this.ambience.paintMidair(this, this.frameCount)
    })
    this.paintBeacon()
    this.paintStreet()
    this.paintStruts()
    this.paintTraffic()
    this.weather.paintFront?.(this, this.frameCount)
    this.placeSigns()
    this.billboard.draw((x, row, g) => this.put(x, row, g), this.frameCount)
    this.paintBillboardGlow()
    return this.fold()
  }

  /** The near layer's buildings: where signs hang and the beacon blinks. */
  private get near() {
    return this.layers[NEAR_LAYER]!.buildings
  }

  set(x: number, y: number, color: number): void {
    x = Math.round(x)
    if (x >= 0 && x < this.columns && y >= 0 && y < this.height) this.pixels[y * this.columns + x] = color
  }

  get(x: number, y: number): number {
    return this.pixels[y * this.columns + Math.max(0, Math.min(this.columns - 1, Math.round(x)))]!
  }

  private put(x: number, row: number, g: Glyph): void {
    if (x >= 0 && x < this.columns && row >= 0 && row < this.rows) this.overlay[row * this.columns + x] = g
  }

  private paintSky(): void {
    const { skyTop, skyLow, haze } = this.palette
    for (let y = 0; y < this.street; y++) {
      const t = y / (this.street - 1)
      const color = t < 0.6 ? mix(skyTop, skyLow, t / 0.6) : mix(skyLow, haze, (t - 0.6) / 0.4)
      for (let x = 0; x < this.columns; x++) this.set(x, y, color)
    }
  }

  private paintBeacon(): void {
    const tallest = this.near.reduce((a, b) => (b.top < a.top ? b : a), this.near[0]!)
    if (tallest && this.frameCount % 24 < 4) this.set(tallest.x + Math.floor(tallest.width / 2), Math.max(0, tallest.top - 1), C.beacon)
  }

  private paintStreet(): void {
    const street = this.palette.street
    for (let y = this.street; y < this.height; y++) {
      for (let x = 0; x < this.columns; x++) this.set(x, y, street[y - this.street]!)
    }
    // Neon pooled on the wet street under each lit sign, shimmering a little.
    for (const sign of this.signs) {
      if (this.frameCount < sign.darkUntil) continue
      for (let dx = -2; dx <= 2; dx++) {
        const ripple = 0.25 + 0.1 * Math.sin(this.frameCount * 0.3 + dx)
        const strength = ripple * (1 - Math.abs(dx) / 3)
        for (let y = this.street; y < this.height; y++) {
          this.set(sign.x + dx, y, mix(street[y - this.street]!, sign.color, strength * (y === this.street ? 1 : 0.6)))
        }
      }
    }
  }

  private paintStruts(): void {
    const bottomPx = (this.billboard.top + this.billboard.rows) * 2
    for (const x of this.billboard.struts) {
      for (let y = bottomPx; y < this.street; y++) this.set(x, y, C.strut)
    }
  }

  private paintTraffic(): void {
    const f = this.frameCount
    if (this.vehicle === undefined && f % 140 === 70) {
      const dir = (f / 140) % 2 < 1 ? 1 : -1
      // Three lanes: high above the city, and two low ones between the towers.
      const lanes = [1, Math.round(this.height * 0.6), Math.round(this.height * 0.7)]
      this.vehicle = { x: dir === 1 ? -3 : this.columns + 3, y: lanes[(f / 140) % 3 | 0]!, dir }
    }
    const v = this.vehicle
    if (!v) return
    v.x += 1.4 * v.dir
    if (v.x < -4 || v.x > this.columns + 4) {
      this.vehicle = undefined
      return
    }
    for (let k = 0; k < 3; k++) this.set(v.x - k * v.dir, v.y, C.car)
    this.set(v.x + v.dir, v.y, C.headlight)
    if (f % 6 < 3) this.set(v.x - 3 * v.dir, v.y, C.red)
  }

  /** Vertical neon signs, with a soft glow on the wall beside them and a rare flicker. */
  private placeSigns(): void {
    const f = this.frameCount
    for (const sign of this.signs) {
      if (f >= sign.darkUntil && Math.random() < 0.006) sign.darkUntil = f + 2 + Math.floor(Math.random() * 5)
      const isLit = f >= sign.darkUntil
      const fg = isLit ? sign.color : mix(sign.color, C.signBg, 0.75)
      for (let i = 0; i < sign.text.length; i++) {
        const row = sign.row + i
        if (isLit) {
          for (const dx of [-1, 1]) {
            for (const y of [row * 2, row * 2 + 1]) this.set(sign.x + dx, y, mix(this.get(sign.x + dx, y), sign.color, 0.3))
          }
        }
        this.put(sign.x, row, { ch: sign.text.charCodeAt(i), fg, bg: C.signBg })
      }
    }
  }

  /** A faint spill of the logo's second color above and below the hologram. */
  private paintBillboardGlow(): void {
    const b = this.billboard
    const above = b.top * 2 - 1
    const below = (b.top + b.rows) * 2
    for (let x = b.x; x < b.x + b.width; x++) {
      if (above >= 0) this.set(x, above, mix(this.get(x, above), this.palette.logo[1], 0.2))
      this.set(x, below, mix(this.get(x, below), this.palette.logo[1], 0.15))
    }
  }

  /** Pairs pixel rows into half-block cells, the overlay winning where it has a glyph. */
  private fold(): string {
    const words = new Uint32Array(this.columns * this.rows * 3)
    for (let row = 0; row < this.rows; row++) {
      for (let x = 0; x < this.columns; x++) {
        const cell = (row * this.columns + x) * 3
        const upper = this.pixels[row * 2 * this.columns + x]!
        const lower = this.pixels[(row * 2 + 1) * this.columns + x]!
        const glyph = this.overlay[row * this.columns + x]
        if (glyph) {
          words[cell] = glyph.ch
          words[cell + 1] = glyph.fg
          words[cell + 2] = glyph.bg ?? lower
        } else {
          words[cell] = upper === lower ? SPACE : UPPER_HALF
          words[cell + 1] = upper === lower ? DEFAULT_COLOR : upper
          words[cell + 2] = lower
        }
      }
    }
    return toBase64(words)
  }
}
