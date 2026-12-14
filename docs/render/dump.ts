/**
 * Dumps real animation frames from the mod's scene code, for the README's pictures.
 * Run by make-media.sh, which bundles this against a copy of hooks/.
 *
 * Usage: node dump.mjs <scene> <columns> <rows> <warm-up frames> <frames> [band]
 * `band` adds the spectrum analyzer and cat above the city. The billboard shows the
 * HANDLE environment variable (make-media.sh passes the manifest's default).
 */
import { writeFileSync } from 'node:fs'
import { SpectrumAnalyzer } from './src/band'
import { BandCat } from './src/cat'
import type { Look } from './src/environment'
import { makeHandle } from './src/handle'
import { NeonCity } from './src/neon-city'

// Seeded randomness so the pictures are reproducible.
let seed = 0x3f04
Math.random = () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

// A virtual clock: the groove follows Date.now, and the dump runs faster than real
// time, so each frame advances it by the band's 80 ms frame interval instead.
const FRAME_MS = 80
let clock = Date.UTC(2026, 11, 14, 4)
Date.now = () => clock

const base: Look = { theme: 'classic', season: 'winter', time: 'night', twilight: 0, sunArc: -1, moonPhase: 0.42, condition: 'rain', intensity: 0.6, cloudCover: 0.6, windKmh: 15 }
const scenes: Record<string, { look: Partial<Look>; label: string }> = {
  'night-rain': { look: {}, label: 'night · rain (classic)' },
  'dawn-clear': { look: { theme: 'spring', season: 'spring', time: 'dawn', twilight: 0.5, sunArc: 0.01, condition: 'cloudy', intensity: 0, cloudCover: 0.35 }, label: 'dawn · spring' },
  'day-cloudy': { look: { theme: 'summer', season: 'summer', time: 'day', sunArc: 0.4, condition: 'cloudy', intensity: 0, cloudCover: 0.5, windKmh: 25 }, label: 'day · partly cloudy' },
  'dusk-fall': { look: { theme: 'fall', season: 'fall', time: 'dusk', twilight: 0.55, sunArc: 0.99, condition: 'clear', intensity: 0, cloudCover: 0.25 }, label: 'dusk · fall leaves' },
  'night-snow': { look: { theme: 'winter', condition: 'snow', intensity: 0.8, cloudCover: 0.9, windKmh: 10 }, label: 'night · snow' },
  'night-storm': { look: { condition: 'storm', intensity: 1, cloudCover: 1, windKmh: 45 }, label: 'night · thunderstorm' },
  'night-fog': { look: { theme: 'fall', season: 'fall', condition: 'fog', intensity: 0.8, cloudCover: 0.7 }, label: 'night · fog' },
  'day-haze': { look: { theme: 'summer', season: 'summer', time: 'day', sunArc: 0.6, condition: 'haze', intensity: 0.8, cloudCover: 0.1 }, label: 'day · smoke haze' },
  'summer-night': { look: { theme: 'summer', season: 'summer', condition: 'clear', intensity: 0, cloudCover: 0.05, windKmh: 5 }, label: 'summer night · fireworks' },
  'night-sleet': { look: { theme: 'winter', condition: 'sleet', intensity: 0.8, cloudCover: 0.95, windKmh: 30 }, label: 'night · sleet' },
}

const [name, colsArg, rowsArg, warmArg, framesArg, bandArg] = process.argv.slice(2)
const columns = Number(colsArg), rows = Number(rowsArg)
const scene = scenes[name!]!
const handle = makeHandle(process.env.HANDLE)
const city = new NeonCity(columns, handle.rows, { ...base, ...scene.look }, rows)
const cat = new BandCat()
const analyzer = bandArg === 'band' ? new SpectrumAnalyzer('readme', columns, cat) : undefined
for (let f = 0; f < Number(warmArg); f++) { clock += FRAME_MS; city.step(); analyzer?.step(true) }
const frames: Array<{ city: string; analyzer?: string }> = []
for (let f = 0; f < Number(framesArg); f++) {
  clock += FRAME_MS
  if (analyzer && f % 18 === 0) analyzer.hit()
  frames.push({ city: city.step(), analyzer: analyzer?.step(true) })
}
writeFileSync(`frames/${name}.json`, JSON.stringify({ columns, rows, handle: handle.text, label: scene.label, analyzerRows: 4, frames }))
