/**
 * Finds where the person is and what the sky is doing there, for environment.ts.
 *
 * Location:
 *   - automatic: IP geolocation (ipwho.is, falling back to ipapi.co). This reveals the
 *     public IP to that service; `/env location <city>` or `/env location off` avoids it.
 *   - by name: Open-Meteo's geocoding search (only the typed name is sent).
 *
 * Weather, from the first source that answers:
 *   1. The US National Weather Service (nws.ts): station observations with METAR detail,
 *      US coverage only.
 *   2. Open-Meteo (open-meteo.ts): worldwide model data.
 *
 * Everything is cached in the mod's store, shared across sessions, so many open
 * sessions do not multiply the requests: the place for a day, the weather for 15 minutes,
 * NWS grid metadata for a week. Coordinates are rounded to two decimals before they are
 * stored or sent onward. A failure keeps the last good reading.
 */
import {
  DEFAULT_OVERRIDES,
  isCondition,
  isTimeOfDay,
  resolveLook,
  type Conditions,
  type Look,
  type Overrides,
  type Place,
} from './environment'
import { cleanName, getJson, num, toPlace, type Io, type WeatherSource } from './net'
import { NwsSource } from './nws'
import { findPlace, OpenMeteoSource } from './open-meteo'
import { isSeasonChoice } from './seasons'

export { cleanName, type Io }

/** Store keys. `season` predates this file and keeps its name and shape. */
const KEY = { season: 'season', env: 'environment', cache: 'environmentCache' } as const

export type LocationSetting = 'auto' | 'off' | Place
type Cache = { place?: Place & { fetchedAt: number }; live?: Conditions & { latitude: number; longitude: number } }

const PLACE_TTL_MS = 24 * 3_600_000
export const WEATHER_TTL_MS = 15 * 60_000
/** Do not retry a failed lookup sooner than this. */
const RETRY_MS = 5 * 60_000

const isPlace = (v: unknown): v is Place => {
  const p = v as Partial<Place> | null
  return !!p && typeof p === 'object' && num(p.latitude, -90, 90) !== undefined && num(p.longitude, -180, 180) !== undefined
}

export class Forecast {
  private overrides: Overrides = { ...DEFAULT_OVERRIDES }
  private location: LocationSetting = 'auto'
  private cache: Cache = {}
  private isLoaded = false
  private inflight: Promise<void> | undefined
  private lastAttempt = 0
  /** Bumped whenever what the city should show changes, so the band can re-apply it. */
  revision = 0

  /** @param sources weather services, most detailed first */
  constructor(private readonly sources: readonly WeatherSource[] = [new NwsSource(), new OpenMeteoSource()]) {}

  /** Reads the settings and cache from the store; safe to call repeatedly. */
  async load(io: Io): Promise<void> {
    if (this.isLoaded) return
    this.isLoaded = true
    const season = await io.get(KEY.season)
    const env = ((await io.get(KEY.env)) ?? {}) as Record<string, unknown>
    const cache = ((await io.get(KEY.cache)) ?? {}) as Cache
    this.overrides = {
      season: isSeasonChoice(season) ? season : 'auto',
      time: isTimeOfDay(env.time) ? env.time : 'auto',
      weather: isCondition(env.weather) ? env.weather : 'auto',
    }
    this.location = env.location === 'off' ? 'off' : isPlace(env.location) ? env.location : 'auto'
    this.cache = {
      place: isPlace(cache.place) && typeof cache.place.fetchedAt === 'number' ? cache.place : undefined,
      live: cache.live && isCondition(cache.live.condition) && typeof cache.live.source === 'string' ? cache.live : undefined,
    }
    this.revision++
  }

  /** The place in use, if any. */
  get place(): Place | undefined {
    if (this.location === 'off') return undefined
    const p = this.location === 'auto' ? this.cache.place : this.location
    return p && { name: p.name, latitude: p.latitude, longitude: p.longitude }
  }

  /** The weather reading for the place in use, if it is recent enough to trust (2 hours). */
  get live(): Conditions | undefined {
    const live = this.cache.live
    const place = this.place
    if (!live || !place || live.latitude !== place.latitude || live.longitude !== place.longitude) return undefined
    return Date.now() - live.fetchedAt < 8 * WEATHER_TTL_MS ? live : undefined
  }

  get settings(): Readonly<Overrides & { location: LocationSetting }> {
    return { ...this.overrides, location: this.location }
  }

  look(now = new Date()): Look {
    return resolveLook(now, this.overrides, this.place, this.live)
  }

  /** Fetches whatever is stale. Concurrent calls share one run. */
  refresh(io: Io, force = false): Promise<void> {
    this.inflight ??= this.run(io, force).finally(() => (this.inflight = undefined))
    return this.inflight
  }

  private async run(io: Io, force: boolean): Promise<void> {
    if (this.location === 'off') return
    const now = Date.now()
    // Back off after any attempt; the TTL checks below skip what is still fresh.
    if (!force && now - this.lastAttempt < RETRY_MS) return
    this.lastAttempt = now

    if (this.location === 'auto' && (force || !this.cache.place || now - this.cache.place.fetchedAt > PLACE_TTL_MS)) {
      const found = await this.locateByIp(io)
      if (found) this.cache.place = { ...found, fetchedAt: now }
    }
    const place = this.place
    if (!place) return
    const live = this.cache.live
    const isSamePlace = live?.latitude === place.latitude && live.longitude === place.longitude
    if (!force && live && isSamePlace && now - live.fetchedAt < WEATHER_TTL_MS) return

    const reading = await this.fetchWeather(io, place)
    if (reading) this.cache.live = { ...reading, latitude: place.latitude, longitude: place.longitude }
    await io.set(KEY.cache, this.cache)
    this.revision++
  }

  private async locateByIp(io: Io): Promise<Place | undefined> {
    const sources: Array<[string, (j: Record<string, unknown>) => Place | undefined]> = [
      ['https://ipwho.is/?fields=success,city,country_code,latitude,longitude', j =>
        j.success === true ? toPlace(`${cleanName(j.city)}, ${cleanName(j.country_code)}`, j.latitude, j.longitude) : undefined],
      ['https://ipapi.co/json/', j => toPlace(`${cleanName(j.city)}, ${cleanName(j.country_code)}`, j.latitude, j.longitude)],
    ]
    for (const [url, read] of sources) {
      const { json } = await getJson(io, url)
      const place = json && read(json)
      if (place) return place
    }
    return undefined
  }

  /** The first source with an answer for the place. */
  private async fetchWeather(io: Io, place: Place): Promise<Conditions | undefined> {
    for (const source of this.sources) {
      try {
        const reading = await source.read(io, place)
        if (reading) return reading
      } catch {
        // A source that throws is skipped like one with no answer.
      }
    }
    return undefined
  }

  /** Looks a place up by name. Only the name is sent. */
  findPlace(io: Io, query: string): Promise<Place | undefined> {
    return findPlace(io, query)
  }

  /** Stores a choice and invalidates what depends on it. */
  async setOverride<K extends keyof Overrides>(io: Io, key: K, value: Overrides[K]): Promise<void> {
    this.overrides = { ...this.overrides, [key]: value }
    if (key === 'season') await io.set(KEY.season, value)
    else await this.saveEnv(io)
    this.revision++
  }

  async setLocation(io: Io, location: LocationSetting): Promise<void> {
    this.location = location
    await this.saveEnv(io)
    this.revision++
    if (location !== 'off') await this.refresh(io, true)
  }

  private saveEnv(io: Io): Promise<void> {
    return io.set(KEY.env, { time: this.overrides.time, weather: this.overrides.weather, location: this.location })
  }
}
