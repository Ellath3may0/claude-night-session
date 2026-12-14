/**
 * Open-Meteo (api.open-meteo.com) as a weather source: worldwide, free, keyless. The
 * fallback wherever the National Weather Service (nws.ts) has no coverage or is down.
 * Also does place-name search for `/env location <city>`.
 */
import { fromWmo, type Conditions, type Place } from './environment'
import { cleanName, getJson, num, obj, toPlace, type Io, type WeatherSource } from './net'

export class OpenMeteoSource implements WeatherSource {
  readonly name = 'open-meteo'

  async read(io: Io, place: Place): Promise<Conditions | undefined> {
    const url =
      'https://api.open-meteo.com/v1/forecast' +
      `?latitude=${place.latitude}&longitude=${place.longitude}` +
      '&current=weather_code,cloud_cover,wind_speed_10m,temperature_2m&wind_speed_unit=kmh'
    const current = obj((await getJson(io, url)).json?.current)
    const code = num(current?.weather_code, 0, 99)
    if (!current || code === undefined) return undefined
    const cloudCover = (num(current.cloud_cover, 0, 100) ?? 0) / 100
    return {
      ...fromWmo(code, cloudCover),
      cloudCover,
      windKmh: num(current.wind_speed_10m, 0, 500) ?? 0,
      temperatureC: num(current.temperature_2m, -100, 70) ?? 0,
      fetchedAt: Date.now(),
      source: 'open-meteo',
    }
  }
}

/** Looks a place up by name. Only the name is sent. */
export const findPlace = async (io: Io, query: string): Promise<Place | undefined> => {
  const name = cleanName(query)
  if (name === '') return undefined
  const { json } = await getJson(io, `https://geocoding-api.open-meteo.com/v1/search?count=1&language=en&format=json&name=${encodeURIComponent(name)}`)
  const results = json?.results
  const hit = Array.isArray(results) ? obj(results[0]) : undefined
  if (!hit) return undefined
  const label = [hit.name, hit.admin1, hit.country_code].map(cleanName).filter(Boolean).join(', ')
  return toPlace(label, hit.latitude, hit.longitude)
}
