/**
 * The band's cat: sits at the right end of the spectrum analyzer wearing headphones,
 * and reacts to what the session is doing.
 *
 * Two rows, eight columns:
 *
 *     ╭─∧─∧─╮       headband over the ears
 *     ▐=^.^=▌~      ear cups either side of the face, tail on the right
 *
 * Moods (one at a time; timed moods fall back to the base mood when they run out):
 *   - idle      eyes open (o.o), slow blink, slow tail, an occasional ear twitch
 *   - vibing    while Claude works: happy eyes (^.^), mouth bops on the beat, cups
 *               glow with the bass, music notes drift out over the bars
 *   - sleepy    after a long idle: eyes shut (-.-), ears dim, z's float off, cups dim
 *   - surprised a beat after you send a prompt: (O o O) and a "!"
 *   - stretch   when a turn finishes: (>ω<), then back to idle
 *   - love      a random idle flourish: (^ω^) and a heart drifts off
 *   - nya       a rarer flourish: "nya~" drifts off across the bars
 *
 * Seasonal outfits (setTheme, from seasons.ts):
 *   - winter  the headphones are fluffy white earmuffs; flourishes throw snowflakes
 *   - spring  flourishes throw cherry blossoms
 *   - summer  shades (▀.▀) whenever its eyes would be open
 *   - fall    flourishes throw leaves
 *
 * Every tool call perks the ears and, while vibing, throws an extra note.
 *
 * All glyphs are single-width BMP characters, as Raster requires.
 */

import type { Theme } from './seasons'

export const CAT_WIDTH = 8

/** Frames at the band's 80ms tick. */
const SLEEP_AFTER = 560 // ~45s idle
const SURPRISE_FOR = 14
const STRETCH_FOR = 28
const FLOURISH_FOR = 30

const COLOR = {
  body: 0xefacf2,
  eyes: 0x05d9e8,
  band: 0xab1dbe,
  cupIdle: 0x881798,
  cupHot: 0x05d9e8,
  cupFlash: 0xff2a6d,
  muffIdle: 0xb8c4d8,
  muffHot: 0xffffff,
  perk: 0xffffff,
  alert: 0xfcee0a,
  fade: 0x3a1442,
} as const
const NOTE_COLORS = [0xff2a6d, 0x05d9e8, 0xfcee0a, 0xd95be6] as const

type Mood = 'idle' | 'vibing' | 'sleepy' | 'surprised' | 'stretch' | 'love' | 'nya'
type Particle = { x: number; row: 0 | 1; ch: number; color: number; age: number; life: number; speed: number }
export type Put = (x: number, y: number, glyph: number, fg: number) => void

const mix = (a: number, b: number, t: number): number => {
  const k = Math.max(0, Math.min(1, t))
  const ch = (s: number) => Math.round(((a >> s) & 0xff) * (1 - k) + ((b >> s) & 0xff) * k)
  return (ch(16) << 16) | (ch(8) << 8) | ch(0)
}
const code = (s: string) => s.charCodeAt(0)

/** The glyph and color a love flourish throws, by theme. */
const FLOURISH: Record<Theme, readonly [string, number]> = {
  classic: ['\u2665', 0xff2a6d], // ♥
  winter: ['*', 0xe8f0ff],
  spring: ['\u273f', 0xff8fc0], // ✿
  summer: ['\u2665', 0xff8a00],
  fall: ['\u2766', 0xff7a1a], // ❦
}

export class BandCat {
  private theme: Theme = 'classic'
  private frame = 0
  private mood: Mood = 'idle'
  /** Frame a timed mood ends at. */
  private moodUntil = 0
  private lastActivity = 0
  private wasWorking = false
  /** Frames left of an ear perk (tool call). */
  private perk = 0
  /** 0..1 glow of the ear cups, chasing the bass. */
  private cupGlow = 0
  private readonly particles: Particle[] = []
  private nextFlourish = 400 + Math.floor(Math.random() * 400)

  /** Dresses the cat for a season. */
  setTheme(theme: Theme): void {
    this.theme = theme
  }

  /** A tool call: ears perk; a note flies if the cat is vibing. */
  onToolCall(): void {
    this.perk = 6
    this.lastActivity = this.frame
    if (this.mood === 'vibing') this.emitNote()
  }

  /** The person sent a prompt: wake up startled. */
  onPrompt(): void {
    this.lastActivity = this.frame
    this.setMood('surprised', SURPRISE_FOR)
    this.emit('!', 0, COLOR.alert, 10, 0)
  }

  /**
   * Advances one frame.
   * @param isWorking whether Claude is mid-turn
   * @param bass 0..1 energy of the analyzer's low end
   */
  update(isWorking: boolean, bass: number): void {
    this.frame++
    const f = this.frame
    if (isWorking) this.lastActivity = f

    // Turn boundaries drive the base mood; timed moods play out first.
    if (isWorking && !this.wasWorking) this.setMood('vibing', 0)
    if (!isWorking && this.wasWorking) this.setMood('stretch', STRETCH_FOR)
    this.wasWorking = isWorking
    if (this.moodUntil > 0 && f >= this.moodUntil) {
      this.moodUntil = 0
      this.mood = isWorking ? 'vibing' : 'idle'
    }
    if (this.mood === 'idle' && f - this.lastActivity > SLEEP_AFTER) this.mood = 'sleepy'
    if (this.mood === 'sleepy' && f - this.lastActivity <= SLEEP_AFTER) this.mood = 'idle'

    // Idle flourishes, now and then.
    if (this.mood === 'idle' && f >= this.nextFlourish) {
      this.nextFlourish = f + 500 + Math.floor(Math.random() * 600)
      if (Math.random() < 0.7) {
        this.setMood('love', FLOURISH_FOR)
        const [glyph, color] = FLOURISH[this.theme]
        this.emit(glyph, 0, color, 40, 0.18)
      } else {
        this.setMood('nya', FLOURISH_FOR)
        ;[...'nya~'].forEach((c, i) => this.emit(c, 0, NOTE_COLORS[i % NOTE_COLORS.length]!, 45, 0.22, i - 3))
      }
    }

    // Mood-driven particles.
    if (this.mood === 'vibing' && (f % 14 === 0 || bass > 0.7)) this.emitNote()
    if (this.mood === 'sleepy' && f % 40 === 0) this.emit(f % 80 === 0 ? 'Z' : 'z', 0, 0x9a8fb0, 36, 0.1)

    // Cups chase the bass: fast up, slow down.
    const target = this.mood === 'sleepy' ? 0 : Math.min(1, bass * 1.4)
    this.cupGlow += (target - this.cupGlow) * (target > this.cupGlow ? 0.6 : 0.15)
    if (this.perk > 0) this.perk--

    for (const p of this.particles) {
      p.age++
      p.x -= p.speed
    }
    for (let i = this.particles.length - 1; i >= 0; i--) {
      if (this.particles[i]!.age >= this.particles[i]!.life) this.particles.splice(i, 1)
    }
  }

  /**
   * Draws the cat with its left edge at catX, and its particles drifting left from
   * there over whatever the analyzer drew.
   */
  draw(put: Put, catX: number): void {
    const f = this.frame
    for (const p of this.particles) {
      const x = Math.round(catX - 1 + p.x)
      if (x >= 0 && x < catX) put(x, p.row, p.ch, mix(p.color, COLOR.fade, (p.age / p.life) ** 2))
    }

    // Row 0: headband with the ears poking through; ears flash on a perk, dim asleep.
    const earColor =
      this.perk > 0 ? COLOR.perk : this.mood === 'sleepy' ? mix(COLOR.body, COLOR.fade, 0.5) : COLOR.body
    const isTwitching = this.mood === 'idle' && f % 170 < 3
    const ear = code('∧')
    const band = '╭─ ─ ─╮' // ╭─ ─ ─╮ with gaps for the ears
    for (let i = 0; i < 7; i++) if (band[i] !== ' ') put(catX + i, 0, band.charCodeAt(i), COLOR.band)
    put(catX + 2, 0, isTwitching ? code('‸') /* ‸ */ : ear, earColor)
    put(catX + 4, 0, ear, earColor)

    // Row 1: cups, whiskers, face, tail.
    const cup =
      this.theme === 'winter'
        ? mix(COLOR.muffIdle, COLOR.muffHot, this.cupGlow) // earmuffs: brighten, no neon
        : mix(COLOR.cupIdle, this.cupGlow > 0.85 ? COLOR.cupFlash : COLOR.cupHot, this.cupGlow)
    const [eyeL, mouth, eyeR] = this.face()
    put(catX, 1, code('▐'), cup) // ▐
    put(catX + 1, 1, code('='), COLOR.body)
    put(catX + 2, 1, eyeL, COLOR.eyes)
    put(catX + 3, 1, mouth, COLOR.body)
    put(catX + 4, 1, eyeR, COLOR.eyes)
    put(catX + 5, 1, code('='), COLOR.body)
    put(catX + 6, 1, code('▌'), cup) // ▌
    put(catX + 7, 1, this.tail(), COLOR.body)
  }

  /** Eye, mouth, eye for the current mood and moment. */
  private face(): [number, number, number] {
    const [eyeL, mouth, eyeR] = this.bareFace()
    // Summer shades cover any open eye; closed or startled eyes show as they are.
    const isOpen = (eye: number) => eye === code('o') || eye === code('^')
    if (this.theme === 'summer' && isOpen(eyeL)) return [code('\u2580'), mouth, code('\u2580')] // ▀ ▀
    return [eyeL, mouth, eyeR]
  }

  private bareFace(): [number, number, number] {
    const f = this.frame
    const omega = code('ω') // ω
    switch (this.mood) {
      case 'vibing': {
        const isBop = f % 8 < 4
        return [code('^'), isBop ? omega : code('.'), code('^')]
      }
      case 'sleepy':
        return [code('-'), code('.'), code('-')]
      case 'surprised':
        return [code('O'), code('o'), code('O')]
      case 'stretch':
        return [code('>'), omega, code('<')]
      case 'love':
      case 'nya':
        return [code('^'), omega, code('^')]
      default: {
        const isBlinking = f % 120 < 2
        return isBlinking ? [code('-'), code('.'), code('-')] : [code('o'), code('.'), code('o')]
      }
    }
  }

  /** The tail swishes; faster when vibing, still when asleep. */
  private tail(): number {
    if (this.mood === 'sleepy') return code('_')
    const period = this.mood === 'vibing' ? 4 : 14
    return [code('~'), code('∼') /* ∼ */, code('-'), code('∼')][Math.floor(this.frame / period) % 4]!
  }

  private setMood(mood: Mood, frames: number): void {
    this.mood = mood
    this.moodUntil = frames > 0 ? this.frame + frames : 0
  }

  private emitNote(): void {
    const ch = Math.random() < 0.5 ? '♪' : '♫' // ♪ ♫
    this.emit(ch, Math.random() < 0.7 ? 0 : 1, NOTE_COLORS[Math.floor(Math.random() * NOTE_COLORS.length)]!, 50, 0.5)
  }

  /** Queues a particle just left of the cat; offset (<= 0) lays a word's letters out leftward. */
  private emit(ch: string, row: 0 | 1, color: number, life: number, speed: number, offset = 0): void {
    if (this.particles.length > 24) return
    this.particles.push({ x: offset, row, ch: ch.charCodeAt(0), color, age: 0, life, speed })
  }
}
