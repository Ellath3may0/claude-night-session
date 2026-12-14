/**
 * The audio file source: WAV parsing in every supported layout, the spectrum landing
 * where a tone is, conversion of what cannot be read, and the cat toggle's layout.
 */
import { expect, test } from 'claude-code/testing'

import { BANDS, expandHome, loadTrack, parseFmt, TRACK_FRAME_MS, TrackLevels, type TrackIo } from '../hooks/audio'
import { SpectrumAnalyzer } from '../hooks/band'
import { BandCat } from '../hooks/cat'

type Layout = { channels?: number; bits?: 8 | 16 | 24 | 32 | 64; float?: boolean; extensible?: boolean; rate?: number }

/** A WAV of `seconds` of a sine at `hz` (on every channel), optionally with a LIST chunk first. */
const wav = (hz: number, seconds: number, layout: Layout = {}, isListFirst = false): Uint8Array => {
  const { channels = 2, bits = 16, float = false, extensible = false, rate = 44100 } = layout
  const count = Math.round(rate * seconds)
  const block = (channels * bits) / 8
  const fmtSize = extensible ? 40 : 16
  const list = isListFirst ? 8 + 10 : 0
  const bytes = new Uint8Array(12 + 8 + fmtSize + list + 8 + count * block)
  const v = new DataView(bytes.buffer)
  const tag = (at: number, s: string) => [...s].forEach((c, i) => (bytes[at + i] = c.charCodeAt(0)))
  tag(0, 'RIFF'); v.setUint32(4, bytes.length - 8, true); tag(8, 'WAVE')
  tag(12, 'fmt '); v.setUint32(16, fmtSize, true)
  v.setUint16(20, extensible ? 0xfffe : float ? 3 : 1, true)
  v.setUint16(22, channels, true); v.setUint32(24, rate, true); v.setUint32(28, rate * block, true)
  v.setUint16(32, block, true); v.setUint16(34, bits, true)
  if (extensible) v.setUint16(20 + 24, float ? 3 : 1, true)
  let at = 20 + fmtSize
  if (isListFirst) { tag(at, 'LIST'); v.setUint32(at + 4, 10, true); at += 18 }
  tag(at, 'data'); v.setUint32(at + 4, count * block, true); at += 8
  for (let i = 0; i < count; i++) {
    const x = 0.5 * Math.sin((2 * Math.PI * hz * i) / rate)
    for (let c = 0; c < channels; c++) {
      const p = at + i * block + (c * bits) / 8
      if (float) bits === 32 ? v.setFloat32(p, x, true) : v.setFloat64(p, x, true)
      else if (bits === 8) bytes[p] = Math.round(x * 127 + 128)
      else if (bits === 16) v.setInt16(p, Math.round(x * 32767), true)
      else if (bits === 24) { const n = Math.round(x * 8388607); bytes[p] = n & 255; bytes[p + 1] = (n >> 8) & 255; bytes[p + 2] = (n >> 16) & 255 }
      else v.setInt32(p, Math.round(x * 2147483647), true)
    }
  }
  return bytes
}

/** A TrackIo over files in memory; `converted` stands in for ffmpeg's output. */
const memoryIo = (files: Record<string, Uint8Array>, converted?: Uint8Array): TrackIo & { conversions: string[] } => {
  const conversions: string[] = []
  const io: TrackIo & { conversions: string[] } = {
    conversions,
    size: async path => {
      const file = files[path]
      if (!file) throw new Error(`ENOENT: ${path}`)
      return file.length
    },
    read: async (path, offset, length) => files[path]!.subarray(offset, offset + length),
  }
  if (converted) {
    io.convert = async path => {
      conversions.push(path)
      files['converted.wav'] = converted
      return 'converted.wav'
    }
  }
  return io
}

/** The band (0..BANDS-1) with the highest level, averaged over the track. */
const loudestBand = async (io: TrackIo, path: string): Promise<number> => {
  const track = await loadTrack(io, path)
  const sum = new Float32Array(BANDS)
  const out = new Float32Array(BANDS)
  for (let f = 0; f < track.frames; f++) {
    track.levelsAt(f * TRACK_FRAME_MS, out)
    out.forEach((x, i) => (sum[i]! += x))
  }
  return sum.indexOf(Math.max(...sum))
}

test('a low tone lights the low bands and a high one the high bands', async () => {
  const io = memoryIo({ 'low.wav': wav(100, 1), 'high.wav': wav(6000, 1) })
  const low = await loudestBand(io, 'low.wav')
  const high = await loudestBand(io, 'high.wav')
  expect(low).toBeLessThan(BANDS / 4)
  expect(high).toBeGreaterThan(BANDS / 2)
})

test('every PCM and float layout reads the same tone to the same band', async () => {
  const layouts: Layout[] = [
    { bits: 8, channels: 1 }, { bits: 16 }, { bits: 24 }, { bits: 32 },
    { bits: 32, float: true }, { bits: 64, float: true, channels: 1 },
    { bits: 24, extensible: true, channels: 6 }, { bits: 32, float: true, extensible: true },
    { bits: 16, rate: 48000 }, { bits: 16, rate: 96000 },
  ]
  const files: Record<string, Uint8Array> = {}
  layouts.forEach((l, i) => (files[`${i}.wav`] = wav(1000, 0.5, l, i % 2 === 0)))
  const io = memoryIo(files)
  const bands = await Promise.all(layouts.map((_, i) => loudestBand(io, `${i}.wav`)))
  for (const b of bands) expect(Math.abs(b - bands[1]!)).toBeLessThan(2)
})

test('a low sample rate still reads, on a scale topped at its own Nyquist', async () => {
  // At 22.05 kHz the bands span 40 Hz to about 10.6 kHz, so a tone sits a little higher up.
  const io = memoryIo({ 'lofi.wav': wav(1000, 0.5, { rate: 22050 }), 'hifi.wav': wav(1000, 0.5) })
  const lofi = await loudestBand(io, 'lofi.wav')
  const hifi = await loudestBand(io, 'hifi.wav')
  expect(lofi).toBeGreaterThan(hifi)
  expect(lofi - hifi).toBeLessThan(5)
})

test('a file over one read is read in ranges', async () => {
  // 30 s of 24-bit stereo is about 7.9 MB: two reads of at most 4 MiB.
  const io = memoryIo({ 'long.wav': wav(440, 30, { bits: 24 }) })
  const track = await loadTrack(io, 'long.wav')
  expect(Math.abs(track.durationMs - 30_000)).toBeLessThan(200)
})

test('silence leaves every bar down', async () => {
  const io = memoryIo({ 'quiet.wav': wav(0, 0.5) })
  const out = new Float32Array(20)
  ;(await loadTrack(io, 'quiet.wav')).levelsAt(100, out)
  expect(Math.max(...out)).toBe(0)
})

test('what the module cannot read goes through the converter, and fails plainly without one', async () => {
  const mp3 = new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])
  const adpcm = wav(440, 0.3)
  new DataView(adpcm.buffer).setUint16(20, 2, true)
  const io = memoryIo({ 'song.mp3': mp3, 'adpcm.wav': adpcm }, wav(200, 0.5))
  await loadTrack(io, 'song.mp3')
  await loadTrack(io, 'adpcm.wav')
  expect(io.conversions).toEqual(['song.mp3', 'adpcm.wav'])

  const bare = memoryIo({ 'song.mp3': mp3, 'short.wav': wav(440, 0.01) })
  await expect(loadTrack(bare, 'song.mp3')).rejects.toThrow('only PCM WAV')
  await expect(loadTrack(bare, 'missing.flac')).rejects.toThrow('ENOENT')
  await expect(loadTrack(bare, 'short.wav')).rejects.toThrow('too short')
})

test('odd format chunks are refused', async () => {
  const fmt = (tag: number, channels: number, bits: number, block: number) => {
    const b = new Uint8Array(16)
    const v = new DataView(b.buffer)
    v.setUint16(0, tag, true); v.setUint16(2, channels, true); v.setUint32(4, 44100, true)
    v.setUint16(12, block, true); v.setUint16(14, bits, true)
    return b
  }
  expect(parseFmt(fmt(1, 2, 16, 4)).encoding).toBe('int')
  expect(() => parseFmt(fmt(1, 2, 12, 3))).toThrow('depth')
  expect(() => parseFmt(fmt(1, 2, 16, 3))).toThrow('block')
  expect(() => parseFmt(fmt(1, 0, 16, 0))).toThrow('range')
  expect(() => parseFmt(fmt(85, 2, 16, 4))).toThrow('compressed')
})

test('a track loops, and the bars follow it from when it started', async () => {
  const track = await loadTrack(memoryIo({ 'a.wav': wav(300, 1) }), 'a.wav')
  const a = new Float32Array(10)
  const b = new Float32Array(10)
  track.levelsAt(120, a)
  track.levelsAt(120 + track.durationMs, b)
  expect([...b]).toEqual([...a])
  const levels = new TrackLevels(track, 10, Date.now()).levels()
  expect(levels.length).toBe(10)
})

test('with the cat off the bars take the whole width', async () => {
  const withCat = new SpectrumAnalyzer('r', 80, new BandCat())
  const without = new SpectrumAnalyzer('r', 80, undefined)
  expect(without.bars).toBe(40)
  expect(withCat.bars).toBeLessThan(without.bars)
  // Drawing and stepping work without a cat.
  expect(typeof without.step(true)).toBe('string')
})

test('the audioFile path expands ~, $HOME and ${HOME} at its start, and nothing else', () => {
  const home = '/home/kitty'
  expect(expandHome('$HOME/Music/a.flac', home)).toBe('/home/kitty/Music/a.flac')
  expect(expandHome('${HOME}/Music/a.flac', home)).toBe('/home/kitty/Music/a.flac')
  expect(expandHome('~/Music/a.flac', home)).toBe('/home/kitty/Music/a.flac')
  expect(expandHome('$HOME', home + '/')).toBe('/home/kitty')
  expect(expandHome('$HOME\\Music\\a.flac', 'C:\\Users\\kitty')).toBe('C:\\Users\\kitty\\Music\\a.flac')
  expect(expandHome('$HOMEWORK/a.flac', home)).toBe('$HOMEWORK/a.flac')
  expect(expandHome('/srv/$HOME/a.flac', home)).toBe('/srv/$HOME/a.flac')
  expect(expandHome('~/a.flac', undefined)).toBe('~/a.flac')
})
