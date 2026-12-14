/**
 * Night Session, terminal half: a purple spectrum analyzer above the prompt, a cat in
 * headphones on the meter bridge (cat.ts: moods, reactions, notes over the bars; the
 * `showCat` option turns it off), and a glitching neon boot banner (the person's
 * handle, from the `handle` option: handle.ts) on a holo-billboard over an animated neon megacity (neon-city.ts) until the
 * first prompt; the plain glitch logo stands in where the city has no room.
 *
 * The Raster + $.ui.blit animation technique is adapted from the hacker-terminal mod in
 * CodySpooner/ClaudeCodeThemes (MIT). The analyzer, banner and cat are original.
 *
 * The city follows the real world (environment.ts, forecast.ts): dawn, day, dusk and
 * night from the sun at the person's location, live weather, and the season for their
 * hemisphere. /env shows it and pins any part; /season still pins the palette.
 *
 * Behaviour:
 *   - The bars play a scripted approximation of "boom" by bbno$ (groove.ts), or the
 *     track named by the `audioFile` option (audio.ts).
 *   - Idle: the song plays quietly. Claude working: it comes up to full volume.
 *   - Each tool call: a transient kicks the low end, then decays.
 *   - A bar near the top lights the clip LED color.
 *   - Reduced motion or a light theme: the band holds still or steps aside.
 */
import { atom, read, update } from 'claude-code'
import type { EngineInterface as Engine, Register } from 'claude-code'

import type { NightSessionBooted } from '../types'
import { BandCat, CAT_WIDTH } from './cat'
import { expandHome, loadTrack, MAX_TRACK_MS, TrackLevels, type TrackIo, type TrackSpectrum } from './audio'
import { BoomGroove } from './groove'
import { CITY_MAX_COLUMNS, CITY_MAX_ROWS, CITY_MIN_COLUMNS, CITY_MIN_ROWS, NeonCity } from './neon-city'
import { makeHandle, type Handle } from './handle'
import { CONDITIONS, describe, isCondition, isTimeOfDay, TIMES, weatherKey, type Look } from './environment'
import { Forecast, type Io } from './forecast'
import { isSeasonChoice, SEASON_CHOICES } from './seasons'

/** How often to check for fresh weather (the forecast's own TTLs decide what is fetched). */
const REFRESH_MS = 5 * 60_000
/** How often the scene re-reads the clock for the sun and twilight, in frames (~1 minute). */
const LOOK_FRAMES = 750

/** The slice of `$` the forecast uses: the host's network and the mod's store. */
const ioFor = ($: Engine): Io => ({
  fetch: (url, headers) => $.http.fetch(url, { timeoutMs: 8000, headers }),
  get: key => $.store.get(key),
  set: (key, value) => $.store.set(key, value),
})

/** Set once the person sends their first prompt; the banner goes away after that. */
const booted = atom({ plugin: 'night-session', key: 'booted' } as const, false as NightSessionBooted)

/** Analyzer height in rows; each row holds eight block steps. */
const ROWS = 4
/** Rows the cat takes (see cat.ts). */
const CAT_ROWS = 2
const FRAME_MS = 80
const DEFAULT_COLOR = 0x01000000
const SPACE = 0x20
/** Eighth blocks, empty to full: U+2581..U+2588. */
const BLOCKS = [SPACE, 0x2581, 0x2582, 0x2583, 0x2584, 0x2585, 0x2586, 0x2587, 0x2588]
/** Bar colors bottom to top, from the Windows accent palette, then the clip LED. */
const COLOR = {
  low: 0x5b0c6d,
  midLow: 0x881798,
  midHigh: 0xab1dbe,
  high: 0x05d9e8,
  clip: 0xff2a6d,
} as const
/** Room the cat takes at the right end of the strip: its width plus a gap. */
const CAT_COLUMNS = CAT_WIDTH + 1

/** Volume of the song in each state. */
const ENERGY_IDLE = 0.3
const ENERGY_WORKING = 0.95
/**
 * Bar height for a real track: it is music to watch, so idle only dims it a little
 * (the groove's idle level is a background shimmer).
 */
const TRACK_ENERGY_IDLE = 0.8
const TRACK_ENERGY_WORKING = 1
const KICK = 0.45

/** The banner raster: two letter rows and a scanner rail. */
const BANNER_ROWS = 3

/** Neon stops the banner gradient runs through: hot magenta, the accent, cyan. */
const NEON = [0xff2a6d, 0xd95be6, 0x05d9e8, 0xd95be6, 0xff2a6d] as const
/** Glitch debris: shade blocks. */
const DEBRIS = [0x2591, 0x2592, 0x2593]

const mix = (a: number, b: number, t: number): number => {
  const ch = (shift: number) => Math.round(((a >> shift) & 0xff) * (1 - t) + ((b >> shift) & 0xff) * t)
  return (ch(16) << 16) | (ch(8) << 8) | ch(0)
}

/** A point on the looping neon gradient, 0..1. */
const neon = (p: number): number => {
  const span = NEON.length - 1
  const x = (((p % 1) + 1) % 1) * span
  const i = Math.floor(x)
  return mix(NEON[i]!, NEON[Math.min(span, i + 1)]!, x - i)
}

const toBase64 = (words: Uint32Array): string => {
  const bytes = new Uint8Array(words.buffer)
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(binary)
}

/**
 * The boot banner as a Raster: the handle in block letters under a drifting neon
 * gradient, a glitch every few seconds (a row tears sideways and sheds debris), and a
 * scanner sweeping along a rail beneath.
 */
class GlitchBanner {
  private frameCount = 0

  constructor(private readonly handle: Handle) {}

  /** Moves the banner one frame and returns the encoded cells. */
  step(): string {
    this.frameCount++
    return this.encode()
  }

  encode(): string {
    const f = this.frameCount
    const words = new Uint32Array(this.handle.columns * BANNER_ROWS * 3)
    const put = (x: number, y: number, glyph: number, fg: number) => {
      if (x < 0 || x >= this.handle.columns) return
      const cell = (y * this.handle.columns + x) * 3
      words[cell] = glyph
      words[cell + 1] = fg
      words[cell + 2] = DEFAULT_COLOR
    }
    for (let y = 0; y < BANNER_ROWS; y++) for (let x = 0; x < this.handle.columns; x++) put(x, y, SPACE, DEFAULT_COLOR)

    // A glitch lasts 3 frames out of every 45 (about 0.25s every 3.6s).
    const isGlitching = f > 0 && f % 45 < 3
    const tornRow = isGlitching ? (f / 45) % 2 | 0 : -1
    const tear = isGlitching ? (f % 2 === 0 ? 2 : -1) : 0

    for (let y = 0; y < 2; y++) {
      const line = this.handle.rows[y]!
      for (let x = 0; x < line.length; x++) {
        const ch = line.charCodeAt(x)
        if (ch === SPACE) continue
        const isTorn = y === tornRow
        const color = isTorn ? 0x05d9e8 : neon(x / this.handle.columns + f * 0.006)
        put(x + (isTorn ? tear : 0), y, ch, color)
      }
    }
    if (isGlitching) {
      for (let k = 0; k < 5; k++) {
        const x = Math.floor(Math.random() * this.handle.columns)
        const y = Math.floor(Math.random() * 2)
        put(x, y, DEBRIS[Math.floor(Math.random() * DEBRIS.length)]!, k % 2 ? 0xff2a6d : 0x05d9e8)
      }
    }

    // The rail: a dim line with a bright scanner sweeping left to right.
    const head = (f * 0.7) % (this.handle.columns + 12)
    for (let x = 0; x < this.handle.columns; x++) {
      const d = head - x
      const color = d >= 0 && d < 1 ? 0xe8fdff : d >= 0 && d < 10 ? mix(0x05d9e8, 0x3a1442, d / 10) : 0x3a1442
      put(x, 2, 0x2501 /* ━ */, color)
    }
    return toBase64(words)
  }
}

/**
 * The spectrum analyzer: one bar per two columns, driven by the scripted song in
 * groove.ts, each bar smoothed with a fast attack and a slower release.
 */
export class SpectrumAnalyzer {
  readonly bars: number
  private readonly levels: Float32Array
  /** Where the bars' target levels come from: the scripted groove or a track. */
  private source: { levels(): Float32Array }
  private isTrack = false
  /** Columns the cat takes at the right end: none when it is off. */
  private readonly catColumns: number
  private frameCount = 0
  /** Transient energy from tool calls; decays every frame. */
  private kick = 0

  constructor(
    readonly requestId: string,
    readonly columns: number,
    /**
     * Lives in the module, not here, so its mood survives the analyzer being rebuilt;
     * undefined when the `showCat` option is off, and the bars take the whole width.
     */
    private readonly cat: BandCat | undefined,
    /** A track to follow from the start, with when it started (see useTrack). */
    track?: { spectrum: TrackSpectrum; startedAt: number },
  ) {
    this.catColumns = cat ? CAT_COLUMNS : 0
    this.bars = Math.max(1, Math.floor((columns - this.catColumns) / 2))
    this.levels = new Float32Array(this.bars)
    this.source = new BoomGroove(this.bars)
    if (track) this.useTrack(track.spectrum, track.startedAt)
    // Start with a little signal so a still frame (reduced motion) is not empty.
    for (let i = 0; i < this.bars; i++) this.levels[i] = ENERGY_IDLE * this.tilt(i) * (0.5 + Math.random())
  }

  /** Follows a track instead of the groove, timed from `startedAt` (ms since the epoch). */
  useTrack(spectrum: TrackSpectrum, startedAt: number): void {
    this.source = new TrackLevels(spectrum, this.bars, startedAt)
    this.isTrack = true
  }

  /** Called on each tool call: punches the low end for a moment. */
  hit(): void {
    this.kick = Math.min(1, this.kick + KICK)
    this.cat?.onToolCall()
  }

  /** The low end sits higher than the top end, as in most mixes. */
  private tilt(i: number): number {
    return 1.15 - (0.7 * i) / Math.max(1, this.bars - 1)
  }

  /** Moves every bar one step and returns the encoded cells. */
  step(isWorking: boolean): string {
    this.frameCount++
    const energy = this.isTrack
      ? (isWorking ? TRACK_ENERGY_WORKING : TRACK_ENERGY_IDLE)
      : (isWorking ? ENERGY_WORKING : ENERGY_IDLE)
    const song = this.source.levels()
    for (let i = 0; i < this.bars; i++) {
      // The song at the current volume; a tool call's kick still punches the low third.
      const kickHere = this.kick * Math.max(0, 1 - (i / this.bars) * 3)
      const target = Math.min(1, energy * song[i]! + kickHere)
      const level = this.levels[i]!
      // Fast attack, slow release, like a meter's ballistics.
      this.levels[i] = target > level ? level + (target - level) * 0.6 : level + (target - level) * 0.3
    }
    this.kick *= 0.86
    // The cat hears the low third of the spectrum.
    if (!this.cat) return this.encode()
    const lowBars = Math.max(1, Math.floor(this.bars / 3))
    let bass = 0
    for (let i = 0; i < lowBars; i++) bass += this.levels[i]!
    this.cat.update(isWorking, bass / lowBars)
    return this.encode()
  }

  /** The cells as is: for the first draw and for reduced motion. */
  encode(): string {
    const words = new Uint32Array(this.columns * ROWS * 3)
    const put = (x: number, y: number, glyph: number, fg: number) => {
      const cell = (y * this.columns + x) * 3
      words[cell] = glyph
      words[cell + 1] = fg
      words[cell + 2] = DEFAULT_COLOR
    }
    // Clear everything to the terminal's default first.
    for (let y = 0; y < ROWS; y++) for (let x = 0; x < this.columns; x++) put(x, y, SPACE, DEFAULT_COLOR)

    for (let i = 0; i < this.bars; i++) {
      const eighths = Math.round(this.levels[i]! * ROWS * 8)
      const isClipping = eighths >= ROWS * 8 - 1
      const x = i * 2
      // Fill each row bottom up; the color climbs the palette with height.
      for (let r = 0; r < ROWS; r++) {
        const fill = Math.max(0, Math.min(8, eighths - r * 8))
        if (fill === 0) break
        const height = (r * 8 + fill) / (ROWS * 8)
        const color =
          r === ROWS - 1 && isClipping ? COLOR.clip
          : height > 0.8 ? COLOR.high
          : height > 0.55 ? COLOR.midHigh
          : height > 0.3 ? COLOR.midLow
          : COLOR.low
        put(x, ROWS - 1 - r, BLOCKS[fill]!, color)
      }
    }

    // The cat sits on the bottom two rows at the right end; its notes drift left over the bars.
    const catX = this.columns - CAT_WIDTH
    const catTop = ROWS - CAT_ROWS
    if (this.cat && catX > 0) this.cat.draw((x, y, glyph, fg) => put(x, y + catTop, glyph, fg), catX)

    return toBase64(words)
  }
}

/** The slash command that replays the boot banner; registered by register.tsx. */
export const JACK_IN_COMMAND = {
  name: 'jack-in',
  description: 'Replay the neon boot banner above the prompt',
} as const

/** Picks the banner's season; kept across sessions. Registered by register.tsx. */
export const SEASON_COMMAND = {
  name: 'season',
  description: 'Set the banner season: auto follows the date; or winter, spring, summer, fall, classic',
  argumentHint: SEASON_CHOICES.join('|'),
} as const

/** Shows and pins the banner's environment. Registered by register.tsx. */
export const ENV_COMMAND = {
  name: 'env',
  description: 'Banner environment: show it, or set time|weather|location (auto to follow the real world), or refresh',
  argumentHint: '[time <auto|dawn|day|dusk|night> | weather <auto|clear|cloudy|...> | location <auto|off|city> | refresh]',
} as const

/** Commands that show the banner rather than count as the session's first prompt. */
const BANNER_COMMANDS = [JACK_IN_COMMAND.name, SEASON_COMMAND.name, ENV_COMMAND.name].map(name => `/${name}`)

/** An error's message alone, for a one-line log. */
const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error))

const fromBase64 = (base64: string): Uint8Array => {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

/**
 * The audio file access audio.ts needs: ranged reads through `$.fs`, and a conversion
 * to a 16-bit mono WAV by ffmpeg (run by argument vector, no shell) into this mod's data
 * folder, for any format the module cannot read itself.
 */
const trackIoFor = ($: Engine): TrackIo => ({
  size: async path => {
    const stat = await $.fs.stat(path)
    if (stat.kind !== 'file') throw new Error(`${path} is not a file`)
    return stat.size
  },
  read: async (path, offset, length) => fromBase64((await $.fs.read(path, { as: 'bytes', offset, length })).base64),
  convert: async path => {
    const folder = (await $.process.hookEnv()).CLAUDE_PLUGIN_DATA
    if (!folder) throw new Error('no data folder to convert the audio file into')
    const out = `${folder}/visualizer.wav`
    const argv = ['ffmpeg', '-nostdin', '-hide_banner', '-v', 'error', '-y', '-i', path, '-vn', '-ac', '1', '-ar', '44100']
    argv.push('-t', String(MAX_TRACK_MS / 1000), '-c:a', 'pcm_s16le', out)
    let result
    try {
      result = await $.process.run(argv, { timeoutMs: 120_000 })
    } catch {
      throw new Error('it is not a PCM WAV, and ffmpeg is not on the PATH to convert it')
    }
    if (result.exitCode !== 0) {
      throw new Error(`ffmpeg could not read it: ${result.stderr.trim().split('\n')[0] ?? 'no reason given'}`)
    }
    return out
  },
})

/** Replays the banner so a change shows; the next prompt hides it again. */
const replayBanner = async ($: Engine): Promise<void> => {
  await update($, booted, () => false)
}

export const registerBand: Register = (on, options) => {
  // The billboard's handle, from the `handle` option; a change in the config menu
  // reloads the module, which builds it again.
  const handle = makeHandle(options.handle)
  // Module variables: a reload restarts the analyzer, which nobody will notice.
  let analyzer: SpectrumAnalyzer | undefined
  let cells = ''
  let isWorking = false
  let isAnimating = false
  let isReduced = false
  let isBootedHere = false
  const glitch = new GlitchBanner(handle)
  let bannerCells = ''
  /** The drawing the banner Raster is mounted in, while it shows. */
  let bannerRequestId: string | undefined
  /** The header art over the logo, rebuilt when the band's width changes. */
  let scene: NeonCity | undefined
  /** Place, weather and the person's pinned choices; loaded from the store on the first draw. */
  const forecast = new Forecast()
  let isRefreshing = false
  /** The look the scene shows, and the forecast revision it came from. */
  let look: Look | undefined
  let lookRevision = -1
  let envLine = ''
  /** The band's cat: one for the module's life, handed to each analyzer; off by option. */
  const cat = options.showCat === false ? undefined : new BandCat()
  /** The `audioFile` option's track, once analyzed, and when it started playing. */
  const audioPath = typeof options.audioFile === 'string' ? options.audioFile.trim() : ''
  let track: { spectrum: TrackSpectrum; startedAt: number } | undefined
  let isTrackRequested = false
  let sceneCells = ''

  // /jack-in (registered at session.start in register.tsx) replays the boot banner.
  on('command.run', { command: JACK_IN_COMMAND.name }, async $ => {
    // The next prompt hides it again.
    isBootedHere = false
    await update($, booted, () => false)
    return { text: 'jacking in…' }
  })

  // /season [choice]: show the current choice, or store a new one and replay the banner.
  on('command.run', { command: SEASON_COMMAND.name }, async ($, e) => {
    const io = ioFor($)
    await forecast.load(io)
    const arg = e.args.trim().toLowerCase()
    const current = forecast.settings.season
    if (arg === '') {
      return { text: `season: ${current} (showing ${forecast.look().theme}). Options: ${SEASON_CHOICES.join(', ')}` }
    }
    if (!isSeasonChoice(arg)) {
      return { text: `unknown season "${arg}". Options: ${SEASON_CHOICES.join(', ')}` }
    }
    await forecast.setOverride(io, 'season', arg)
    isBootedHere = false
    await replayBanner($)
    return { text: `season set to ${arg}${arg === 'auto' ? ` (${forecast.look().theme})` : ''}` }
  })

  // /env [time|weather|location <value> | refresh]: the real-world environment.
  on('command.run', { command: ENV_COMMAND.name }, async ($, e) => {
    const io = ioFor($)
    await forecast.load(io)
    const [sub = '', ...rest] = e.args.trim().split(/\s+/)
    const value = rest.join(' ').trim()
    const lower = value.toLowerCase()
    const status = () => {
      const s = forecast.settings
      const where = s.location === 'off' ? 'off' : s.location === 'auto' ? `auto (${forecast.place?.name || 'locating…'})` : s.location.name
      const live = forecast.live
      const age = live ? `, weather from ${live.source === 'nws' ? 'NWS' : 'Open-Meteo'}, ${Math.round((Date.now() - live.fetchedAt) / 60_000)}m old` : ', no live weather'
      return `env: ${describe(forecast.look(), forecast.place, live)}\n  time ${s.time} · weather ${s.weather} · season ${s.season} · location ${where}${age}`
    }
    switch (sub.toLowerCase()) {
      case '':
        return { text: status() }
      case 'time':
        if (lower !== 'auto' && !isTimeOfDay(lower)) return { text: `time: auto, ${TIMES.join(', ')}` }
        await forecast.setOverride(io, 'time', lower)
        break
      case 'weather':
        if (lower !== 'auto' && !isCondition(lower)) return { text: `weather: auto, ${CONDITIONS.join(', ')}` }
        await forecast.setOverride(io, 'weather', lower)
        break
      case 'location':
        if (lower === 'auto' || lower === 'off') await forecast.setLocation(io, lower)
        else {
          const place = await forecast.findPlace(io, value)
          if (!place) return { text: `couldn't find "${value}". Try "City" or "City, Country".` }
          await forecast.setLocation(io, place)
        }
        break
      case 'refresh':
        await forecast.refresh(io, true)
        break
      default:
        return { text: `usage: /env ${ENV_COMMAND.argumentHint}` }
    }
    isBootedHere = false
    await replayBanner($)
    return { text: status() }
  })

  on('prompt.submit', async ($, e, next) => {
    const typed = String(e.text ?? '').trimStart()
    const isJackIn = BANNER_COMMANDS.some(command => typed.startsWith(command))
    if (e.isMeta !== true && !isJackIn && !isBootedHere) {
      isBootedHere = true
      await update($, booted, () => true)
    }
    if (e.isMeta !== true && !isJackIn) cat?.onPrompt()
    return next(e)
  })

  // Every tool call kicks the analyzer.
  on('tool.call', async ($, e, next) => {
    analyzer?.hit()
    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    // Draw on top of whatever other mods put in the band, so bands stack.
    const below = await next(e)
    if (e.props.hasSurvey || e.surface !== 'terminal') {
      analyzer = undefined
      bannerRequestId = undefined
      return below
    }

    // Read on every draw so a mid-session change of motion or theme takes effect.
    const settings = (await $.settings.read()) as Record<string, unknown>
    isReduced = settings.prefersReducedMotion === true
    isWorking = e.props.isWorking
    const isLight = String(settings.theme ?? '').startsWith('light')

    const columns = Math.min(512, Math.max(1, e.props.bodyColumns))
    const isWide = columns >= handle.columns
    const isBooted = await read($, booted)
    const io = ioFor($)
    await forecast.load(io)
    if (!isRefreshing) {
      // One background refresh loop for the module's life; fetches only what is stale.
      isRefreshing = true
      const refresh = () => void forecast.refresh(io).catch(error => $.ui.log(`night-session: forecast: ${String(error)}`))
      refresh()
      $.clock.every(REFRESH_MS, refresh)
    }
    // The audio file is analyzed once, in the background; the groove plays until it is ready.
    if (audioPath !== '' && !isTrackRequested) {
      isTrackRequested = true
      // HOME, else USERPROFILE for a Windows session started outside a POSIX shell.
      const home = Promise.all([$.env.get('HOME'), $.env.get('USERPROFILE')]).then(([h, u]) => h || u)
      void home.then(dir => loadTrack(trackIoFor($), expandHome(audioPath, dir))).then(
        spectrum => {
          track = { spectrum, startedAt: Date.now() }
          analyzer?.useTrack(track.spectrum, track.startedAt)
        },
        error => $.ui.log(`night-session: audio file not used (${errorText(error)}); playing the built-in groove`),
      )
    }
    // Resolved on every draw, so the sun, the season and the weather follow along.
    look = forecast.look()
    lookRevision = forecast.revision
    envLine = describe(look, forecast.place, forecast.live)
    cat?.setTheme(look.theme)

    // Keep a row for whatever else draws beneath; on a short band the banner wins.
    let room = e.props.maxRows - 1
    // The logo (or its one-line stand-in), plus the prompt, link and env lines.
    const bannerRows = (isWide ? BANNER_ROWS : 1) + 3
    const showBanner = !isBooted && room >= bannerRows
    if (showBanner) room -= bannerRows

    // The city replaces the logo raster (the handle moves onto its billboard). It needs a
    // dark terminal, the width for the billboard, and room left over for the analyzer.
    const sceneColumns = Math.min(columns, CITY_MAX_COLUMNS)
    // As tall as the band allows (keeping the analyzer's rows), up to CITY_MAX_ROWS.
    const sceneRows = Math.min(CITY_MAX_ROWS, room - ROWS + BANNER_ROWS)
    const showScene =
      showBanner &&
      isWide &&
      !isLight &&
      // The billboard is the letters plus its frame; the city needs room either side.
      sceneColumns >= Math.max(CITY_MIN_COLUMNS, handle.columns + 12) &&
      sceneRows >= CITY_MIN_ROWS
    if (showScene) {
      room -= sceneRows - BANNER_ROWS
      if (scene?.columns !== sceneColumns || scene.key !== weatherKey(look) || scene.rows !== sceneRows) {
        scene = new NeonCity(sceneColumns, handle.rows, look, sceneRows)
        sceneCells = scene.encode()
      } else {
        scene.setLook(look)
      }
    } else {
      scene = undefined
    }

    const { Box, Text, Raster } = $.ui.resolve(e)

    let strip = null
    if (!isLight && room >= ROWS && columns > (cat ? CAT_COLUMNS : 0) + 4) {
      if (analyzer?.requestId !== e.requestId || analyzer.columns !== columns) {
        analyzer = new SpectrumAnalyzer(e.requestId, columns, cat, track)
        cells = analyzer.encode()
      }
      strip = <Raster key="analyzer" columns={columns} rows={ROWS} cells={cells} />
    } else {
      analyzer = undefined
    }

    // The neon banner is a Raster too, so it can drift and glitch; it needs a dark
    // background for its colors, so a light theme gets the plain line.
    const isBannerRaster = showBanner && isWide && !isLight
    bannerRequestId = isBannerRaster ? e.requestId : undefined
    if (isBannerRaster && bannerCells === '') bannerCells = glitch.encode()

    // One timer for the module's life, started on the first terminal draw.
    if (!isAnimating && (strip !== null || isBannerRaster)) {
      isAnimating = true
      let frames = 0
      $.clock.every(FRAME_MS, () => {
        if (isReduced) return
        // Follow the clock and fresh weather without waiting for a redraw.
        if (scene && (++frames % LOOK_FRAMES === 0 || forecast.revision !== lookRevision)) {
          look = forecast.look()
          lookRevision = forecast.revision
          envLine = describe(look, forecast.place, forecast.live)
          cat?.setTheme(look.theme)
          if (scene.key !== weatherKey(look)) scene = new NeonCity(scene.columns, handle.rows, look, scene.rows)
          else scene.setLook(look)
        }
        if (analyzer) {
          cells = analyzer.step(isWorking)
          void $.ui.blit({ requestId: analyzer.requestId, key: 'analyzer', cells })
        }
        if (bannerRequestId !== undefined) {
          if (scene) {
            sceneCells = scene.step()
            void $.ui.blit({ requestId: bannerRequestId, key: 'scene', cells: sceneCells })
          } else {
            bannerCells = glitch.step()
            void $.ui.blit({ requestId: bannerRequestId, key: 'banner', cells: bannerCells })
          }
        }
      })
    }

    // Theme keys for the text lines, so the terminal theme colors them.
    const banner = showBanner ? (
      <Box flexDirection="column">
        {scene ? (
          <Raster key="scene" columns={scene.columns} rows={scene.rows} cells={sceneCells} />
        ) : isBannerRaster ? (
          <Raster key="banner" columns={handle.columns} rows={BANNER_ROWS} cells={bannerCells} />
        ) : (
          <Text color="claude">{`//  ${handle.text.toUpperCase()}  //`}</Text>
        )}
        <Text color="suggestion">{`${handle.text.replace(/ /g, '_')}@n30n-d1str1ct:~$ ./jack_in --deck=console --ice=bypass`}</Text>
        <Text color="inactive">[ LINK ] neural uplink 98.6% · ICE: purring · daemons: {cat ? '1 cat' : 'none'} · 0x3F04 · type to jack in_</Text>
        {envLine !== '' ? <Text color="inactive">{`[ ENV  ] ${envLine}`}</Text> : null}
      </Box>
    ) : null

    return (
      <Box flexDirection="column">
        {strip}
        {banner}
        {below}
      </Box>
    )
  })
}
