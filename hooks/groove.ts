/**
 * A scripted "mix" for the spectrum analyzer: an approximation of how an analyzer looks
 * playing "boom" by bbno$. No audio is read; the song's arrangement is written out as
 * step patterns and each instrument paints its own slice of the spectrum.
 *
 * The approximation:
 *   - Bouncy trap-pop at TEMPO_BPM (tweak it if it feels off against the record).
 *   - 808 "BOOM" hits that flood the low end and ring out, a snappy clap on 2 and 4,
 *     8th-note hats with 16th rolls at phrase ends, a dense rap vocal in the low mids,
 *     and a plucky synth hook whose notes hop around the upper mids.
 *   - Arrangement loop: intro, hook, verse, a one-beat comedic dead stop, hook, outro.
 *
 * Timing comes from the wall clock, not frame count, so the groove stays in tempo when
 * frames are late. Envelopes are stateless: each frame looks back for the latest trigger
 * of every instrument and decays from it.
 */

/** Tempo of the approximation. */
export const TEMPO_BPM = 140
const STEPS_PER_BAR = 16
const STEP_MS = 60_000 / TEMPO_BPM / 4

/** One 16-step pattern as a string: 'x' hits, '.' rests. */
type Pattern = string

/** How one instrument sounds on the analyzer. */
interface Voice {
  /** Where in the spectrum it sits, 0 (lowest bar) to 1 (highest). */
  readonly center: number
  /** Gaussian width of that slice. */
  readonly width: number
  /** Decay time constant in ms. */
  readonly decayMs: number
  /** Peak contribution. */
  readonly gain: number
}

const VOICES = {
  sub: { center: 0.03, width: 0.09, decayMs: 420, gain: 1.0 }, // 808 body, rings out
  punch: { center: 0.16, width: 0.08, decayMs: 70, gain: 0.55 }, // 808 attack harmonic
  clap: { center: 0.52, width: 0.17, decayMs: 110, gain: 0.7 },
  hat: { center: 0.9, width: 0.09, decayMs: 45, gain: 0.55 },
  vocal: { center: 0.33, width: 0.12, decayMs: 90, gain: 0.5 },
  pluck: { center: 0.6, width: 0.035, decayMs: 160, gain: 0.6 }, // center moves per note
} as const satisfies Record<string, Voice>
type VoiceName = keyof typeof VOICES

/** One arrangement section: which pattern each voice plays, per bar. */
interface Section {
  readonly name: string
  readonly bars: number
  readonly patterns: Partial<Record<VoiceName, Pattern>>
  /** Hats double to 16ths in the last beat of every Nth bar (0 = never). */
  readonly rollEvery?: number
  /** Silence from this step of the last bar on: the dead stop before a drop. */
  readonly stopAtStep?: number
}

const HOOK_808: Pattern = 'x..x..x...x.....'
const VERSE_808: Pattern = 'x.....x...x..x..'
const CLAP: Pattern = '....x.......x...'
const HATS: Pattern = 'x.x.x.x.x.x.x.x.'
const RAP: Pattern = 'xx.xx.xxx.xx.xxx'
const CHANT: Pattern = 'x..x..x.........' // "BOOM ... BOOM ... BOOM"
const PLUCK: Pattern = 'x..x..x...x.x...'

const SECTIONS: readonly Section[] = [
  { name: 'intro', bars: 4, patterns: { pluck: PLUCK, hat: 'x...x...x...x...' } },
  {
    name: 'hook',
    bars: 8,
    patterns: { sub: HOOK_808, punch: HOOK_808, clap: CLAP, hat: HATS, vocal: CHANT, pluck: PLUCK },
    rollEvery: 2,
  },
  {
    name: 'verse',
    bars: 16,
    patterns: { sub: VERSE_808, punch: VERSE_808, clap: CLAP, hat: HATS, vocal: RAP },
    rollEvery: 4,
    stopAtStep: 12,
  },
  {
    name: 'hook',
    bars: 8,
    patterns: { sub: HOOK_808, punch: HOOK_808, clap: CLAP, hat: HATS, vocal: CHANT, pluck: PLUCK },
    rollEvery: 2,
  },
  { name: 'outro', bars: 4, patterns: { pluck: PLUCK, sub: 'x...............' } },
]
const LOOP_BARS = SECTIONS.reduce((n, s) => n + s.bars, 0)
const LOOP_STEPS = LOOP_BARS * STEPS_PER_BAR

/** The hook melody as offsets of the pluck's spectral position, one per pluck hit. */
const MELODY = [0, 0.08, 0.04, 0.12, 0.08, 0, 0.04, -0.04] as const

/** Looks up section and in-section position for an absolute loop step. */
const locate = (loopStep: number): { section: Section; bar: number; step: number } => {
  let bar = Math.floor(loopStep / STEPS_PER_BAR)
  const step = loopStep % STEPS_PER_BAR
  for (const section of SECTIONS) {
    if (bar < section.bars) return { section, bar, step }
    bar -= section.bars
  }
  return { section: SECTIONS[0]!, bar: 0, step }
}

/** Whether `voice` triggers on absolute loop step `loopStep`. */
const triggers = (voice: VoiceName, loopStep: number): boolean => {
  const { section, bar, step } = locate(loopStep)
  if (section.stopAtStep !== undefined && bar === section.bars - 1 && step >= section.stopAtStep) return false
  const pattern = section.patterns[voice]
  if (!pattern) return false
  if (voice === 'hat' && section.rollEvery && (bar + 1) % section.rollEvery === 0 && step >= 12) return true
  return pattern[step] === 'x'
}

/** Lookback limit when hunting for a voice's latest trigger. */
const MAX_LOOKBACK = STEPS_PER_BAR

/**
 * Produces per-bar target levels for the analyzer from the scripted song.
 * Profiles are precomputed for the bar count, so a frame is a few multiply-adds per bar.
 */
export class BoomGroove {
  private readonly profiles: Record<VoiceName, Float32Array>
  private readonly startedAt = Date.now()
  private readonly out: Float32Array

  readonly bars: number

  constructor(bars: number) {
    this.bars = bars
    this.out = new Float32Array(bars)
    const make = (v: Voice) => Float32Array.from({ length: bars }, (_, i) => this.gauss(i, v.center, v.width))
    this.profiles = {
      sub: make(VOICES.sub),
      punch: make(VOICES.punch),
      clap: make(VOICES.clap),
      hat: make(VOICES.hat),
      vocal: make(VOICES.vocal),
      pluck: make(VOICES.pluck), // unused for pluck: its center moves, see below
    }
  }

  private gauss(i: number, center: number, width: number): number {
    const x = i / Math.max(1, this.bars - 1)
    return Math.exp(-((x - center) ** 2) / (2 * width * width))
  }

  /** Envelope of a voice right now: decay from its latest trigger, plus which step that was. */
  private envelope(voice: VoiceName, nowStep: number, stepFrac: number): { env: number; at: number } {
    for (let back = 0; back < MAX_LOOKBACK; back++) {
      const s = (((nowStep - back) % LOOP_STEPS) + LOOP_STEPS) % LOOP_STEPS
      if (triggers(voice, s)) {
        const ms = (back + stepFrac) * STEP_MS
        return { env: Math.exp(-ms / VOICES[voice].decayMs), at: s }
      }
    }
    return { env: 0, at: -1 }
  }

  /** Name of the section playing right now (handy for debugging). */
  get section(): string {
    return locate(this.position().step).section.name
  }

  private position(): { step: number; frac: number } {
    const steps = (Date.now() - this.startedAt) / STEP_MS
    return { step: Math.floor(steps) % LOOP_STEPS, frac: steps % 1 }
  }

  /**
   * Target level per bar, 0..1 before scaling. The returned array is reused between
   * calls; copy it if you need to keep it.
   */
  levels(): Float32Array {
    const { step, frac } = this.position()
    this.out.fill(0)
    for (const voice of Object.keys(VOICES) as VoiceName[]) {
      const { env, at } = this.envelope(voice, step, frac)
      if (env < 0.01) continue
      const gain = VOICES[voice].gain * env
      if (voice === 'pluck') {
        // The melody note picks where the pluck lands.
        const center = VOICES.pluck.center + MELODY[(at >> 1) % MELODY.length]!
        for (let i = 0; i < this.bars; i++) this.out[i] += gain * this.gauss(i, center, VOICES.pluck.width)
        continue
      }
      const profile = this.profiles[voice]
      for (let i = 0; i < this.bars; i++) this.out[i] += gain * profile[i]!
    }
    // A little hiss so the silence between hits still breathes.
    for (let i = 0; i < this.bars; i++) this.out[i] = Math.min(1, this.out[i]! + Math.random() * 0.04)
    return this.out
  }
}
