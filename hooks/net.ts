/**
 * Network and parsing helpers shared by the forecast and its weather sources.
 *
 * Everything that comes back from a service is untrusted: parsed in a try, checked
 * field by field, numbers bounded, names stripped to printable characters. URLs a
 * response hands back are followed only when they point at the service that sent them.
 */
import type { Conditions, Place } from './environment'

/** The network and store the forecast needs: the slice of `$` it touches. */
export interface Io {
  fetch(url: string, headers?: Record<string, string>): Promise<{ ok: boolean; status?: number; text: string }>
  get(key: string): Promise<unknown>
  set(key: string, value: unknown): Promise<void>
}

/** A weather service. Sources are tried in order; the first answer wins. */
export interface WeatherSource {
  readonly name: string
  /** Current conditions at the place, or undefined where the source has none. */
  read(io: Io, place: Place): Promise<Conditions | undefined>
}

export type Json = Record<string, unknown>

export const round2 = (n: number) => Math.round(n * 100) / 100

/** A finite number within bounds, or undefined. */
export const num = (v: unknown, min: number, max: number): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : undefined

/** A nested object, or undefined. */
export const obj = (v: unknown): Json | undefined => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : undefined)

/** Printable place names only: letters, digits, spaces and light punctuation. */
export const cleanName = (v: unknown): string =>
  typeof v === 'string' ? v.replace(/[^\p{L}\p{N} ,.'()-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 48) : ''

/** Free text for display (a forecast summary): printable, short. */
export const cleanText = (v: unknown): string =>
  typeof v === 'string' ? v.replace(/[^\p{L}\p{N} ,.'()/&+-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 60) : ''

export const toPlace = (name: unknown, lat: unknown, lon: unknown): Place | undefined => {
  const latitude = num(lat, -90, 90)
  const longitude = num(lon, -180, 180)
  if (latitude === undefined || longitude === undefined) return undefined
  return { name: cleanName(name), latitude: round2(latitude), longitude: round2(longitude) }
}

export type JsonResult = { json?: Json; status?: number }

/** GETs a URL and parses its JSON body; never throws. */
export const getJson = async (io: Io, url: string, headers?: Record<string, string>): Promise<JsonResult> => {
  try {
    const res = await io.fetch(url, headers)
    if (!res.ok) return { status: res.status }
    return { json: obj(JSON.parse(res.text)), status: res.status }
  } catch {
    return {}
  }
}
