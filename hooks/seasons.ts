/**
 * Seasonal variants of the neon-city banner (neon-city.ts) and the band's cat (cat.ts).
 *
 * A season is a palette plus a weather system:
 *
 *   classic  the original look: cold rain over a magenta haze
 *   winter   snowfall, snow-capped roofs, a white street, ice-blue neon, "W1NT3R"
 *   spring   cherry-blossom petals and a light shower, pink and mint neon, "SPR1NG"
 *   summer   a clear warm night: stars, fireworks behind the towers, fireflies at
 *            street level, yellow and orange neon, "5UMM3R"
 *   fall     tumbling leaves on a crosswind, amber haze, orange and red neon, "F4LL"
 *
 * `auto` follows the calendar (northern hemisphere, meteorological seasons:
 * Dec-Feb winter, Mar-May spring, Jun-Aug summer, Sep-Nov fall). The person's choice
 * is kept in the mod's store by band.tsx, set with the /season command.
 *
 * Live weather (rain, snow, cloud, fog, storms) and the time of day are layered on by
 * weather.ts and sky.ts; this file keeps the seasonal palettes and the particle kinds.
 *
 * Weather paints straight into the city's pixel buffer through the small `Canvas`
 * interface, in two passes: `paintBack` before the towers (stars, fireworks, so the
 * skyline stands in front of them) and `paintFront` after them (rain, snow, petals,
 * leaves, fireflies).
 */

export type Season = 'winter' | 'spring' | 'summer' | 'fall'
/** A look the banner can wear. */
export type Theme = Season | 'classic'
/** What the person can pick with /season. */
export type SeasonChoice = Theme | 'auto'
export const SEASON_CHOICES: readonly SeasonChoice[] = ['auto', 'winter', 'spring', 'summer', 'fall', 'classic']

export const isSeasonChoice = (value: unknown): value is SeasonChoice =>
  typeof value === 'string' && (SEASON_CHOICES as readonly string[]).includes(value)

/** The meteorological season a date falls in (northern hemisphere). */
export const seasonForDate = (date: Date): Season => {
  const m = date.getMonth() // 0 = January
  if (m === 11 || m <= 1) return 'winter'
  if (m <= 4) return 'spring'
  if (m <= 7) return 'summer'
  return 'fall'
}

/** The theme a choice comes to today. */
export const resolveTheme = (choice: SeasonChoice, now = new Date()): Theme =>
  choice === 'auto' ? seasonForDate(now) : choice

/** Everything about the city's look that changes with the season. */
export type Palette = {
  skyTop: number
  skyLow: number
  haze: number
  /** The street's two pixel rows, top then bottom. */
  street: readonly [number, number]
  /** The billboard handle's gradient, left to right, and its frame. */
  logo: readonly [number, number]
  frame: number
  /** Neon sign colors, used in turn. */
  signs: readonly number[]
  /** Snow on the roofs, or none. */
  roofCap?: number
  /** Tag on the billboard's lower border. */
  tag: string
}

export const PALETTES: Record<Theme, Palette> = {
  classic: {
    skyTop: 0x03050b,
    skyLow: 0x150a24,
    haze: 0x3a0b30,
    street: [0x0a0510, 0x0a0510],
    logo: [0x00f0ff, 0xff2a6d],
    frame: 0xfcee0a,
    signs: [0xff2a6d, 0x00f0ff, 0xfcee0a, 0xff003c, 0xd95be6],
    tag: 'N1GHT-SESSION',
  },
  winter: {
    skyTop: 0x04070f,
    skyLow: 0x0e1a2e,
    haze: 0x26344c,
    street: [0xaebdd0, 0x6f7f96],
    logo: [0x00f0ff, 0xb8c8ff],
    frame: 0xbfe6ff,
    signs: [0x00f0ff, 0x9ab8ff, 0xff2a6d, 0xe8f0ff, 0xd95be6],
    roofCap: 0xe8f0ff,
    tag: 'N1GHT-SESSION::W1NT3R',
  },
  spring: {
    skyTop: 0x060510,
    skyLow: 0x1a0d26,
    haze: 0x4a1a3a,
    street: [0x1a0c18, 0x0c0610],
    logo: [0xff8fc0, 0x7dffb0],
    frame: 0x7dffb0,
    signs: [0xff8fc0, 0x7dffb0, 0xfcee0a, 0xd95be6, 0x00f0ff],
    tag: 'N1GHT-SESSION::SPR1NG',
  },
  summer: {
    skyTop: 0x050414,
    skyLow: 0x1c0b2a,
    haze: 0x5a1e2a,
    street: [0x140912, 0x0a0510],
    logo: [0xfcee0a, 0xff2a6d],
    frame: 0xff8a00,
    signs: [0xfcee0a, 0xff8a00, 0xff2a6d, 0x00f0ff, 0xd95be6],
    tag: 'N1GHT-SESSION::5UMM3R',
  },
  fall: {
    skyTop: 0x07040a,
    skyLow: 0x1e0f14,
    haze: 0x4a2410,
    street: [0x140c08, 0x0a0605],
    logo: [0xffb347, 0xd9381e],
    frame: 0xfcee0a,
    signs: [0xff8a00, 0xd9381e, 0xfcee0a, 0xff2a6d, 0xd95be6],
    tag: 'N1GHT-SESSION::F4LL',
  },
}

/** The slice of the city that weather paints on. */
export interface Canvas {
  readonly columns: number
  /** Pixel rows; the last two are the street. */
  readonly height: number
  /** The first street pixel row. */
  readonly street: number
  set(x: number, y: number, color: number): void
  get(x: number, y: number): number
}

export interface Weather {
  /** Before the towers: things the skyline stands in front of. */
  paintBack?(canvas: Canvas, frame: number): void
  /** After the towers: things in front of everything but the overlay. */
  paintFront?(canvas: Canvas, frame: number): void
}

/** Linear blend of two 0xRRGGBB colors, t in 0..1. */
export const mix = (a: number, b: number, t: number): number => {
  const k = Math.max(0, Math.min(1, t))
  const ch = (shift: number) => Math.round(((a >> shift) & 0xff) * (1 - k) + ((b >> shift) & 0xff) * k)
  return (ch(16) << 16) | (ch(8) << 8) | ch(0)
}

/** How a kind of falling particle moves and looks. */
export type FallSpec = {
  /** Particles per column of width. */
  density: number
  /** Fall speed range, pixels per frame. */
  fall: readonly [number, number]
  /** Steady sideways drift, pixels per frame (negative is leftward). */
  drift: number
  /** Side-to-side sway: amplitude (pixels per frame) and rate. */
  sway: number
  swayRate: number
  colors: readonly number[]
  /** How strongly a particle covers what is behind it, 0..1. */
  opacity: number
  /** Rain draws a faint trailing pixel above each drop. */
  isStreak?: boolean
}

type Flake = { x: number; y: number; vy: number; phase: number; color: number }

/** Rain, snow, petals and leaves: particles falling with drift and sway. */
export class Falling implements Weather {
  private readonly flakes: Flake[] = []

  constructor(
    private readonly spec: FallSpec,
    columns: number,
    height: number,
  ) {
    const count = Math.max(4, Math.floor(columns * spec.density))
    for (let i = 0; i < count; i++) this.flakes.push(this.spawn(columns, Math.random() * height))
  }

  private spawn(columns: number, y: number): Flake {
    const [lo, hi] = this.spec.fall
    const colors = this.spec.colors
    return {
      // Spawn wide enough that drift carries particles across the whole width.
      x: Math.random() * (columns + 16) - 8,
      y,
      vy: lo + Math.random() * (hi - lo),
      phase: Math.random() * Math.PI * 2,
      color: colors[Math.floor(Math.random() * colors.length)]!,
    }
  }

  paintFront(canvas: Canvas, frame: number): void {
    const s = this.spec
    this.flakes.forEach((p, i) => {
      p.y += p.vy
      p.x += s.drift + s.sway * Math.cos(p.phase + frame * s.swayRate)
      if (p.y >= canvas.height) this.flakes[i] = this.spawn(canvas.columns, -Math.random() * 4)
      const y = Math.floor(p.y)
      if (y < 0 || y >= canvas.height) return
      canvas.set(p.x, y, mix(canvas.get(p.x, y), p.color, s.opacity))
      if (s.isStreak && y >= 1) canvas.set(p.x + 0.3, y - 1, mix(canvas.get(p.x + 0.3, y - 1), p.color, s.opacity / 2))
    })
  }
}

type Spark = { x: number; y: number; vx: number; vy: number; age: number; life: number; color: number }
type Rocket = { x: number; y: number; burstAt: number; color: number }
type Firefly = { x: number; y: number; phase: number }

const FIREWORK_COLORS = [0xfcee0a, 0xff2a6d, 0x00f0ff, 0xff8a00, 0xd95be6, 0x7dffb0] as const

/** Summer-night fireworks, bursting behind the skyline. */
export class Fireworks implements Weather {
  private readonly rockets: Rocket[] = []
  private readonly sparks: Spark[] = []
  private nextLaunch = 30

  paintBack(canvas: Canvas, frame: number): void {
    // Launch a rocket every couple of seconds or so, sometimes two close together.
    if (frame >= this.nextLaunch) {
      this.nextLaunch = frame + 25 + Math.floor(Math.random() * 60)
      this.rockets.push({
        x: 4 + Math.random() * (canvas.columns - 8),
        y: canvas.street - 1,
        // Bursts high in the sky: the top 10 to 40 percent of the scene.
        burstAt: canvas.street * (0.1 + Math.random() * 0.3),
        color: FIREWORK_COLORS[Math.floor(Math.random() * FIREWORK_COLORS.length)]!,
      })
    }
    for (let i = this.rockets.length - 1; i >= 0; i--) {
      const r = this.rockets[i]!
      r.y -= 0.9
      canvas.set(r.x, Math.round(r.y), 0xfff6c0)
      canvas.set(r.x, Math.round(r.y) + 1, mix(canvas.get(r.x, Math.round(r.y) + 1), r.color, 0.4))
      if (r.y <= r.burstAt) {
        this.rockets.splice(i, 1)
        const count = 12 + Math.floor(Math.random() * 6)
        for (let k = 0; k < count; k++) {
          const angle = (k / count) * Math.PI * 2
          const speed = 0.55 + Math.random() * 0.35
          // Cells are about twice as tall as wide in pixels-per-column terms; stretch x.
          this.sparks.push({ x: r.x, y: r.y, vx: Math.cos(angle) * speed * 1.6, vy: Math.sin(angle) * speed, age: 0, life: 16 + Math.floor(Math.random() * 10), color: r.color })
        }
      }
    }
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const s = this.sparks[i]!
      s.age++
      s.x += s.vx
      s.y += s.vy
      s.vx *= 0.94
      s.vy = s.vy * 0.94 + 0.035 // drag, then gravity
      if (s.age >= s.life) {
        this.sparks.splice(i, 1)
        continue
      }
      const y = Math.round(s.y)
      if (y >= 0 && y < canvas.street) {
        const t = s.age / s.life
        canvas.set(s.x, y, mix(canvas.get(s.x, y), t < 0.25 ? 0xffffff : s.color, 1 - t * t))
      }
    }
  }
}

/** Fireflies drifting at street level on warm evenings. */
export class Fireflies implements Weather {
  private readonly flies: Firefly[] = []

  constructor(columns: number, height: number) {
    for (let i = 0; i < Math.max(3, Math.floor(columns * 0.05)); i++) {
      this.flies.push({ x: Math.random() * columns, y: height - 3 - Math.random() * 6, phase: Math.random() * 6.3 })
    }
  }

  paintFront(canvas: Canvas, frame: number): void {
    for (const f of this.flies) {
      f.x += Math.cos(frame * 0.05 + f.phase) * 0.25
      f.y += Math.sin(frame * 0.07 + f.phase * 2) * 0.12
      const glow = Math.sin(frame * 0.1 + f.phase)
      if (glow > 0.2) canvas.set(f.x, Math.round(f.y), mix(canvas.get(f.x, Math.round(f.y)), 0xd4ff5a, glow))
    }
  }
}

/** Several weathers at once (a shower under the petals, clouds behind the snow). */
export class Combined implements Weather {
  constructor(private readonly parts: Weather[]) {}
  paintBack(canvas: Canvas, frame: number): void {
    for (const w of this.parts) w.paintBack?.(canvas, frame)
  }
  paintFront(canvas: Canvas, frame: number): void {
    for (const w of this.parts) w.paintFront?.(canvas, frame)
  }
}

/** Particle kinds. Density and drift are scaled by weather.ts for intensity and wind. */
export const RAIN: FallSpec = { density: 0.4, fall: [1.5, 1.7], drift: -0.45, sway: 0, swayRate: 0, colors: [0x7fa8d8], opacity: 0.5, isStreak: true }
export const SNOW: FallSpec = { density: 0.45, fall: [0.18, 0.45], drift: -0.05, sway: 0.25, swayRate: 0.08, colors: [0xffffff, 0xe8f0ff, 0xc8d8f0], opacity: 0.85 }
export const PETALS: FallSpec = { density: 0.14, fall: [0.2, 0.4], drift: 0.25, sway: 0.4, swayRate: 0.1, colors: [0xffb7d5, 0xff8fc0, 0xffd6e8, 0xffffff], opacity: 0.9 }
export const LEAVES: FallSpec = { density: 0.14, fall: [0.25, 0.5], drift: -0.35, sway: 0.55, swayRate: 0.12, colors: [0xff7a1a, 0xd9381e, 0xf2b33d, 0x9c4a1a, 0xffb347], opacity: 0.95 }
