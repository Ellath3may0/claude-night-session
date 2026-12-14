/**
 * Builds the city's weather for a Look: live conditions layered with the season's
 * flourishes and the time of day.
 *
 * Behind the towers (paintBack), in order:
 *   Stars      at night and the dark end of twilight, thinned by cloud
 *   Celestial  the sun on its arc east to west, or the moon in its real phase
 *   Fireworks  summer nights that are clear or partly cloudy
 *   Clouds     drifting puffs with the wind, lit for the hour, as many as the cover
 *   Lightning  storms: a bolt behind the skyline and a sky-wide flash
 *
 * In front of the towers (paintFront):
 *   rain / drizzle / storm rain, snow   heavier with intensity, slanted by the wind
 *   sleet                               rain with fast ice pellets through it
 *   petals (spring), leaves (fall)      unless it is snowing or storming
 *   Fireflies                           warm summer evenings without rain
 *   Fog                                 thicker low down, rolling slowly; amber for haze
 *
 * The neon signs and the billboard are drawn after all of this, so they cut through
 * fog and rain.
 */
import type { Look } from './environment'
import { daylight } from './sky'
import {
  Combined, Falling, Fireflies, Fireworks, LEAVES, mix, PETALS, RAIN, SNOW,
  type Canvas, type FallSpec, type Weather,
} from './seasons'

const clamp01 = (n: number) => Math.max(0, Math.min(1, n))

/** Twinkling stars, as many as the clouds and the light leave visible. */
class Stars implements Weather {
  private readonly stars: Array<{ x: number; y: number; phase: number }> = []

  constructor(columns: number, height: number, visibility: number) {
    const count = Math.floor((columns / 5) * visibility)
    for (let i = 0; i < count; i++) {
      this.stars.push({ x: Math.floor(Math.random() * columns), y: Math.floor(Math.random() * height * 0.4), phase: Math.random() * 6.3 })
    }
  }

  paintBack(canvas: Canvas, frame: number): void {
    for (const s of this.stars) {
      const glow = 0.5 + 0.5 * Math.sin(frame * 0.12 + s.phase)
      if (glow > 0.3) canvas.set(s.x, s.y, mix(canvas.get(s.x, s.y), 0xfff6e0, glow * 0.8))
    }
  }
}

/** The sun or the moon, dimmed by cloud. */
class Celestial implements Weather {
  constructor(private readonly look: Look) {}

  paintBack(canvas: Canvas): void {
    const { look } = this
    const visibility = 1 - look.cloudCover * 0.9 - (look.condition === 'fog' ? 0.5 * look.intensity : 0)
    if (visibility <= 0.05) return
    const horizon = canvas.street * 0.85
    const isSunUp = look.time !== 'night' && look.sunArc > -0.08 && look.sunArc < 1.08
    if (isSunUp) {
      const arc = clamp01(look.sunArc)
      const x = canvas.columns * (0.08 + 0.84 * arc)
      const y = horizon - Math.sin(Math.PI * arc) * canvas.street * 0.75
      const isLow = arc < 0.12 || arc > 0.88
      this.disc(canvas, x, y, 2.4, isLow ? 0xff9a4a : 0xfff4d0, visibility, () => true)
    } else if (daylight(look) < 0.4) {
      // Moon terminator: x_t = cos(2*pi*phase) * sqrt(1 - y^2) on the unit disc;
      // waxing lights x > x_t (the right side, as seen from the north), waning x < -x_t.
      const k = Math.cos(2 * Math.PI * look.moonPhase)
      const isWaxing = look.moonPhase < 0.5
      this.disc(canvas, canvas.columns * 0.78, canvas.street * 0.18, 2.6, 0xe8ecff, visibility, (u, v) => {
        const xt = k * Math.sqrt(Math.max(0, 1 - v * v))
        return isWaxing ? u > xt : u < -xt
      })
    }
  }

  /** A disc with a soft glow; `isLit(u, v)` on the unit disc says which side is lit. */
  private disc(canvas: Canvas, cx: number, cy: number, r: number, color: number, strength: number, isLit: (u: number, v: number) => boolean) {
    const glow = r * 2.4
    for (let y = Math.floor(cy - glow); y <= Math.ceil(cy + glow); y++) {
      if (y < 0 || y >= canvas.street) continue
      for (let x = Math.floor(cx - glow); x <= Math.ceil(cx + glow); x++) {
        const d = Math.hypot(x - cx, y - cy)
        const behind = canvas.get(x, y)
        if (d <= r) {
          const lit = isLit((x - cx) / r, (y - cy) / r)
          canvas.set(x, y, mix(behind, lit ? color : mix(behind, 0x303848, 0.5), strength * (lit ? 1 : 0.5)))
        } else if (d <= glow) {
          canvas.set(x, y, mix(behind, color, strength * 0.22 * (1 - (d - r) / (glow - r))))
        }
      }
    }
  }
}

type Puff = { x: number; y: number; rx: number; ry: number }

/** Drifting cloud puffs, colored for the hour, darker underneath. */
class Clouds implements Weather {
  private readonly puffs: Puff[] = []
  private readonly speed: number
  private readonly top: number
  private readonly under: number
  private readonly opacity: number

  constructor(look: Look, columns: number, height: number) {
    const count = Math.round((columns / 9) * look.cloudCover) + 1
    for (let i = 0; i < count; i++) {
      this.puffs.push({
        x: Math.random() * columns,
        y: height * (0.04 + Math.random() * 0.4),
        rx: 4 + Math.random() * 9,
        ry: 1.5 + Math.random() * 2.2,
      })
    }
    this.speed = 0.02 + (Math.min(look.windKmh, 60) / 60) * 0.18
    const light = daylight(look)
    const isWet = ['rain', 'storm', 'snow', 'drizzle'].includes(look.condition)
    // Lit color: the city's magenta glow at night, warm at twilight, white by day.
    const lit = light > 0.7 ? 0xdfe3ea : light > 0.2 ? (look.time === 'dawn' ? 0xb07a92 : 0x9a4a5e) : 0x2e2440
    this.top = isWet ? mix(lit, 0x3a3e48, 0.55) : lit
    this.under = mix(this.top, light > 0.2 && look.time !== 'day' ? 0xff7a3a : 0x0a0a12, 0.35)
    this.opacity = 0.55 + look.cloudCover * 0.4
  }

  paintBack(canvas: Canvas): void {
    const span = canvas.columns + 30
    for (const p of this.puffs) {
      p.x += this.speed
      if (p.x - p.rx > canvas.columns) p.x -= span
      for (let y = Math.floor(p.y - p.ry); y <= Math.ceil(p.y + p.ry); y++) {
        if (y < 0 || y >= canvas.street) continue
        const dy = (y - p.y) / p.ry
        for (let x = Math.floor(p.x - p.rx); x <= Math.ceil(p.x + p.rx); x++) {
          const dx = (x - p.x) / p.rx
          const d = dx * dx + dy * dy
          if (d >= 1) continue
          const color = dy > 0.2 ? this.under : this.top
          canvas.set(x, y, mix(canvas.get(x, y), color, this.opacity * Math.pow(1 - d, 0.6)))
        }
      }
    }
  }
}

/** Storm lightning: a jagged bolt behind the towers and a flash across the sky. */
class Lightning implements Weather {
  private nextStrike = 20 + Math.floor(Math.random() * 40)
  private flash = 0
  private bolt: Array<[number, number]> = []

  paintBack(canvas: Canvas, frame: number): void {
    if (frame >= this.nextStrike) {
      this.nextStrike = frame + 40 + Math.floor(Math.random() * 110)
      this.flash = 4
      this.bolt = []
      let x = 4 + Math.random() * (canvas.columns - 8)
      const end = canvas.street * (0.5 + Math.random() * 0.4)
      for (let y = 0; y < end; y++) {
        x += (Math.random() - 0.5) * 2.2
        this.bolt.push([x, y])
      }
    }
    if (this.flash <= 0) return
    const k = this.flash >= 3 ? 0.5 : 0.18
    for (let y = 0; y < canvas.street; y++) {
      for (let x = 0; x < canvas.columns; x++) canvas.set(x, y, mix(canvas.get(x, y), 0xd8dcff, k))
    }
    if (this.flash >= 2) for (const [x, y] of this.bolt) canvas.set(x, y, 0xffffff)
    this.flash--
  }
}

/** Fog: thicker toward the street, rolling in slow bands. */
class Fog implements Weather {
  private readonly color: number
  /** @param tint a color to lean the fog toward (smoke, dust), if any */
  constructor(private readonly amount: number, light: number, tint?: number) {
    const grey = mix(0x2a2a34, 0xb8bcc4, light)
    this.color = tint === undefined ? grey : mix(grey, tint, 0.6)
  }

  paintFront(canvas: Canvas, frame: number): void {
    for (let y = 0; y < canvas.height; y++) {
      const depth = 0.2 + 0.6 * (y / canvas.height)
      for (let x = 0; x < canvas.columns; x++) {
        const roll = 0.12 * Math.sin(x * 0.07 + frame * 0.025 + y * 0.35)
        const k = this.amount * (depth + roll)
        if (k > 0.03) canvas.set(x, y, mix(canvas.get(x, y), this.color, k))
      }
    }
  }
}

/** A fall spec scaled for intensity and wind. */
const scaled = (spec: FallSpec, density: number, wind: number, extra: Partial<FallSpec> = {}): FallSpec => ({
  ...spec,
  density,
  // Wind (0..2) leans the particles; petals and leaves keep their own direction.
  drift: spec.drift < 0 ? spec.drift - 0.25 * wind : spec.drift + 0.25 * wind,
  ...extra,
})

/** A fresh weather system for a look, sized to the scene. */
export const createWeather = (look: Look, columns: number, height: number): Weather => {
  const back: Weather[] = []
  const front: Weather[] = []
  const light = daylight(look)
  const wind = Math.min(look.windKmh, 60) / 30
  const i = look.intensity
  const isWet = ['rain', 'drizzle', 'storm', 'sleet'].includes(look.condition)

  const starVisibility = (1 - light * 2.5) * (1 - look.cloudCover)
  if (starVisibility > 0.05) back.push(new Stars(columns, height, starVisibility))
  back.push(new Celestial(look))
  if (look.theme === 'summer' && look.time === 'night' && (look.condition === 'clear' || look.condition === 'cloudy')) back.push(new Fireworks())
  if (look.cloudCover > 0.15) back.push(new Clouds(look, columns, height))
  if (look.condition === 'storm') back.push(new Lightning())

  switch (look.condition) {
    case 'drizzle':
      front.push(new Falling(scaled(RAIN, 0.08 + 0.12 * i, wind, { opacity: 0.35, fall: [1.1, 1.3] }), columns, height))
      break
    case 'rain':
      front.push(new Falling(scaled(RAIN, 0.2 + 0.3 * i, wind, { opacity: 0.45 + 0.1 * i }), columns, height))
      break
    case 'storm':
      front.push(new Falling(scaled(RAIN, 0.6, wind + 0.6, { opacity: 0.55, fall: [1.8, 2.1] }), columns, height))
      break
    case 'snow':
      front.push(new Falling(scaled(SNOW, 0.12 + 0.38 * i, wind * 0.6), columns, height))
      break
    case 'sleet':
      front.push(new Falling(scaled(RAIN, 0.12 + 0.2 * i, wind, { opacity: 0.4 }), columns, height))
      // Ice pellets: small, bright, falling much faster than snow.
      front.push(new Falling(scaled(SNOW, 0.08 + 0.2 * i, wind, { fall: [0.9, 1.3], sway: 0.05, opacity: 0.9 }), columns, height))
      break
  }
  const isHarsh = ['snow', 'storm', 'sleet'].includes(look.condition)
  if (look.theme === 'spring' && !isHarsh) front.push(new Falling(scaled(PETALS, PETALS.density, wind), columns, height))
  if (look.theme === 'fall' && look.condition !== 'snow') front.push(new Falling(scaled(LEAVES, LEAVES.density, wind), columns, height))
  if (look.theme === 'summer' && (look.time === 'night' || look.time === 'dusk') && !isWet) front.push(new Fireflies(columns, height))
  if (look.condition === 'fog') front.push(new Fog(0.35 + 0.4 * i, light))
  else if (look.condition === 'haze') front.push(new Fog(0.15 + 0.3 * i, light, 0xb07a40))
  else if (look.condition === 'drizzle') front.push(new Fog(0.12, light))

  return new Combined([...back, ...front])
}
