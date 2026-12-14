/**
 * The banner's environment: time of day, weather, season and place, resolved into one
 * `Look` that neon-city.ts paints.
 *
 * Pure logic only (no I/O), so every piece is testable on its own:
 *
 *   - Solar position: sunrise and sunset from the sunrise equation (accurate to a few
 *     minutes), which splits the day into dawn, day, dusk and night, with a progress
 *     value through each twilight so the sky blends instead of snapping.
 *   - Moon phase: days since a known new moon, modulo the synodic month.
 *   - WMO weather codes (what Open-Meteo reports) mapped to a `Condition` and intensity;
 *     the National Weather Service's own mapping is in nws.ts.
 *   - Season by date and hemisphere (a southern latitude shifts it six months).
 *
 * Fetching the place and the weather lives in forecast.ts; this file never touches the
 * network.
 */
import { resolveTheme, seasonForDate, type Season, type SeasonChoice, type Theme } from './seasons'

export type TimeOfDay = 'dawn' | 'day' | 'dusk' | 'night'
export const TIMES: readonly TimeOfDay[] = ['dawn', 'day', 'dusk', 'night']

/**
 * What the sky is doing. `haze` covers haze, smoke, dust and ash; `sleet` covers ice
 * pellets, freezing rain, hail and rain-snow mixes.
 */
export type Condition = 'clear' | 'cloudy' | 'overcast' | 'haze' | 'fog' | 'drizzle' | 'rain' | 'sleet' | 'snow' | 'storm'
export const CONDITIONS: readonly Condition[] = ['clear', 'cloudy', 'overcast', 'haze', 'fog', 'drizzle', 'rain', 'sleet', 'snow', 'storm']

export const isTimeOfDay = (v: unknown): v is TimeOfDay => typeof v === 'string' && (TIMES as readonly string[]).includes(v)
export const isCondition = (v: unknown): v is Condition => typeof v === 'string' && (CONDITIONS as readonly string[]).includes(v)

/** A place on Earth, coordinates rounded to two decimals (about a kilometre) for privacy. */
export type Place = { name: string; latitude: number; longitude: number }

/** Live weather as last fetched. */
export type Conditions = {
  condition: Condition
  /** 0..1: how heavy the precipitation is, or how thick the fog. */
  intensity: number
  /** 0..1 */
  cloudCover: number
  windKmh: number
  temperatureC: number
  fetchedAt: number
  /** Which service reported it. */
  source: 'nws' | 'open-meteo'
  /** The service's own words, where it gives them ("Light Rain and Fog/Mist"). */
  summary?: string
}

/** Everything the city's painters need to know about the moment. */
export type Look = {
  /** Palette: a season, or the original classic look. */
  theme: Theme
  season: Season
  time: TimeOfDay
  /** 0..1 progress through dawn or dusk (0 = the darker end); 0 for day and night. */
  twilight: number
  /** The sun's path: 0 at sunrise, 1 at sunset; outside 0..1 when it is down. */
  sunArc: number
  /** 0 = new moon, 0.5 = full. */
  moonPhase: number
  condition: Condition
  intensity: number
  cloudCover: number
  windKmh: number
}

/** Half of each twilight window, either side of sunrise or sunset. */
export const TWILIGHT_MS = 40 * 60 * 1000

const RAD = Math.PI / 180
const DAY_MS = 86_400_000
const J2000 = 2451545
const toJulian = (ms: number) => ms / DAY_MS + 2440587.5
const fromJulian = (jd: number) => (jd - 2440587.5) * DAY_MS

export type SunTimes =
  | { kind: 'normal'; rise: number; set: number }
  | { kind: 'polar-day' }
  | { kind: 'polar-night' }

/**
 * Sunrise and sunset (ms since epoch) for the solar day nearest `now`, by the sunrise
 * equation. Longitude is east-positive.
 */
export const sunTimes = (now: number, latitude: number, longitude: number): SunTimes => {
  const base = Math.round(toJulian(now) - J2000 + longitude / 360)
  let best: { transit: number; declination: number } | undefined
  // The transit nearest now picks the right day whatever the timezone.
  for (const n of [base - 1, base, base + 1]) {
    const jStar = n - longitude / 360
    const m = (357.5291 + 0.98560028 * jStar) % 360
    const c = 1.9148 * Math.sin(m * RAD) + 0.02 * Math.sin(2 * m * RAD) + 0.0003 * Math.sin(3 * m * RAD)
    const lambda = (m + c + 180 + 102.9372) % 360
    const transit = J2000 + jStar + 0.0053 * Math.sin(m * RAD) - 0.0069 * Math.sin(2 * lambda * RAD)
    const declination = Math.asin(Math.sin(lambda * RAD) * Math.sin(23.4397 * RAD))
    if (!best || Math.abs(fromJulian(transit) - now) < Math.abs(fromJulian(best.transit) - now)) best = { transit, declination }
  }
  const { transit, declination } = best!
  const phi = latitude * RAD
  const cosOmega = (Math.sin(-0.833 * RAD) - Math.sin(phi) * Math.sin(declination)) / (Math.cos(phi) * Math.cos(declination))
  if (cosOmega < -1) return { kind: 'polar-day' }
  if (cosOmega > 1) return { kind: 'polar-night' }
  const halfDay = Math.acos(cosOmega) / RAD / 360
  return { kind: 'normal', rise: fromJulian(transit - halfDay), set: fromJulian(transit + halfDay) }
}

/** Where the sun is in the day, as the city reads it. */
export const timeOfDay = (now: number, sun: SunTimes): { time: TimeOfDay; twilight: number; sunArc: number } => {
  if (sun.kind === 'polar-day') return { time: 'day', twilight: 0, sunArc: 0.5 }
  if (sun.kind === 'polar-night') return { time: 'night', twilight: 0, sunArc: -1 }
  const sunArc = (now - sun.rise) / (sun.set - sun.rise)
  const window = (edge: number) => (now - (edge - TWILIGHT_MS)) / (2 * TWILIGHT_MS)
  const dawn = window(sun.rise)
  if (dawn >= 0 && dawn <= 1) return { time: 'dawn', twilight: dawn, sunArc }
  const dusk = window(sun.set)
  // Dusk runs light to dark, so its progress counts down to keep "0 = darker end".
  if (dusk >= 0 && dusk <= 1) return { time: 'dusk', twilight: 1 - dusk, sunArc }
  return { time: now > sun.rise && now < sun.set ? 'day' : 'night', twilight: 0, sunArc }
}

/** A known new moon: 2000-01-06 18:14 UTC. */
const NEW_MOON_MS = 947_182_440_000
const SYNODIC_DAYS = 29.530588853

/** 0 = new moon, 0.5 = full, back toward 1. */
export const moonPhase = (now: number): number => {
  const age = ((now - NEW_MOON_MS) / DAY_MS) % SYNODIC_DAYS
  return (age < 0 ? age + SYNODIC_DAYS : age) / SYNODIC_DAYS
}

/** The season at a place: the calendar's, flipped six months south of the equator. */
export const seasonAt = (date: Date, latitude: number | undefined): Season => {
  if (latitude === undefined || latitude >= 0) return seasonForDate(date)
  const shifted = new Date(date)
  shifted.setMonth(date.getMonth() + 6)
  return seasonForDate(shifted)
}

/** WMO weather interpretation codes (as Open-Meteo reports them) to a condition and intensity. */
export const fromWmo = (code: number, cloudCover: number): { condition: Condition; intensity: number } => {
  const scale: Record<number, number> = {
    45: 0.6, 48: 0.8,
    51: 0.3, 53: 0.5, 55: 0.8, 56: 0.4, 57: 0.7,
    61: 0.4, 63: 0.7, 65: 1, 66: 0.5, 67: 0.9, 80: 0.5, 81: 0.8, 82: 1,
    71: 0.4, 73: 0.7, 75: 1, 77: 0.3, 85: 0.6, 86: 1,
    95: 0.9, 96: 1, 99: 1,
  }
  const intensity = scale[code] ?? 0
  if (code === 45 || code === 48) return { condition: 'fog', intensity }
  // Freezing drizzle and freezing rain come down as sleet.
  if (code === 56 || code === 57 || code === 66 || code === 67) return { condition: 'sleet', intensity }
  if (code >= 51 && code <= 55) return { condition: 'drizzle', intensity }
  if ((code >= 61 && code <= 65) || (code >= 80 && code <= 82)) return { condition: 'rain', intensity }
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return { condition: 'snow', intensity }
  if (code >= 95) return { condition: 'storm', intensity }
  if (code === 3 || cloudCover >= 0.85) return { condition: 'overcast', intensity: 0 }
  if (code === 1 || code === 2 || cloudCover >= 0.3) return { condition: 'cloudy', intensity: 0 }
  return { condition: 'clear', intensity: 0 }
}

/** Typical cloud cover for a condition, when it was picked by hand rather than fetched. */
const CLOUD_FOR: Record<Condition, number> = {
  clear: 0.05, cloudy: 0.5, overcast: 0.95, haze: 0.2, fog: 0.7, drizzle: 0.85, rain: 0.95, sleet: 0.95, snow: 0.9, storm: 1,
}
const INTENSITY_FOR: Record<Condition, number> = {
  clear: 0, cloudy: 0, overcast: 0, haze: 0.6, fog: 0.7, drizzle: 0.5, rain: 0.7, sleet: 0.7, snow: 0.7, storm: 1,
}

/**
 * The weather each theme wore before live weather existed, used when there is no live
 * reading (offline, or location off). Keeps the original seasonal looks intact.
 */
const THEME_WEATHER: Record<Theme, Condition> = {
  classic: 'rain', winter: 'snow', spring: 'drizzle', summer: 'clear', fall: 'clear',
}

/** How the person has set each part: 'auto' or a fixed value. */
export type Overrides = {
  season: SeasonChoice
  time: TimeOfDay | 'auto'
  weather: Condition | 'auto'
}

export const DEFAULT_OVERRIDES: Overrides = { season: 'auto', time: 'auto', weather: 'auto' }

/**
 * Resolves the moment into a Look.
 *
 * @param now the time to resolve for
 * @param overrides the person's fixed choices
 * @param place where they are, if known; otherwise the sun is placed from the
 *   timezone's offset at a mid-northern latitude
 * @param live the last weather reading, if any
 */
export const resolveLook = (now: Date, overrides: Overrides, place?: Place, live?: Conditions): Look => {
  const ms = now.getTime()
  const latitude = place?.latitude ?? 40
  // Without a place, the timezone puts the sun at about the right hour.
  const longitude = place?.longitude ?? -now.getTimezoneOffset() / 4
  const season = seasonAt(now, place?.latitude)
  const theme = overrides.season === 'auto' ? season : resolveTheme(overrides.season, now)

  const sun = timeOfDay(ms, sunTimes(ms, latitude, longitude))
  const time = overrides.time === 'auto' ? sun.time : overrides.time
  // A fixed time takes a representative moment of it rather than the clock's.
  const fixed: Record<TimeOfDay, { twilight: number; sunArc: number }> = {
    dawn: { twilight: 0.55, sunArc: 0 },
    day: { twilight: 0, sunArc: 0.35 },
    dusk: { twilight: 0.55, sunArc: 1 },
    night: { twilight: 0, sunArc: -1 },
  }
  const { twilight, sunArc } = overrides.time === 'auto' ? sun : fixed[time]

  let weather: Pick<Look, 'condition' | 'intensity' | 'cloudCover' | 'windKmh'>
  if (overrides.weather !== 'auto') {
    const c = overrides.weather
    weather = { condition: c, intensity: INTENSITY_FOR[c], cloudCover: CLOUD_FOR[c], windKmh: live?.windKmh ?? 12 }
  } else if (live) {
    weather = live
  } else {
    const c = THEME_WEATHER[theme]
    weather = { condition: c, intensity: INTENSITY_FOR[c], cloudCover: c === 'clear' ? 0.05 : CLOUD_FOR[c], windKmh: 12 }
  }

  return { theme, season, time, twilight, sunArc, moonPhase: moonPhase(ms), ...weather }
}

/** What forces the weather layers to be rebuilt (rather than just recolored). */
export const weatherKey = (look: Look): string =>
  [look.theme, look.time, look.condition, Math.round(look.intensity * 4), Math.round(look.cloudCover * 4), Math.round(Math.min(look.windKmh, 60) / 15)].join('|')

/** A short human line: "dusk · rain 7°C · Melbourne · winter". */
export const describe = (look: Look, place?: Place, live?: Conditions): string => {
  const isLive = live !== undefined && look.condition === live.condition
  const words = isLive && live.summary ? live.summary.toLowerCase() : look.condition
  const weather = words + (isLive ? ` ${Math.round(live.temperatureC)}°C` : '')
  return [look.time, weather, place?.name, look.theme === look.season ? look.season : `${look.theme} look`].filter(Boolean).join(' · ')
}
