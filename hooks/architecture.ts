/**
 * The neon city's buildings: varied architecture in layered depth.
 *
 * A skyline is five layers, back to front. Each layer is darker, more detailed and
 * lower than the one behind it, so the haze between them reads as distance:
 *
 *   0  haze      pale megastructure silhouettes melting into the sky, few lights
 *   1  far       tall towers, cold sparse windows
 *   2  mid       mixed architecture, dimmed warm windows
 *   3  near      dark, dense flickering windows; the layer neon signs hang on
 *   4  street    low shopfronts with neon awnings and lit windows
 *
 * Architecture (each building is a stack of tiers, widest at the bottom):
 *
 *   block     a plain slab, maybe with rooftop clutter (water tank, vents, dish)
 *   setback   art-deco steps: each tier narrower than the one below
 *   spire     a slab topped by a mast with a blinking aircraft light
 *   twin      two towers joined by a lit skybridge
 *   pagoda    stacked tiers with overhanging eaves
 *   wedge     a slab whose roof slopes in steps
 *   arcology  a huge stepped megablock with lit floor bands
 *   shop      a low storefront with a neon awning
 *
 * Everything is generated from the caller's seeded random source, so the city is the
 * same every session. What moves, all of it sparingly:
 *
 *   - windows switch on and off one at a time; a few glow TV-blue and flicker
 *   - a shop's neon awning now and then stutters like a dying tube
 *   - roof vents on the near layer let off wisps of steam
 *   - aircraft lights on masts blink
 */
import { mix, type Canvas } from './seasons'

export type Archetype = 'block' | 'setback' | 'spire' | 'twin' | 'pagoda' | 'wedge' | 'arcology' | 'shop'
type WindowPattern = 'grid' | 'bands' | 'columns' | 'shop'

/** How one depth layer looks and what grows in it. */
export type LayerStyle = {
  body: number
  /** Rim light on each tier's top row and left edge. */
  edge: number
  windows: readonly number[]
  windowChance: number
  /** 0 = windows at full color, 1 = blended into the body. */
  windowDim: number
  /** How bright winter's roof snow shows on this layer, 0..1. */
  capStrength: number
  /** Building widths in pixels. */
  widths: readonly [number, number]
  /** Building tops as fractions of the scene height (0 = top). */
  tops: readonly [number, number]
  /** Space between buildings, in pixels. */
  gaps: readonly [number, number]
  /** Relative odds of each archetype. */
  mix: Partial<Record<Archetype, number>>
  /** Whether roof vents on this layer let off steam. */
  hasSteam?: boolean
}

type Tier = { x0: number; x1: number; top: number; hasEave?: boolean }
type Light = { x: number; y: number; color: number; seed: number; isOn: boolean; isTv: boolean }
/** A neon awning; it stutters until stutterUntil while a flicker burst runs. */
type Awning = { x0: number; x1: number; y: number; color: number; stutterUntil: number }
type Vent = { x: number; y: number }
type Puff = { x: number; y: number; age: number; life: number }
type Mast = { x: number; top: number; bottom: number; hasLight: boolean }
type Detail = { x: number; y: number; color: number }

const AIRCRAFT_RED = 0xff003c
const STEAM = 0x8a93ad
/** Per-frame odds: a window switching, an awning starting to stutter, a vent puffing. */
const WINDOW_TOGGLE_CHANCE = 0.0006
const AWNING_STUTTER_CHANCE = 0.0015
const STEAM_CHANCE = 0.035

export class Building {
  readonly tiers: Tier[] = []
  readonly lights: Light[] = []
  readonly masts: Mast[] = []
  readonly details: Detail[] = []
  readonly vents: Vent[] = []
  awning: Awning | undefined
  private readonly puffs: Puff[] = []

  constructor(readonly style: LayerStyle) {}

  /** The topmost tier: where signs hang and what "the top" means. */
  get main(): Tier {
    return this.tiers.reduce((a, b) => (b.top < a.top ? b : a))
  }

  get x(): number {
    return this.main.x0
  }

  get width(): number {
    return this.main.x1 - this.main.x0
  }

  get top(): number {
    return this.main.top
  }

  paint(c: Canvas, frame: number, roofCap?: number): void {
    const { body, edge, capStrength, windowDim } = this.style
    // Lowest tiers first, so a higher tier's body covers the roof row beneath it.
    const tiers = [...this.tiers].sort((a, b) => b.top - a.top)
    for (const t of tiers) {
      for (let y = t.top; y < c.street; y++) {
        for (let x = t.x0; x < t.x1; x++) c.set(x, y, y === t.top || x === t.x0 ? edge : body)
      }
      if (t.hasEave) for (let x = t.x0 - 1; x <= t.x1; x++) c.set(x, t.top, mix(edge, 0xffffff, 0.12))
      if (roofCap !== undefined) {
        const reach = t.hasEave ? 1 : 0
        for (let x = t.x0 - reach; x < t.x1 + reach; x++) c.set(x, t.top, mix(body, roofCap, capStrength))
      }
    }
    for (const m of this.masts) {
      for (let y = m.top; y < m.bottom; y++) c.set(m.x, y, edge)
      if (m.hasLight && (frame + m.x * 7) % 28 < 4) c.set(m.x, m.top, AIRCRAFT_RED)
    }
    for (const d of this.details) c.set(d.x, d.y, d.color)
    for (const l of this.lights) {
      // Now and then someone flicks a light on or off.
      if (Math.random() < WINDOW_TOGGLE_CHANCE) l.isOn = !l.isOn
      if (!l.isOn) continue
      const color = l.isTv ? Building.tvGlow(frame, l.seed) : l.color
      c.set(l.x, l.y, mix(color, body, windowDim))
    }
    this.paintAwning(c, frame)
    this.paintSteam(c)
  }

  /** A TV's blue light: brightness jumps with each cut, as a screen's does. */
  private static tvGlow(frame: number, seed: number): number {
    const cut = Math.sin(Math.floor(frame / 5) * 12.9898 + seed) * 43758.5453
    return mix(0x1c3fd0, 0xa8c8ff, cut - Math.floor(cut))
  }

  private paintAwning(c: Canvas, frame: number): void {
    const a = this.awning
    if (!a) return
    if (frame >= a.stutterUntil && Math.random() < AWNING_STUTTER_CHANCE) a.stutterUntil = frame + 6 + Math.floor(Math.random() * 12)
    // While stuttering, the tube catches and drops out at random.
    const isLit = frame >= a.stutterUntil || Math.random() < 0.4
    const color = isLit ? a.color : mix(a.color, this.style.body, 0.8)
    for (let x = a.x0; x < a.x1; x++) c.set(x, a.y, color)
  }

  private paintSteam(c: Canvas): void {
    if (this.style.hasSteam) {
      for (const v of this.vents) {
        if (Math.random() < STEAM_CHANCE) this.puffs.push({ x: v.x, y: v.y - 1, age: 0, life: 14 + Math.floor(Math.random() * 10) })
      }
    }
    for (let i = this.puffs.length - 1; i >= 0; i--) {
      const p = this.puffs[i]!
      p.age++
      p.y -= 0.35
      p.x += (Math.random() - 0.45) * 0.4
      if (p.age > p.life || p.y < 0) {
        this.puffs.splice(i, 1)
        continue
      }
      const y = Math.round(p.y)
      // Thins out into the air as it rises.
      c.set(p.x, y, mix(c.get(p.x, y), STEAM, 0.55 * (1 - p.age / p.life)))
    }
  }
}

/** Builds one depth layer of buildings across the scene's width. */
export class SkylineLayer {
  readonly buildings: Building[] = []

  constructor(
    private readonly rand: () => number,
    readonly style: LayerStyle,
    private readonly columns: number,
    private readonly height: number,
  ) {
    const street = height - 2
    const [gapLo, gapHi] = style.gaps
    for (let x = -1 - this.int(0, 3); x < columns; ) {
      const archetype = this.pick()
      const building = this.build(archetype, x, street)
      this.buildings.push(building)
      const right = Math.max(...building.tiers.map(t => t.x1))
      x = right + this.int(gapLo, gapHi)
    }
  }

  paint(c: Canvas, frame: number, roofCap?: number): void {
    for (const b of this.buildings) b.paint(c, frame, roofCap)
  }

  private int(lo: number, hi: number): number {
    return lo + Math.floor(this.rand() * (hi - lo + 1))
  }

  private chance(p: number): boolean {
    return this.rand() < p
  }

  private pick(): Archetype {
    const entries = Object.entries(this.style.mix) as Array<[Archetype, number]>
    let roll = this.rand() * entries.reduce((sum, [, w]) => sum + w, 0)
    for (const [archetype, weight] of entries) {
      roll -= weight
      if (roll <= 0) return archetype
    }
    return entries[0]![0]
  }

  /** A top in pixels inside this layer's band, never below a few rows above the street. */
  private topIn(street: number, nudge = 0): number {
    const [lo, hi] = this.style.tops
    const top = Math.round(this.height * (lo + this.rand() * (hi - lo))) + nudge
    return Math.max(0, Math.min(street - 3, top))
  }

  private build(archetype: Archetype, x: number, street: number): Building {
    const b = new Building(this.style)
    const [wLo, wHi] = this.style.widths
    const width = this.int(wLo, wHi)
    switch (archetype) {
      case 'setback': {
        // Two or three steps, each 1-2 px narrower per side than the one below.
        let top = this.topIn(street)
        let x0 = x
        let x1 = x + Math.max(width, 6)
        const steps = this.int(2, 3)
        const levels: Tier[] = []
        for (let s = 0; s < steps && x1 - x0 >= 3; s++) {
          levels.push({ x0, x1, top })
          const inset = this.int(1, 2)
          x0 += inset
          x1 -= inset
          top -= this.int(2, Math.max(2, Math.round(this.height * 0.08)))
          if (top < 0) break
        }
        // levels run bottom-up; the base tier reaches furthest down.
        b.tiers.push(...levels)
        this.addWindows(b, this.chance(0.3) ? 'columns' : 'grid')
        this.addClutter(b)
        break
      }
      case 'spire': {
        const top = this.topIn(street, -2)
        b.tiers.push({ x0: x, x1: x + width, top })
        const mx = x + Math.floor(width / 2)
        const mastTop = Math.max(0, top - this.int(3, Math.max(4, Math.round(this.height * 0.15))))
        b.masts.push({ x: mx, top: mastTop, bottom: top, hasLight: true })
        this.addWindows(b, 'grid')
        break
      }
      case 'twin': {
        const w = Math.max(3, Math.floor(width / 2))
        const gap = this.int(2, 3)
        const topA = this.topIn(street)
        const topB = Math.min(street - 3, topA + this.int(-3, 3))
        b.tiers.push({ x0: x, x1: x + w, top: topA }, { x0: x + w + gap, x1: x + 2 * w + gap, top: Math.max(0, topB) })
        // A skybridge a few pixels under the lower roof, with lit portholes.
        const bridgeY = Math.min(street - 3, Math.max(topA, topB) + this.int(2, 5))
        for (let bx = x + w; bx < x + w + gap; bx++) {
          b.details.push({ x: bx, y: bridgeY, color: this.style.edge })
          b.details.push({ x: bx, y: bridgeY + 1, color: mix(this.style.windows[0] ?? 0x00c8d8, this.style.body, 0.3) })
        }
        this.addWindows(b, this.chance(0.5) ? 'grid' : 'columns')
        break
      }
      case 'pagoda': {
        // Narrowing tiers, each with eaves overhanging both sides.
        let top = this.topIn(street, 2)
        let x0 = x
        let x1 = x + Math.max(width, 7)
        const tierHeight = this.int(3, 4)
        while (x1 - x0 >= 3 && top >= 1) {
          b.tiers.push({ x0, x1, top, hasEave: true })
          x0 += 1
          x1 -= 1
          top -= tierHeight
        }
        const main = b.main
        b.masts.push({ x: Math.floor((main.x0 + main.x1 - 1) / 2), top: Math.max(0, main.top - 2), bottom: main.top, hasLight: false })
        this.addWindows(b, 'grid')
        break
      }
      case 'wedge': {
        // A sloped roof in one-pixel steps rising to one side.
        const base = this.topIn(street)
        const w = Math.max(width, 5)
        const isRising = this.chance(0.5)
        const steps = Math.min(w - 2, this.int(3, 6))
        b.tiers.push({ x0: x, x1: x + w, top: base })
        for (let k = 1; k <= steps; k++) {
          const top = base - k
          if (top < 0) break
          b.tiers.push(isRising ? { x0: x + k, x1: x + w, top } : { x0: x, x1: x + w - k, top })
        }
        this.addWindows(b, 'grid')
        break
      }
      case 'arcology': {
        // A megablock: wide, stepped twice, with lit floor bands.
        const w = Math.max(width, 14)
        let top = this.topIn(street, -1)
        b.tiers.push({ x0: x, x1: x + w, top })
        for (let s = 0; s < 2; s++) {
          const inset = this.int(2, 4)
          const prev = b.tiers[b.tiers.length - 1]!
          top -= this.int(3, 6)
          if (top < 0 || prev.x1 - prev.x0 - 2 * inset < 4) break
          b.tiers.push({ x0: prev.x0 + inset, x1: prev.x1 - inset, top })
        }
        this.addWindows(b, 'bands')
        if (this.chance(0.6)) {
          const main = b.main
          b.masts.push({ x: main.x0 + 2, top: Math.max(0, main.top - 3), bottom: main.top, hasLight: true })
        }
        break
      }
      case 'shop': {
        // A low storefront: neon awning on top, lit display windows underneath.
        const top = street - this.int(3, 6)
        b.tiers.push({ x0: x, x1: x + width, top })
        const neon = [0xff2a6d, 0x00f0ff, 0xfcee0a, 0xd95be6, 0xff8a00][this.int(0, 4)]!
        b.awning = { x0: x, x1: x + width, y: top, color: mix(neon, this.style.body, 0.25), stutterUntil: 0 }
        this.addWindows(b, 'shop')
        break
      }
      default: {
        b.tiers.push({ x0: x, x1: x + width, top: this.topIn(street) })
        this.addWindows(b, this.chance(0.25) ? 'columns' : 'grid')
        this.addClutter(b)
      }
    }
    return b
  }

  /** Windows in every tier's interior, in the given pattern. */
  private addWindows(b: Building, pattern: WindowPattern): void {
    const { windows, windowChance, windowDim } = this.style
    const color = () => windows[this.int(0, windows.length - 1)]!
    const street = this.height - 2
    for (const t of b.tiers) {
      for (let y = t.top + 2; y < street; y++) {
        for (let x = t.x0 + 1; x < t.x1 - 1; x++) {
          // A higher tier's own windows cover the part of a lower tier it stands in.
          if (b.tiers.some(o => o !== t && o.top < t.top && x >= o.x0 && x < o.x1)) continue
          let isLit = false
          if (pattern === 'grid') isLit = (y - t.top) % 2 === 0 && (x - t.x0) % 2 === 1 && this.chance(windowChance)
          else if (pattern === 'columns') isLit = (x - t.x0) % 3 === 1 && this.chance(windowChance * 2.2)
          else if (pattern === 'bands') isLit = (y - t.top) % 3 === 0 && this.chance(windowChance * 2.8)
          else isLit = y >= street - 2 && this.chance(0.75) // shop display windows
          if (isLit) {
            // Most lit windows start on; a few start dark and come on later. Some are TVs.
            const isTv = pattern !== 'shop' && windowDim < 0.5 && this.chance(0.03)
            b.lights.push({ x, y, color: color(), seed: this.rand() * 100, isOn: this.chance(0.85), isTv })
          }
        }
      }
    }
  }

  /** Now and then something on the roof: a water tank on legs, vents, or a dish. */
  private addClutter(b: Building): void {
    const main = b.main
    if (main.top < 3 || main.x1 - main.x0 < 4 || !this.chance(0.45)) return
    const edge = this.style.edge
    const roll = this.rand()
    if (roll < 0.45) {
      const tx = main.x0 + this.int(1, main.x1 - main.x0 - 3)
      for (const dx of [0, 1]) {
        b.details.push({ x: tx + dx, y: main.top - 3, color: edge }, { x: tx + dx, y: main.top - 2, color: edge })
      }
      b.details.push({ x: tx, y: main.top - 1, color: this.style.body }, { x: tx + 1, y: main.top - 1, color: this.style.body })
    } else if (roll < 0.8) {
      for (let k = 0; k < this.int(1, 3); k++) {
        const vx = main.x0 + 1 + k * 2
        b.details.push({ x: vx, y: main.top - 1, color: edge })
        b.vents.push({ x: vx, y: main.top - 1 })
      }
    } else {
      b.details.push({ x: main.x1 - 2, y: main.top - 1, color: mix(edge, 0xffffff, 0.3) })
    }
  }
}

/** Fixed tower colors per depth, before the haze is mixed in. */
const DEPTH = {
  windowsWarm: [0xc9b21a, 0x8a7a20, 0x8a7a20, 0x6e6118, 0xc9b21a, 0x00a8b8, 0xb84482],
  windowsCold: [0x1f3a58, 0x35285a, 0x24405e],
  shopWarm: [0xffd27a, 0xff9ec4, 0x8ff6ff, 0xfff1b8],
} as const

/**
 * The five layers for a scene, back to front. The farther a layer, the more of the
 * palette's haze is in its colors.
 */
export const buildSkyline = (rand: () => number, columns: number, height: number, haze: number): SkylineLayer[] => {
  const hazy = (color: number, amount: number) => mix(color, haze, amount)
  const styles: LayerStyle[] = [
    {
      body: hazy(0x10172a, 0.5), edge: hazy(0x1c2640, 0.45), windows: [hazy(0x2a3d5a, 0.4)], windowChance: 0.06, windowDim: 0,
      capStrength: 0.25, widths: [10, 22], tops: [0.1, 0.45], gaps: [3, 10],
      mix: { arcology: 3, block: 2, spire: 2, setback: 2, pagoda: 1 },
    },
    {
      body: hazy(0x0d1322, 0.25), edge: hazy(0x18213a, 0.2), windows: DEPTH.windowsCold, windowChance: 0.14, windowDim: 0.15,
      capStrength: 0.45, widths: [7, 16], tops: [0.15, 0.5], gaps: [2, 6],
      mix: { block: 2, setback: 3, spire: 2, twin: 2, wedge: 2, arcology: 2, pagoda: 1 },
    },
    {
      body: 0x0a0d18, edge: 0x141a2c, windows: DEPTH.windowsWarm, windowChance: 0.18, windowDim: 0.45,
      capStrength: 0.7, widths: [8, 18], tops: [0.3, 0.62], gaps: [2, 6],
      mix: { block: 2, setback: 3, pagoda: 2, twin: 2, wedge: 2, spire: 1, arcology: 1 },
    },
    {
      body: 0x06070d, edge: 0x161c2e, windows: DEPTH.windowsWarm, windowChance: 0.26, windowDim: 0,
      capStrength: 1, widths: [8, 17], tops: [0.45, 0.78], gaps: [4, 10],
      mix: { block: 2, setback: 3, wedge: 2, pagoda: 2, twin: 2 },
      hasSteam: true,
    },
    {
      body: 0x0a0910, edge: 0x1a1626, windows: DEPTH.shopWarm, windowChance: 0, windowDim: 0.15,
      capStrength: 1, widths: [5, 11], tops: [0.85, 0.9], gaps: [3, 9],
      mix: { shop: 1 },
    },
  ]
  return styles.map(style => new SkylineLayer(rand, style, columns, height))
}
