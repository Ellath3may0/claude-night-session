/**
 * Colors the city for the moment: the season's palette (seasons.ts) relit by the time
 * of day and dulled by the weather.
 *
 *   night  the season's own palette, unchanged (the original look)
 *   dawn   indigo overhead, rose low down, a peach horizon
 *   day    smog-blue with a magenta-tinged haze, still cyberpunk rather than postcard
 *   dusk   violet overhead, a burning orange-red horizon
 *
 * During dawn and dusk the sky blends night -> twilight -> day by the look's `twilight`
 * progress, so it never snaps. Cloud cover pulls the sky toward grey, storms darken it,
 * fog thickens the haze, smoke and dust turn it amber, and lying snow whitens roofs
 * and street.
 */
import type { Look } from './environment'
import { mix, PALETTES, type Palette } from './seasons'

type Sky = Pick<Palette, 'skyTop' | 'skyLow' | 'haze'>

const DAY: Sky = { skyTop: 0x2b5c95, skyLow: 0x7aa6cf, haze: 0xc4a3b8 }
const DAWN: Sky = { skyTop: 0x221d4a, skyLow: 0x9a4570, haze: 0xff9a5c }
const DUSK: Sky = { skyTop: 0x1a0b33, skyLow: 0x7a2360, haze: 0xff5e3a }

/** What cloud cover greys the sky toward, by light level. */
const OVERCAST = { night: 0x15151c, twilight: 0x4a3c4c, day: 0x8c929c } as const
const FOG = { night: 0x2a2a34, day: 0xb8bcc4 } as const
const SNOW_STREET: readonly [number, number] = [0xaebdd0, 0x6f7f96]
const SNOW_CAP = 0xe8f0ff

const blend = (a: Sky, b: Sky, t: number): Sky => ({
  skyTop: mix(a.skyTop, b.skyTop, t),
  skyLow: mix(a.skyLow, b.skyLow, t),
  haze: mix(a.haze, b.haze, t),
})

/** 0 = full night, 1 = full day: how lit the scene is. */
export const daylight = (look: Look): number =>
  look.time === 'day' ? 1 : look.time === 'night' ? 0 : look.twilight

/** The palette for a look. */
export const lookPalette = (look: Look): Palette => {
  const base = PALETTES[look.theme]
  // Keep a little of the season's tint in the day sky so seasons stay distinct.
  const day = blend(DAY, base, 0.15)
  let sky: Sky = base
  if (look.time === 'day') sky = day
  else if (look.time !== 'night') {
    const key = look.time === 'dawn' ? DAWN : DUSK
    const t = look.twilight
    sky = t < 0.5 ? blend(base, key, t * 2) : blend(key, day, (t - 0.5) * 2)
  }

  const light = daylight(look)
  const grey = light > 0.7 ? OVERCAST.day : light > 0.2 ? OVERCAST.twilight : OVERCAST.night
  const cloud = look.cloudCover * 0.55
  sky = { skyTop: mix(sky.skyTop, grey, cloud), skyLow: mix(sky.skyLow, grey, cloud), haze: mix(sky.haze, grey, cloud * 0.6) }
  if (look.condition === 'storm') sky = blend(sky, { skyTop: 0x05050a, skyLow: 0x14141e, haze: 0x2a2030 }, 0.45)
  if (look.condition === 'fog' || look.condition === 'drizzle') {
    const fog = mix(FOG.night, FOG.day, light)
    const k = look.intensity * (look.condition === 'fog' ? 0.6 : 0.25)
    sky = { skyTop: mix(sky.skyTop, fog, k * 0.5), skyLow: mix(sky.skyLow, fog, k), haze: mix(sky.haze, fog, k) }
  }

  if (look.condition === 'haze') {
    // Smoke, dust and haze: a sepia-amber smog, strongest low down.
    const smog = mix(0x3a2414, 0xc89a68, light)
    const k = look.intensity
    sky = { skyTop: mix(sky.skyTop, smog, k * 0.3), skyLow: mix(sky.skyLow, smog, k * 0.55), haze: mix(sky.haze, smog, k * 0.75) }
  }

  const isSnowing = look.condition === 'snow' || (look.condition === 'sleet' && look.intensity >= 0.7)
  let street = isSnowing ? SNOW_STREET : base.street
  // Daylight lifts the street out of black, unless it is already snow-white.
  if (!isSnowing && base.roofCap === undefined) street = [mix(street[0], 0x3a3a46, light * 0.5), mix(street[1], 0x2a2a34, light * 0.5)]

  return { ...base, ...sky, street, roofCap: isSnowing ? SNOW_CAP : base.roofCap }
}
