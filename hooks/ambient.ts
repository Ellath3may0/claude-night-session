/**
 * Ambient motion in the neon city's sky, painted between the skyline's depth layers so
 * each thing sits at its own distance. All of it is sparse on purpose:
 *
 *   - Searchlights: one or two pale beams sweeping slowly over the haze, rising from
 *     behind the far towers (painted after the haze layer, before the far one).
 *   - A blimp: now and then one drifts across high up, with a scrolling neon ad
 *     (painted after the far layer, so nearer towers pass in front of it).
 *   - Distant traffic: small, slow cars with blinking lights, a parallax lane behind
 *     the mid layer. The near flying car stays in neon-city.ts.
 */
import type { Building } from './architecture'
import { mix, type Canvas } from './seasons'

const BEAM = 0xd8e4ff
const BLIMP_BODY = 0x2a3048
const BLIMP_EDGE = 0x3c4566
const AD_COLORS = [0xff2a6d, 0x00f0ff, 0xfcee0a, 0xd95be6] as const
const CAR_LIGHTS = [0xff003c, 0xfff6c0, 0x00f0ff] as const

/** Frames between blimps at the least, and per-frame odds of one setting off after that. */
const BLIMP_COOLDOWN = 900
const BLIMP_CHANCE = 0.004
const MAX_FAR_CARS = 2
const FAR_CAR_CHANCE = 0.008

type Searchlight = { x: number; y: number; phase: number; speed: number; length: number }
type Blimp = { x: number; y: number; dir: 1 | -1 }
type FarCar = { x: number; y: number; dir: 1 | -1; speed: number; light: number }

export class Ambience {
  private readonly lights: Searchlight[] = []
  private blimp: Blimp | undefined
  private lastBlimpAt = -BLIMP_COOLDOWN / 2
  private readonly cars: FarCar[] = []

  /**
   * @param far the far layer's buildings; the searchlights rise from the ones nearest
   *   the scene's sides, clear of the billboard in the middle
   * @param columns the scene's width in pixels
   * @param height the scene's height in pixels
   */
  constructor(far: readonly Building[], private readonly columns: number, private readonly height: number) {
    const spots = columns >= 100 ? [0.14, 0.86] : [0.86]
    spots.forEach((fraction, i) => {
      const x = Math.round(columns * fraction)
      // The far tower standing at that spot, or the nearest one to it.
      const b = [...far].sort((p, q) => Math.abs(p.x + p.width / 2 - x) - Math.abs(q.x + q.width / 2 - x))[0]
      if (!b) return
      this.lights.push({
        x: b.x + Math.floor(b.width / 2),
        y: b.top + 1,
        phase: i * 2.1,
        speed: 0.011 + i * 0.004,
        length: height,
      })
    })
  }

  /** Beams over the haze: drawn before the far towers cover their bases. */
  paintSearchlights(c: Canvas, frame: number): void {
    for (const l of this.lights) {
      // Swings between about 50 degrees either side of straight up.
      const angle = Math.sin(frame * l.speed + l.phase) * 0.9
      const dx = Math.sin(angle)
      // Pixels are twice as tall as they are wide, so a beam's y step is halved.
      const dy = -Math.cos(angle) * 0.5
      for (let k = 2; k < l.length; k++) {
        const x = l.x + dx * k
        const y = Math.round(l.y + dy * k)
        if (y < 0 || x < 0 || x >= this.columns) break
        // Bright near the lamp, fading to nothing at the tip.
        const strength = 0.24 * (1 - k / l.length)
        c.set(x, y, mix(c.get(x, y), BEAM, strength))
        c.set(x + 1, y, mix(c.get(x + 1, y), BEAM, strength * 0.4))
      }
    }
  }

  /** The blimp and the distant traffic, between the far and mid layers. */
  paintMidair(c: Canvas, frame: number): void {
    this.paintBlimp(c, frame)
    this.paintFarCars(c, frame)
  }

  private paintBlimp(c: Canvas, frame: number): void {
    if (!this.blimp && frame - this.lastBlimpAt > BLIMP_COOLDOWN && Math.random() < BLIMP_CHANCE) {
      const dir = Math.random() < 0.5 ? 1 : -1
      this.blimp = { x: dir === 1 ? -12 : this.columns + 12, y: Math.round(this.height * (0.12 + Math.random() * 0.12)), dir }
      this.lastBlimpAt = frame
    }
    const b = this.blimp
    if (!b) return
    b.x += 0.12 * b.dir
    if (b.x < -14 || b.x > this.columns + 14) {
      this.blimp = undefined
      return
    }
    // A 12x4 hull with rounded ends; the two middle rows carry the ad.
    const x0 = Math.round(b.x) - 6
    const rows: Array<[number, number]> = [[2, 10], [0, 12], [0, 12], [2, 10]]
    rows.forEach(([from, to], r) => {
      for (let i = from; i < to; i++) {
        const isEdge = r === 0 || r === 3 || i === from || i === to - 1
        let color = isEdge ? BLIMP_EDGE : BLIMP_BODY
        if (!isEdge) {
          // A neon ad scrolling along the hull, a colour band every few pixels.
          const band = Math.floor((i + frame * 0.25) / 3) % AD_COLORS.length
          color = mix(BLIMP_BODY, AD_COLORS[band]!, r === 1 ? 0.75 : 0.45)
        }
        c.set(x0 + i, b.y + r, color)
      }
    })
    // Tail fin, and a light under the gondola.
    const tail = b.dir === 1 ? x0 - 1 : x0 + 12
    c.set(tail, b.y, BLIMP_EDGE)
    c.set(tail, b.y + 3, BLIMP_EDGE)
    if (frame % 30 < 4) c.set(x0 + 6, b.y + 4, 0xff003c)
  }

  private paintFarCars(c: Canvas, frame: number): void {
    if (this.cars.length < MAX_FAR_CARS && Math.random() < FAR_CAR_CHANCE) {
      const dir = Math.random() < 0.5 ? 1 : -1
      this.cars.push({
        x: dir === 1 ? -2 : this.columns + 2,
        y: Math.round(this.height * (0.32 + Math.random() * 0.14)),
        dir,
        speed: 0.35 + Math.random() * 0.35,
        light: CAR_LIGHTS[Math.floor(Math.random() * CAR_LIGHTS.length)]!,
      })
    }
    for (let i = this.cars.length - 1; i >= 0; i--) {
      const car = this.cars[i]!
      car.x += car.speed * car.dir
      if (car.x < -3 || car.x > this.columns + 3) {
        this.cars.splice(i, 1)
        continue
      }
      // Distant, so just a dim speck with a blinking light at its nose.
      c.set(car.x, car.y, 0x2a3350)
      if ((frame + i * 7) % 10 < 6) c.set(car.x + car.dir, car.y, mix(car.light, 0x2a3350, 0.3))
    }
  }
}
