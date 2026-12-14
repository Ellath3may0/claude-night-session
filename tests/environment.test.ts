/**
 * The environment's pure logic: the sun, the moon, weather codes, seasons, the
 * resolved look, the forecast's parsing, and that every look paints without throwing.
 */
import { expect, test } from 'claude-code/testing'

import {
  DEFAULT_OVERRIDES, fromWmo, moonPhase, resolveLook, seasonAt, sunTimes, timeOfDay, weatherKey,
  CONDITIONS, TIMES, type Look,
} from '../hooks/environment'
import { cleanName, Forecast, type Io } from '../hooks/forecast'
import { NeonCity } from '../hooks/neon-city'
import { fromPhenomena, fromText, iconCode, parseObservation, parsePeriod } from '../hooks/nws'

const HOUR = 3_600_000

test('London sunrise and sunset in mid-December land at the right hours (UTC)', async () => {
  const noon = Date.UTC(2026, 11, 14, 12)
  const sun = sunTimes(noon, 51.51, -0.13)
  expect(sun.kind).toBe('normal')
  if (sun.kind !== 'normal') return
  // Published: sunrise about 08:03, sunset about 15:51.
  expect(Math.abs(sun.rise - Date.UTC(2026, 11, 14, 8, 3))).toBeLessThan(10 * 60_000)
  expect(Math.abs(sun.set - Date.UTC(2026, 11, 14, 15, 51))).toBeLessThan(10 * 60_000)
})

test('Melbourne in December: long summer days, southern hemisphere season', async () => {
  const noonLocal = Date.UTC(2026, 11, 14, 2) // 13:00 AEDT
  const sun = sunTimes(noonLocal, -37.81, 144.96)
  expect(sun.kind).toBe('normal')
  if (sun.kind === 'normal') expect((sun.set - sun.rise) / HOUR).toBeGreaterThan(14)
  expect(seasonAt(new Date(2026, 11, 14), -37.81)).toBe('summer')
  expect(seasonAt(new Date(2026, 11, 14), 51.5)).toBe('winter')
})

test('polar night and polar day', async () => {
  expect(sunTimes(Date.UTC(2026, 11, 21, 12), 78.2, 15.6).kind).toBe('polar-night')
  expect(sunTimes(Date.UTC(2026, 5, 21, 12), 78.2, 15.6).kind).toBe('polar-day')
})

test('time of day splits around sunrise and sunset', async () => {
  const sun = { kind: 'normal' as const, rise: 6 * HOUR, set: 18 * HOUR }
  expect(timeOfDay(3 * HOUR, sun).time).toBe('night')
  expect(timeOfDay(6 * HOUR, sun).time).toBe('dawn')
  expect(timeOfDay(12 * HOUR, sun).time).toBe('day')
  expect(timeOfDay(18 * HOUR, sun).time).toBe('dusk')
  expect(timeOfDay(22 * HOUR, sun).time).toBe('night')
  // Twilight counts from the dark end at both ends of the day.
  expect(timeOfDay(6 * HOUR - 30 * 60_000, sun).twilight).toBeLessThan(0.3)
  expect(timeOfDay(18 * HOUR + 30 * 60_000, sun).twilight).toBeLessThan(0.3)
})

test('moon phase: a known full moon reads near 0.5', async () => {
  // Full moon 2026-12-24 01:28 UTC.
  expect(Math.abs(moonPhase(Date.UTC(2026, 11, 24, 1, 28)) - 0.5)).toBeLessThan(0.03)
})

test('WMO codes map to conditions', async () => {
  expect(fromWmo(0, 0).condition).toBe('clear')
  expect(fromWmo(2, 0.4).condition).toBe('cloudy')
  expect(fromWmo(3, 1).condition).toBe('overcast')
  expect(fromWmo(45, 1).condition).toBe('fog')
  expect(fromWmo(53, 1).condition).toBe('drizzle')
  expect(fromWmo(65, 1)).toEqual({ condition: 'rain', intensity: 1 })
  expect(fromWmo(73, 1).condition).toBe('snow')
  expect(fromWmo(95, 1).condition).toBe('storm')
})

test('without live weather each theme keeps its original look', async () => {
  const date = new Date(2026, 11, 14, 22)
  expect(resolveLook(date, { ...DEFAULT_OVERRIDES, season: 'winter' }).condition).toBe('snow')
  expect(resolveLook(date, { ...DEFAULT_OVERRIDES, season: 'classic' }).condition).toBe('rain')
  expect(resolveLook(date, { ...DEFAULT_OVERRIDES, season: 'summer' }).condition).toBe('clear')
})

test('pinned time and weather win over the clock and live data', async () => {
  const live = { condition: 'clear' as const, intensity: 0, cloudCover: 0, windKmh: 5, temperatureC: 20, fetchedAt: Date.now(), source: 'open-meteo' as const }
  const look = resolveLook(new Date(2026, 11, 14, 3), { season: 'auto', time: 'day', weather: 'storm' }, undefined, live)
  expect(look.time).toBe('day')
  expect(look.condition).toBe('storm')
})

test('place names are cleaned of control and markup characters', async () => {
  expect(cleanName('Melb\u001b[31mourne<script>')).toBe('Melb31mournescript')
  expect(cleanName(42)).toBe('')
  expect(cleanName('x'.repeat(100)).length).toBe(48)
})

test('the forecast reads IP location and weather, rounding coordinates', async () => {
  const urls: string[] = []
  const store = new Map<string, unknown>()
  const io: Io = {
    fetch: async url => {
      urls.push(url)
      if (url.includes('ipwho.is')) return { ok: true, text: JSON.stringify({ success: true, city: 'Melbourne', country_code: 'AU', latitude: -37.81361, longitude: 144.96332 }) }
      if (url.includes('open-meteo')) return { ok: true, text: JSON.stringify({ current: { weather_code: 63, cloud_cover: 100, wind_speed_10m: 20, temperature_2m: 14.2 } }) }
      return { ok: false, status: 404, text: '' }
    },
    get: async key => store.get(key),
    set: async (key, value) => void store.set(key, value),
  }
  const forecast = new Forecast()
  await forecast.load(io)
  await forecast.refresh(io)
  expect(forecast.place).toEqual({ name: 'Melbourne, AU', latitude: -37.81, longitude: 144.96 })
  expect(forecast.live?.condition).toBe('rain')
  expect(forecast.live?.source).toBe('open-meteo')
  expect(urls.some(u => u.includes('latitude=-37.81&longitude=144.96'))).toBe(true)
  // A second refresh inside the backoff fetches nothing.
  const count = urls.length
  await forecast.refresh(io)
  expect(urls.length).toBe(count)
})

test('a failing network leaves the seasonal fallback in place', async () => {
  const io: Io = { fetch: async () => { throw new Error('offline') }, get: async () => undefined, set: async () => {} }
  const forecast = new Forecast()
  await forecast.load(io)
  await forecast.refresh(io)
  expect(forecast.live).toBe(undefined)
  expect(CONDITIONS).toContain(forecast.look().condition)
})

test('every time of day, condition and theme paints a city', async () => {
  const logo = ['ab', 'cd']
  const paint = (look: Look) => {
    const city = new NeonCity(60, logo, look, 10)
    for (let f = 0; f < 3; f++) city.step()
    expect(city.key).toBe(weatherKey(look))
  }
  const base: Look = { theme: 'classic', season: 'winter', time: 'night', twilight: 0.5, sunArc: -1, moonPhase: 0.3, condition: 'clear', intensity: 0.8, cloudCover: 0.6, windKmh: 30 }
  for (const time of TIMES) for (const condition of CONDITIONS) paint({ ...base, time, condition, sunArc: time === 'night' ? -1 : 0.5 })
  for (const theme of ['summer', 'winter', 'spring', 'fall'] as const) paint({ ...base, theme })
})

test('NWS phenomena: the most severe wins, with intensity', async () => {
  expect(fromPhenomena([{ intensity: 'light', weather: 'rain' }, { intensity: null, weather: 'fog_mist' }])).toEqual({ condition: 'rain', intensity: 0.35 })
  expect(fromPhenomena([{ intensity: 'heavy', weather: 'snow' }])).toEqual({ condition: 'snow', intensity: 1 })
  expect(fromPhenomena([{ intensity: null, weather: 'rain', modifier: 'freezing' }])?.condition).toBe('sleet')
  expect(fromPhenomena([{ weather: 'rain' }, { weather: 'snow' }])?.condition).toBe('sleet')
  expect(fromPhenomena([{ weather: 'rain' }, { weather: 'thunderstorms' }])?.condition).toBe('storm')
  expect(fromPhenomena([{ weather: 'smoke' }])?.condition).toBe('haze')
  expect(fromPhenomena([])).toBe(undefined)
})

test('NWS icon codes and text descriptions', async () => {
  expect(iconCode('https://api.weather.gov/icons/land/night/tsra_sct,40/rain,60?size=medium')).toBe('tsra_sct')
  expect(fromText('Light Snow and Fog/Mist')?.condition).toBe('snow')
  expect(fromText('Freezing Rain')?.condition).toBe('sleet')
  expect(fromText('Mostly Cloudy')?.condition).toBe('cloudy')
  expect(fromText('Smoke')?.condition).toBe('haze')
})

test('NWS observation: phenomena, cloud layers, wind in km/h, stale ones refused', async () => {
  const now = Date.parse('2026-12-14T20:00:00Z')
  const obs = {
    timestamp: '2026-12-14T19:51:00+00:00',
    textDescription: 'Light Rain',
    icon: 'https://api.weather.gov/icons/land/night/rain?size=medium',
    presentWeather: [{ intensity: 'light', modifier: null, weather: 'rain', rawString: '-RA' }],
    cloudLayers: [{ base: { value: 600 }, amount: 'BKN' }, { base: { value: 1200 }, amount: 'OVC' }],
    windSpeed: { unitCode: 'wmoUnit:km_h-1', value: 22.3 },
    temperature: { unitCode: 'wmoUnit:degC', value: 7.2 },
  }
  const r = parseObservation(obs, now)
  expect(r?.condition).toBe('rain')
  expect(r?.cloudCover).toBe(1)
  expect(r?.windKmh).toBe(22.3)
  expect(r?.summary).toBe('Light Rain')
  expect(parseObservation({ ...obs, timestamp: '2026-12-14T15:00:00+00:00' }, now)).toBe(undefined)
  // No phenomena: the cloud layers decide.
  expect(parseObservation({ ...obs, presentWeather: [], icon: null, textDescription: '' }, now)?.condition).toBe('overcast')
})

test('NWS hourly period: icon, mph and Fahrenheit converted', async () => {
  const r = parsePeriod({ icon: 'https://api.weather.gov/icons/land/day/snow,80?size=small', shortForecast: 'Snow Showers', windSpeed: '10 to 15 mph', temperature: 32, temperatureUnit: 'F' })
  expect(r?.condition).toBe('snow')
  expect(Math.round(r?.temperatureC ?? 99)).toBe(0)
  expect(Math.round(r?.windKmh ?? 0)).toBe(24)
})

test('NWS first in the US: points, station, observation; cached grid on the next read', async () => {
  const urls: string[] = []
  const store = new Map<string, unknown>()
  const ts = new Date(Date.now() - 10 * 60_000).toISOString()
  const routes: Record<string, unknown> = {
    'https://api.weather.gov/points/47.61,-122.33': { properties: {
      forecastHourly: 'https://api.weather.gov/gridpoints/SEW/125,68/forecast/hourly',
      observationStations: 'https://api.weather.gov/gridpoints/SEW/125,68/stations',
      relativeLocation: { properties: { city: 'Seattle', state: 'WA' } },
    } },
    'https://api.weather.gov/gridpoints/SEW/125,68/stations': { features: [{ properties: { stationIdentifier: 'KSEA' } }] },
    'https://api.weather.gov/stations/KSEA/observations/latest': { properties: {
      timestamp: ts, textDescription: 'Fog/Mist', presentWeather: [{ weather: 'fog_mist' }], cloudLayers: [{ amount: 'OVC' }],
      windSpeed: { unitCode: 'wmoUnit:km_h-1', value: 5 }, temperature: { unitCode: 'wmoUnit:degC', value: 6 },
    } },
  }
  const io: Io = {
    fetch: async (url, headers) => {
      urls.push(url)
      if (url.includes('api.weather.gov')) expect(headers?.['User-Agent']).toBeTruthy()
      const body = routes[url]
      return body ? { ok: true, status: 200, text: JSON.stringify(body) } : { ok: false, status: 404, text: '' }
    },
    get: async key => store.get(key),
    set: async (key, value) => void store.set(key, value),
  }
  const forecast = new Forecast()
  await forecast.load(io)
  await forecast.setLocation(io, { name: 'Seattle, WA', latitude: 47.61, longitude: -122.33 })
  expect(forecast.live?.source).toBe('nws')
  expect(forecast.live?.condition).toBe('fog')
  expect(urls.some(u => u.includes('open-meteo'))).toBe(false)
  // A forced refresh reuses the cached grid: only the observation is fetched again.
  urls.length = 0
  await forecast.refresh(io, true)
  expect(urls).toEqual(['https://api.weather.gov/stations/KSEA/observations/latest'])
})

test('outside NWS coverage: remembered, and Open-Meteo answers', async () => {
  const urls: string[] = []
  const store = new Map<string, unknown>()
  const io: Io = {
    fetch: async url => {
      urls.push(url)
      if (url.includes('open-meteo')) return { ok: true, status: 200, text: JSON.stringify({ current: { weather_code: 0, cloud_cover: 5, wind_speed_10m: 3, temperature_2m: 25 } }) }
      return { ok: false, status: 404, text: '' }
    },
    get: async key => store.get(key),
    set: async (key, value) => void store.set(key, value),
  }
  const forecast = new Forecast()
  await forecast.load(io)
  await forecast.setLocation(io, { name: 'Melbourne', latitude: -37.81, longitude: 144.96 })
  expect(forecast.live?.source).toBe('open-meteo')
  urls.length = 0
  await forecast.refresh(io, true)
  expect(urls.some(u => u.includes('weather.gov'))).toBe(false)
})
