/**
 * Night Session: an audio file as the spectrum analyzer's source (the `audioFile`
 * option), in place of the scripted groove (groove.ts).
 *
 * The track is analyzed once, when the band first draws: every TRACK_FRAME_MS a
 * Hann-windowed FFT of the mono mix is folded into BANDS log-spaced bands, turned into
 * decibels with a pink tilt (as hardware analyzers show music: flat-ish rather than
 * falling off to the right) and scaled against the loud end of the whole track. The
 * result is a small table of bytes (20 minutes is about 1.4 MB); a frame of the band is
 * then a lookup by elapsed time, looping, resampled to however many bars fit.
 *
 * The module has no audio decoder and the engine offers none, so:
 *   - PCM WAV (8/16/24/32-bit integer, 32/64-bit float, any channel count, including
 *     WAVE_FORMAT_EXTENSIBLE) is read here, by byte ranges, so size is no object;
 *   - anything else (mp3, flac, ogg, m4a, a compressed WAV) is converted to a 16-bit mono
 *     WAV by ffmpeg when it is on the PATH (TrackIo.convert), then read the same way.
 *
 * Nothing is played: a Windows or Linux terminal has no player the engine can drive, so
 * the bars show the track at its real tempo while you listen however you like.
 */

/** Bands the track is analyzed into; bars are resampled from these. */
export const BANDS = 48
/** Time between analyzed frames: twice the band's frame rate, so no step is skipped. */
export const TRACK_FRAME_MS = 40
/** The longest stretch of a track analyzed (ffmpeg is told the same). */
export const MAX_TRACK_MS = 20 * 60_000
/** Samples per FFT window (power of two). */
const WINDOW = 2048
const MIN_HZ = 40
const MAX_HZ = 16_000
/** Decibels below the track's loud end that still light a bar. */
const RANGE_DB = 54
/** Pink tilt: decibels added per octave above 1 kHz (and taken off below). */
const TILT_DB_PER_OCTAVE = 3
/** The loud end: this quantile of all band levels, so a lone peak does not flatten the rest. */
const REFERENCE_QUANTILE = 0.995
/** The most bytes one `$.fs.read` may answer. */
const MAX_READ = 4 * 1024 * 1024
/** RIFF chunks walked looking for `fmt ` and `data` before giving up. */
const MAX_CHUNKS = 64

/** File access the analysis needs; band.tsx builds it from `$.fs` and `$.process`. */
export interface TrackIo {
  /** The file's size in bytes; rejects when it is missing or not a file. */
  size(path: string): Promise<number>
  /** Up to `length` bytes from `offset` (at most MAX_READ). */
  read(path: string, offset: number, length: number): Promise<Uint8Array>
  /**
   * Converts any audio file to a 16-bit mono WAV and resolves the new file's path.
   * Absent where no converter can run; rejects with a reason a person can act on.
   */
  convert?(path: string): Promise<string>
}

/** How a PCM WAV's samples are laid out, and where they are. */
export type WavFormat = {
  readonly encoding: 'int' | 'float'
  readonly channels: number
  readonly sampleRate: number
  readonly bitsPerSample: number
  /** Bytes per sample frame (every channel). */
  readonly blockAlign: number
  readonly dataOffset: number
  readonly dataLength: number
}

/** A file the analysis cannot read as is; `loadTrack` converts it when it can. */
export class UnsupportedAudio extends Error {}

const ascii = (bytes: Uint8Array, at: number): string =>
  String.fromCharCode(bytes[at]!, bytes[at + 1]!, bytes[at + 2]!, bytes[at + 3]!)

/**
 * Reads a WAV's layout by walking its RIFF chunks (a LIST or other metadata chunk may
 * sit before the samples). Rejects with UnsupportedAudio for anything but PCM or float.
 */
export const readWavFormat = async (io: TrackIo, path: string, size: number): Promise<WavFormat> => {
  const head = await io.read(path, 0, 12)
  if (head.length < 12 || ascii(head, 0) !== 'RIFF' || ascii(head, 8) !== 'WAVE') {
    throw new UnsupportedAudio('not a WAV file')
  }
  let fmt: Omit<WavFormat, 'dataOffset' | 'dataLength'> | undefined
  let offset = 12
  for (let n = 0; n < MAX_CHUNKS && offset + 8 <= size; n++) {
    const header = await io.read(path, offset, 8)
    if (header.length < 8) break
    const id = ascii(header, 0)
    const length = new DataView(header.buffer, header.byteOffset, 8).getUint32(4, true)
    const body = offset + 8
    if (id === 'fmt ') {
      fmt = parseFmt(await io.read(path, body, Math.min(length, 64)))
    } else if (id === 'data') {
      if (!fmt) throw new UnsupportedAudio('WAV data comes before its format')
      // A streamed WAV may leave the length unset (0 or 0xFFFFFFFF): take the rest of the file.
      const rest = size - body
      const dataLength = length === 0 || length > rest ? rest : length
      return { ...fmt, dataOffset: body, dataLength: dataLength - (dataLength % fmt.blockAlign) }
    }
    offset = body + length + (length & 1)
  }
  throw new UnsupportedAudio('WAV has no sample data')
}

/** Reads a `fmt ` chunk; throws UnsupportedAudio for a compressed or odd layout. */
export const parseFmt = (bytes: Uint8Array): Omit<WavFormat, 'dataOffset' | 'dataLength'> => {
  if (bytes.length < 16) throw new UnsupportedAudio('WAV format chunk is too short')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  let tag = view.getUint16(0, true)
  const channels = view.getUint16(2, true)
  const sampleRate = view.getUint32(4, true)
  const blockAlign = view.getUint16(12, true)
  const bitsPerSample = view.getUint16(14, true)
  // WAVE_FORMAT_EXTENSIBLE carries the real tag at the head of its sub-format GUID.
  if (tag === 0xfffe) {
    if (bytes.length < 26) throw new UnsupportedAudio('WAV extensible format chunk is too short')
    tag = view.getUint16(24, true)
  }
  const encoding = tag === 1 ? 'int' : tag === 3 ? 'float' : undefined
  if (!encoding) throw new UnsupportedAudio(`WAV is compressed (format ${tag})`)
  const isSupportedDepth = encoding === 'int' ? [8, 16, 24, 32].includes(bitsPerSample) : [32, 64].includes(bitsPerSample)
  if (!isSupportedDepth) throw new UnsupportedAudio(`WAV sample depth ${bitsPerSample} is not supported`)
  if (channels < 1 || channels > 32 || sampleRate < 4000 || sampleRate > 768_000) {
    throw new UnsupportedAudio('WAV layout is out of range')
  }
  if (blockAlign !== (channels * bitsPerSample) / 8) throw new UnsupportedAudio('WAV block size does not match its layout')
  return { encoding, channels, sampleRate, bitsPerSample, blockAlign }
}

/** Decodes `count` sample frames from `bytes` (starting at `at`) into a mono mix, -1..1. */
export const mixDown = (fmt: WavFormat, bytes: Uint8Array, at: number, count: number, out: Float64Array): void => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  const step = fmt.bitsPerSample / 8
  const sample = (p: number): number => {
    if (fmt.encoding === 'float') return fmt.bitsPerSample === 32 ? view.getFloat32(p, true) : view.getFloat64(p, true)
    switch (fmt.bitsPerSample) {
      case 8:
        return (bytes[p]! - 128) / 128
      case 16:
        return view.getInt16(p, true) / 32768
      case 24:
        return ((bytes[p]! | (bytes[p + 1]! << 8) | (bytes[p + 2]! << 16)) << 8 >> 8) / 8388608
      default:
        return view.getInt32(p, true) / 2147483648
    }
  }
  for (let i = 0; i < count; i++) {
    let sum = 0
    const frame = at + i * fmt.blockAlign
    for (let c = 0; c < fmt.channels; c++) sum += sample(frame + c * step)
    out[i] = sum / fmt.channels
  }
}

/** An in-place radix-2 FFT of WINDOW points, its tables built once. */
class Fft {
  private readonly reversed = new Uint16Array(WINDOW)
  private readonly cos = new Float64Array(WINDOW / 2)
  private readonly sin = new Float64Array(WINDOW / 2)
  readonly hann = new Float64Array(WINDOW)

  constructor() {
    const bits = Math.log2(WINDOW)
    for (let i = 0; i < WINDOW; i++) {
      let r = 0
      for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b)
      this.reversed[i] = r
      this.hann[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (WINDOW - 1))
    }
    for (let i = 0; i < WINDOW / 2; i++) {
      this.cos[i] = Math.cos((2 * Math.PI * i) / WINDOW)
      this.sin[i] = -Math.sin((2 * Math.PI * i) / WINDOW)
    }
  }

  /** Transforms `re` (imaginary part zero) and writes |X|² for bins 0..WINDOW/2 into `power`. */
  power(input: Float64Array, re: Float64Array, im: Float64Array, power: Float64Array): void {
    for (let i = 0; i < WINDOW; i++) {
      re[this.reversed[i]!] = input[i]! * this.hann[i]!
      im[i] = 0
    }
    for (let size = 2; size <= WINDOW; size <<= 1) {
      const half = size >> 1
      const stride = WINDOW / size
      for (let start = 0; start < WINDOW; start += size) {
        for (let k = 0; k < half; k++) {
          const c = this.cos[k * stride]!
          const s = this.sin[k * stride]!
          const a = start + k
          const b = a + half
          const tr = re[b]! * c - im[b]! * s
          const ti = re[b]! * s + im[b]! * c
          re[b] = re[a]! - tr
          im[b] = im[a]! - ti
          re[a] = re[a]! + tr
          im[a] = im[a]! + ti
        }
      }
    }
    for (let i = 0; i <= WINDOW / 2; i++) power[i] = re[i]! * re[i]! + im[i]! * im[i]!
  }
}

/** Each band's FFT bin range [from, to) and its pink tilt, for one sample rate. */
const bandLayout = (sampleRate: number) => {
  const binHz = sampleRate / WINDOW
  const top = Math.min(MAX_HZ, sampleRate * 0.48)
  return Array.from({ length: BANDS }, (_, b) => {
    const low = MIN_HZ * (top / MIN_HZ) ** (b / BANDS)
    const high = MIN_HZ * (top / MIN_HZ) ** ((b + 1) / BANDS)
    const from = Math.max(1, Math.round(low / binHz))
    const to = Math.max(from + 1, Math.round(high / binHz))
    const center = Math.sqrt(low * high)
    return { from, to, tilt: TILT_DB_PER_OCTAVE * Math.log2(center / 1000) }
  })
}

/** The analyzed track: band levels per frame, each 0..255. */
export class TrackSpectrum {
  constructor(
    /** Analyzed frames, TRACK_FRAME_MS apart. */
    readonly frames: number,
    /** frames × BANDS levels, 0..255, frame-major. */
    private readonly data: Uint8Array,
  ) {}

  get durationMs(): number {
    return this.frames * TRACK_FRAME_MS
  }

  /**
   * Writes the levels `elapsedMs` into the track (looping) into `out`, one per bar,
   * 0..1, interpolated across bands and between frames.
   */
  levelsAt(elapsedMs: number, out: Float32Array): void {
    const at = (((elapsedMs / TRACK_FRAME_MS) % this.frames) + this.frames) % this.frames
    const f0 = Math.floor(at)
    const f1 = (f0 + 1) % this.frames
    const ft = at - f0
    const bars = out.length
    for (let i = 0; i < bars; i++) {
      const p = bars === 1 ? 0 : (i * (BANDS - 1)) / (bars - 1)
      const b0 = Math.floor(p)
      const b1 = Math.min(BANDS - 1, b0 + 1)
      const bt = p - b0
      const level = (f: number) => this.data[f * BANDS + b0]! * (1 - bt) + this.data[f * BANDS + b1]! * bt
      out[i] = (level(f0) * (1 - ft) + level(f1) * ft) / 255
    }
  }
}

/**
 * Analyzes a PCM WAV into a TrackSpectrum, reading it in ranges of at most MAX_READ.
 * Rejects when the track is shorter than one window.
 */
export const analyzeWav = async (io: TrackIo, path: string, fmt: WavFormat): Promise<TrackSpectrum> => {
  const totalSamples = Math.floor(fmt.dataLength / fmt.blockAlign)
  const hop = (fmt.sampleRate * TRACK_FRAME_MS) / 1000
  const frames = Math.min(Math.floor((totalSamples - WINDOW) / hop) + 1, MAX_TRACK_MS / TRACK_FRAME_MS)
  if (!(frames >= 2)) throw new UnsupportedAudio('the track is too short')

  const fft = new Fft()
  const layout = bandLayout(fmt.sampleRate)
  const mono = new Float64Array(WINDOW)
  const re = new Float64Array(WINDOW)
  const im = new Float64Array(WINDOW)
  const power = new Float64Array(WINDOW / 2 + 1)
  const decibels = new Float32Array(frames * BANDS)
  const windowBytes = WINDOW * fmt.blockAlign
  // Sample frames per read: as many whole windows' worth as fit in one read.
  const chunkBytes = Math.max(windowBytes, MAX_READ - (MAX_READ % fmt.blockAlign))
  let chunk: Uint8Array = new Uint8Array(0)
  let chunkStart = 0

  for (let f = 0; f < frames; f++) {
    const start = fmt.dataOffset + Math.round(f * hop) * fmt.blockAlign
    if (start < chunkStart || start + windowBytes > chunkStart + chunk.length) {
      const length = Math.min(chunkBytes, fmt.dataOffset + fmt.dataLength - start)
      chunk = await io.read(path, start, length)
      chunkStart = start
      if (chunk.length < windowBytes) throw new UnsupportedAudio('the file ended early')
    }
    mixDown(fmt, chunk, start - chunkStart, WINDOW, mono)
    fft.power(mono, re, im, power)
    for (let b = 0; b < BANDS; b++) {
      const { from, to, tilt } = layout[b]!
      let sum = 0
      for (let k = from; k < to; k++) sum += power[k]!
      decibels[f * BANDS + b] = 10 * Math.log10(sum / (to - from) + 1e-20) + tilt
    }
  }
  return new TrackSpectrum(frames, scaleLevels(decibels))
}

/** Maps decibels to 0..255 against the track's loud end (REFERENCE_QUANTILE), RANGE_DB deep. */
export const scaleLevels = (decibels: Float32Array): Uint8Array => {
  // A strided sample is plenty for a quantile and keeps the sort small.
  const stride = Math.max(1, Math.floor(decibels.length / 20_000))
  const sample: number[] = []
  for (let i = 0; i < decibels.length; i += stride) sample.push(decibels[i]!)
  sample.sort((a, b) => a - b)
  const reference = sample[Math.min(sample.length - 1, Math.floor(sample.length * REFERENCE_QUANTILE))]!
  const out = new Uint8Array(decibels.length)
  // Digital silence everywhere: leave every bar down.
  if (reference < -150) return out
  for (let i = 0; i < decibels.length; i++) {
    const level = 1 + (decibels[i]! - reference) / RANGE_DB
    out[i] = Math.round(Math.max(0, Math.min(1, level)) * 255)
  }
  return out
}

/**
 * Expands a home reference at the start of `path`: `~`, `$HOME` or `${HOME}`, followed
 * by a slash or nothing. Settings sync between machines, so the `audioFile` option is
 * written home-relative; option values are not run through a shell, so the mod expands
 * it itself. Anything else, and any path when `home` is unknown, is returned unchanged.
 */
export const expandHome = (path: string, home: string | undefined): string => {
  if (!home) return path
  const match = /^(?:~|\$HOME|\$\{HOME\})(?=[\\/]|$)/.exec(path)
  return match ? home.replace(/[\\/]+$/, '') + path.slice(match[0].length) : path
}

const isWavName = (path: string): boolean => /\.(wav|wave)$/i.test(path)

/**
 * Reads and analyzes the audio file at `path`: directly when it is a PCM WAV, else
 * through `io.convert`. Rejects with a short reason a person can act on.
 */
export const loadTrack = async (io: TrackIo, path: string): Promise<TrackSpectrum> => {
  const readAs = async (file: string) => analyzeWav(io, file, await readWavFormat(io, file, await io.size(file)))
  if (isWavName(path)) {
    try {
      return await readAs(path)
    } catch (error) {
      // A compressed or odd WAV can still be converted; anything else stands.
      if (!(error instanceof UnsupportedAudio) || !io.convert || /too short/.test(error.message)) throw error
    }
  } else {
    // Fail on a missing file here, with its own message, rather than as a conversion error.
    await io.size(path)
  }
  if (!io.convert) throw new UnsupportedAudio('only PCM WAV can be read without ffmpeg')
  return readAs(await io.convert(path))
}

/** The bars' levels from a track, timed from when it started. */
export class TrackLevels {
  private readonly out: Float32Array

  constructor(
    private readonly track: TrackSpectrum,
    bars: number,
    private readonly startedAt: number,
  ) {
    this.out = new Float32Array(bars)
  }

  /** Target level per bar, 0..1; the array is reused between calls. */
  levels(): Float32Array {
    this.track.levelsAt(Date.now() - this.startedAt, this.out)
    return this.out
  }
}
