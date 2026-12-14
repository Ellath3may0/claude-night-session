/**
 * The US National Weather Service (api.weather.gov) as a weather source.
 *
 * Free and keyless, but it covers the US and its territories only and asks every client
 * to send a User-Agent naming the application. Elsewhere `/points` answers 404, which
 * is remembered for a week so the forecast goes straight to the next source.
 *
 * Flow, with what is cached where:
 *   1. GET /points/{lat},{lon}           -> grid, hourly forecast URL, stations URL,
 *                                           nearest city (cached in the store, 7 days)
 *   2. GET {observationStations}         -> the nearest station id (cached with 1)
 *   3. GET /stations/{id}/observations/latest
 *        the actual sky: METAR phenomena with intensity, cloud layers, wind, temperature
 *   4. GET {forecastHourly}              only when the observation is missing or stale
 *        (stations report hourly and sometimes go quiet): the current hour's forecast
 *
 * Reading the sky, most specific first: the observation's `presentWeather` phenomena
 * (rain, snow, freezing rain, ice pellets, hail, thunderstorms, fog, haze, smoke, dust,
 * each with light / moderate / heavy), then its icon code, then its text description.
 * Cloud cover comes from the reported cloud layers (FEW, SCT, BKN, OVC).
 */
import type { Condition, Conditions, Place } from './environment'
import { cleanName, cleanText, getJson, num, obj, type Io, type Json, type WeatherSource } from './net'

const API = 'https://api.weather.gov'
/**
 * NWS asks for an application name and, ideally, a contact. Kept generic on purpose:
 * add a contact here if api.weather.gov ever starts refusing requests.
 */
const HEADERS = { 'User-Agent': '(night-session-theme, claude-code-mod)', Accept: 'application/geo+json' }

const POINT_KEY = 'nwsPoint'
const POINT_TTL_MS = 7 * 86_400_000
/** An observation older than this is not the current sky. */
const OBSERVATION_MAX_AGE_MS = 90 * 60_000

type Point = {
  latitude: number
  longitude: number
  fetchedAt: number
  /** Outside NWS coverage: skip this source for these coordinates. */
  isOutside?: boolean
  stationId?: string
  hourlyUrl?: string
  city?: string
}

type Sky = { condition: Condition; intensity: number }

const INTENSITY = { light: 0.35, moderate: 0.65, heavy: 1 } as const

/** METAR cloud amounts to cover. */
const CLOUD_AMOUNT: Record<string, number> = { SKC: 0, CLR: 0, FEW: 0.2, SCT: 0.45, BKN: 0.75, OVC: 1, VV: 1 }

/**
 * NWS icon codes (the path segment in .../icons/land/day/<code>,<pop>) to a sky.
 * `wind` marks the windy variants, which lift the wind speed.
 */
const ICONS: Record<string, Sky & { cloud: number; wind?: true }> = {
  skc: { condition: 'clear', intensity: 0, cloud: 0 },
  few: { condition: 'clear', intensity: 0, cloud: 0.2 },
  sct: { condition: 'cloudy', intensity: 0, cloud: 0.45 },
  bkn: { condition: 'cloudy', intensity: 0, cloud: 0.75 },
  ovc: { condition: 'overcast', intensity: 0, cloud: 1 },
  wind_skc: { condition: 'clear', intensity: 0, cloud: 0, wind: true },
  wind_few: { condition: 'clear', intensity: 0, cloud: 0.2, wind: true },
  wind_sct: { condition: 'cloudy', intensity: 0, cloud: 0.45, wind: true },
  wind_bkn: { condition: 'cloudy', intensity: 0, cloud: 0.75, wind: true },
  wind_ovc: { condition: 'overcast', intensity: 0, cloud: 1, wind: true },
  snow: { condition: 'snow', intensity: 0.65, cloud: 0.95 },
  blizzard: { condition: 'snow', intensity: 1, cloud: 1, wind: true },
  rain_snow: { condition: 'sleet', intensity: 0.6, cloud: 0.95 },
  rain_sleet: { condition: 'sleet', intensity: 0.6, cloud: 0.95 },
  snow_sleet: { condition: 'sleet', intensity: 0.7, cloud: 0.95 },
  fzra: { condition: 'sleet', intensity: 0.6, cloud: 1 },
  rain_fzra: { condition: 'sleet', intensity: 0.6, cloud: 1 },
  snow_fzra: { condition: 'sleet', intensity: 0.7, cloud: 1 },
  sleet: { condition: 'sleet', intensity: 0.7, cloud: 1 },
  rain: { condition: 'rain', intensity: 0.65, cloud: 0.95 },
  rain_showers: { condition: 'rain', intensity: 0.5, cloud: 0.8 },
  rain_showers_hi: { condition: 'rain', intensity: 0.35, cloud: 0.6 },
  tsra: { condition: 'storm', intensity: 1, cloud: 1 },
  tsra_sct: { condition: 'storm', intensity: 0.8, cloud: 0.85 },
  tsra_hi: { condition: 'storm', intensity: 0.7, cloud: 0.7 },
  tornado: { condition: 'storm', intensity: 1, cloud: 1, wind: true },
  hurricane: { condition: 'storm', intensity: 1, cloud: 1, wind: true },
  tropical_storm: { condition: 'storm', intensity: 1, cloud: 1, wind: true },
  dust: { condition: 'haze', intensity: 0.7, cloud: 0.1 },
  smoke: { condition: 'haze', intensity: 0.75, cloud: 0.1 },
  haze: { condition: 'haze', intensity: 0.55, cloud: 0.1 },
  hot: { condition: 'clear', intensity: 0, cloud: 0 },
  cold: { condition: 'clear', intensity: 0, cloud: 0 },
  fog: { condition: 'fog', intensity: 0.7, cloud: 0.7 },
}

/** The first icon code in an NWS icon URL, e.g. "tsra_sct" from ".../night/tsra_sct,40/rain,60?size=medium". */
export const iconCode = (url: unknown): string | undefined =>
  typeof url === 'string' ? /\/(?:day|night)\/([a-z_]+)/.exec(url)?.[1] : undefined

/**
 * METAR phenomena (an observation's presentWeather) to a sky, the most severe winning.
 * Returns undefined when nothing is falling or obscuring.
 */
export const fromPhenomena = (present: unknown): Sky | undefined => {
  if (!Array.isArray(present)) return undefined
  let rank = 0
  let sky: Sky | undefined
  // Higher rank wins: thunder over ice over snow over rain over drizzle over fog over haze.
  const consider = (r: number, condition: Condition, intensity: number) => {
    if (r > rank) [rank, sky] = [r, { condition, intensity }]
  }
  const types = new Set<string>()
  for (const item of present) {
    const p = obj(item)
    const weather = typeof p?.weather === 'string' ? p.weather : undefined
    if (!weather) continue
    types.add(weather)
    const level = INTENSITY[(p?.intensity as keyof typeof INTENSITY) ?? 'moderate'] ?? INTENSITY.moderate
    const isFreezing = p?.modifier === 'freezing'
    switch (weather) {
      case 'thunderstorms':
      case 'squalls':
      case 'funnel_cloud':
        consider(8, 'storm', Math.max(0.7, level))
        break
      case 'hail':
      case 'ice_pellets':
      case 'snow_pellets':
        consider(7, 'sleet', level)
        break
      case 'snow':
      case 'snow_grains':
      case 'ice_crystals':
        consider(6, 'snow', level)
        break
      case 'rain':
        consider(isFreezing ? 7 : 5, isFreezing ? 'sleet' : 'rain', level)
        break
      case 'drizzle':
        consider(isFreezing ? 7 : 4, isFreezing ? 'sleet' : 'drizzle', level)
        break
      case 'fog':
      case 'fog_mist':
        consider(3, 'fog', weather === 'fog' ? 0.8 : 0.5)
        break
      case 'haze':
      case 'smoke':
      case 'dust':
      case 'sand':
      case 'dust_storm':
      case 'sand_storm':
      case 'volcanic_ash':
      case 'dust_whirls':
        consider(2, 'haze', weather.endsWith('storm') ? 1 : 0.6)
        break
    }
  }
  // Rain and snow together is a wintry mix.
  if (types.has('rain') && types.has('snow') && rank <= 6) sky = { condition: 'sleet', intensity: sky?.intensity ?? 0.6 }
  return sky
}

/** Keyword fallback over a text description ("Light Snow and Fog/Mist"). */
export const fromText = (text: string): Sky | undefined => {
  const t = text.toLowerCase()
  const level = t.includes('heavy') ? INTENSITY.heavy : t.includes('light') ? INTENSITY.light : INTENSITY.moderate
  if (/thunder|t-storm|tornado|hurricane|tropical storm/.test(t)) return { condition: 'storm', intensity: Math.max(0.7, level) }
  if (/freezing|sleet|ice pellets|hail|wintry mix|rain and snow|snow and rain/.test(t)) return { condition: 'sleet', intensity: level }
  if (/snow|flurries|blizzard/.test(t)) return { condition: 'snow', intensity: t.includes('blizzard') ? 1 : level }
  if (/drizzle/.test(t)) return { condition: 'drizzle', intensity: level }
  if (/rain|shower/.test(t)) return { condition: 'rain', intensity: level }
  if (/fog|mist/.test(t)) return { condition: 'fog', intensity: 0.6 }
  if (/haze|smoke|dust|ash/.test(t)) return { condition: 'haze', intensity: 0.6 }
  if (/overcast|^cloudy/.test(t)) return { condition: 'overcast', intensity: 0 }
  if (/cloudy|clouds/.test(t)) return { condition: 'cloudy', intensity: 0 }
  if (/clear|sunny|fair/.test(t)) return { condition: 'clear', intensity: 0 }
  return undefined
}

/** Cloud cover from METAR cloud layers: the thickest layer. */
export const coverFromLayers = (layers: unknown): number | undefined => {
  if (!Array.isArray(layers) || layers.length === 0) return undefined
  let cover = 0
  for (const layer of layers) {
    const amount = obj(layer)?.amount
    if (typeof amount === 'string' && amount in CLOUD_AMOUNT) cover = Math.max(cover, CLOUD_AMOUNT[amount]!)
  }
  return cover
}

/** A sky with no phenomena takes its condition from the cloud cover. */
const fromCover = (cover: number): Sky =>
  cover >= 0.9 ? { condition: 'overcast', intensity: 0 } : cover >= 0.3 ? { condition: 'cloudy', intensity: 0 } : { condition: 'clear', intensity: 0 }

/** An NWS quantity ({ unitCode, value }) in km/h. */
const speedKmh = (q: unknown): number | undefined => {
  const o = obj(q)
  const value = num(o?.value, 0, 500)
  if (value === undefined) return undefined
  const unit = String(o?.unitCode ?? '')
  return unit.includes('m_s-1') ? value * 3.6 : unit.includes('[mi_i]') || unit.includes('mph') ? value * 1.609 : value
}

/** An NWS quantity in °C. */
const tempC = (q: unknown): number | undefined => {
  const o = obj(q)
  const value = num(o?.value, -150, 200)
  if (value === undefined) return undefined
  return String(o?.unitCode ?? '').includes('degF') ? ((value - 32) * 5) / 9 : value
}

/** Reads a latest-observation feature's properties into Conditions. */
export const parseObservation = (props: Json, now = Date.now()): Conditions | undefined => {
  const at = Date.parse(String(props.timestamp ?? ''))
  if (!Number.isFinite(at) || now - at > OBSERVATION_MAX_AGE_MS) return undefined
  const icon = ICONS[iconCode(props.icon) ?? '']
  const cover = coverFromLayers(props.cloudLayers) ?? icon?.cloud
  const sky = fromPhenomena(props.presentWeather) ?? icon ?? fromText(cleanText(props.textDescription)) ?? (cover !== undefined ? fromCover(cover) : undefined)
  if (!sky) return undefined
  const wind = speedKmh(props.windSpeed) ?? 0
  return {
    condition: sky.condition,
    intensity: sky.intensity,
    cloudCover: cover ?? (sky.condition === 'clear' ? 0.05 : 0.9),
    // A gust-driven windy icon with a calm reading still leans the rain.
    windKmh: icon?.wind ? Math.max(wind, 40) : wind,
    temperatureC: tempC(props.temperature) ?? 0,
    fetchedAt: now,
    source: 'nws',
    summary: cleanText(props.textDescription) || undefined,
  }
}

/** Reads an hourly forecast period (the fallback when stations are quiet). */
export const parsePeriod = (period: Json, now = Date.now()): Conditions | undefined => {
  const icon = ICONS[iconCode(period.icon) ?? '']
  const text = cleanText(period.shortForecast)
  const sky = icon ?? fromText(text)
  if (!sky) return undefined
  // "10 mph" or "5 to 10 mph": take the upper figure.
  const mph = Number(/(\d+)\s*mph/.exec(String(period.windSpeed ?? ''))?.[1] ?? NaN)
  const t = num(period.temperature, -150, 200)
  const temperatureC = t === undefined ? 0 : period.temperatureUnit === 'F' ? ((t - 32) * 5) / 9 : t
  return {
    condition: sky.condition,
    intensity: sky.intensity,
    cloudCover: icon?.cloud ?? (sky.condition === 'clear' ? 0.05 : 0.9),
    windKmh: Number.isFinite(mph) ? mph * 1.609 : icon?.wind ? 40 : 10,
    temperatureC,
    fetchedAt: now,
    source: 'nws',
    summary: text || undefined,
  }
}

/** Station ids are 3 to 6 letters and digits; anything else is not put in a URL. */
const STATION = /^[A-Z0-9]{3,6}$/

/** Follows a URL a response handed back only if it stays on api.weather.gov. */
const isNwsUrl = (url: unknown): url is string => typeof url === 'string' && url.startsWith(`${API}/`)

export class NwsSource implements WeatherSource {
  readonly name = 'nws'

  async read(io: Io, place: Place): Promise<Conditions | undefined> {
    const point = await this.point(io, place)
    if (!point || point.isOutside) return undefined

    if (point.stationId) {
      const { json } = await getJson(io, `${API}/stations/${point.stationId}/observations/latest`, HEADERS)
      const props = obj(json?.properties)
      const reading = props && parseObservation(props)
      if (reading) return reading
    }
    if (point.hourlyUrl) {
      const { json } = await getJson(io, point.hourlyUrl, HEADERS)
      const periods = obj(json?.properties)?.periods
      const first = Array.isArray(periods) ? obj(periods[0]) : undefined
      if (first) return parsePeriod(first)
    }
    return undefined
  }

  /** The grid point for a place: from the store when fresh, else from /points. */
  private async point(io: Io, place: Place): Promise<Point | undefined> {
    const cached = obj(await io.get(POINT_KEY)) as Point | undefined
    if (
      cached &&
      cached.latitude === place.latitude &&
      cached.longitude === place.longitude &&
      Date.now() - cached.fetchedAt < POINT_TTL_MS
    ) {
      return cached
    }

    const { json, status } = await getJson(io, `${API}/points/${place.latitude},${place.longitude}`, HEADERS)
    const base = { latitude: place.latitude, longitude: place.longitude, fetchedAt: Date.now() }
    if (status === 404) {
      await io.set(POINT_KEY, { ...base, isOutside: true })
      return { ...base, isOutside: true }
    }
    const props = obj(json?.properties)
    if (!props) return undefined // a network failure: try again next refresh

    const relative = obj(obj(props.relativeLocation)?.properties)
    const city = [cleanName(relative?.city), cleanName(relative?.state)].filter(Boolean).join(', ') || undefined
    const point: Point = { ...base, city, hourlyUrl: isNwsUrl(props.forecastHourly) ? props.forecastHourly : undefined }

    if (isNwsUrl(props.observationStations)) {
      const { json: stations } = await getJson(io, props.observationStations, HEADERS)
      const features = stations?.features
      const id = Array.isArray(features) ? obj(obj(features[0])?.properties)?.stationIdentifier : undefined
      if (typeof id === 'string' && STATION.test(id)) point.stationId = id
    }
    await io.set(POINT_KEY, point)
    return point
  }
}
