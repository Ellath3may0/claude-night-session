/**
 * Night Session: a Claude look built from this machine's Windows theme.
 *
 * Source material:
 *   - Windows is in dark mode (apps + system), transparency on.
 *   - Accent color #881798, accent palette #EFACF2 / #D95BE6 / #AB1DBE / #881798 / #5B0C6D / #3F0451.
 *   - Wallpaper: a black and white mixing console, faders up.
 *
 * What it sets (desktop and mobile apps; the terminal draws no looks):
 *   - colors:   console-black grays tinted toward the accent hue, accent-purple roles.
 *   - backdrop: an SVG scene of a fader bank with slow VU meters, a scrolling waveform,
 *               and a cat on the desk who blinks now and then.
 *   - sound:    a quiet purr (brown noise through a lowpass with a ~24 Hz tremolo) under
 *               sparse console crackle, plus small cues.
 *   - style:    channel-strip message boxes, mono tool rows.
 *
 * Every optional part (sound, style) falls back cleanly: if the build refuses one, the
 * look is set again without it, so the colors and scene always land.
 */
import type { Register, ThemeSetArgs, ThemeSound, ThemeStyle } from 'claude-code'

import { ENV_COMMAND, JACK_IN_COMMAND, registerBand, SEASON_COMMAND } from './band'
import { makeColors } from './make-colors.js'

/** The Windows accent palette, lightest to darkest, read from the registry. */
const ACCENT = {
  light: '#efacf2',
  bright: '#d95be6',
  mid: '#ab1dbe',
  base: '#881798',
  deep: '#5b0c6d',
  deepest: '#3f0451',
} as const

// Dark only: the system is dark everywhere, so the look commits to it.
const { theme, problems } = makeColors({
  label: 'Night Session',
  only: 'dark',
  roles: {
    accent: ACCENT.bright,
    danger: '#e5484d',
    success: '#4cc38a',
    warning: '#e2a336',
    pro: '#8e7cf0',
  },
  dark: {
    gray: {
      anchors: {
        // Console chassis black, nudged toward the accent hue a few percent per step.
        'surface-0': '#121014',
        'surface-1': '#18151b',
        'surface-2': '#1e1a22',
        'surface-3': '#241f29',
        'text-primary': '#f1eaf3',
        'text-secondary': '#cdc2d2',
        'text-muted': '#a497aa',
      },
    },
    git: {
      added: '#4cc38a',
      removed: '#e5484d',
      modified: '#e2a336',
      merged: ACCENT.bright,
    },
  },
})

/**
 * The backdrop scene. Pure vector, CSS-animated, slow enough never to flash.
 * Layout keeps the middle (words) and foot (message box) clear: faders on the left edge,
 * the cat in the top-right corner, a waveform along the top.
 */
const SCENE = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice">
<style>
.m{transform-box:fill-box;transform-origin:50% 100%;animation:vu 5s ease-in-out infinite alternate}
.m2{animation-duration:6.5s;animation-delay:-2s}
.m3{animation-duration:4.2s;animation-delay:-1s}
.m4{animation-duration:7s;animation-delay:-3s}
.m5{animation-duration:5.6s;animation-delay:-4s}
@keyframes vu{0%{transform:scaleY(.35)}40%{transform:scaleY(.7)}100%{transform:scaleY(.5)}}
.f{animation:ride 18s ease-in-out infinite alternate}
.f2{animation-duration:23s;animation-delay:-6s}
.f3{animation-duration:15s;animation-delay:-9s}
@keyframes ride{0%{transform:translateY(0)}100%{transform:translateY(-60px)}}
.wave{animation:scroll 30s linear infinite}
@keyframes scroll{0%{transform:translateX(0)}100%{transform:translateX(-400px)}}
.eye{transform-box:fill-box;transform-origin:50% 50%;animation:blink 9s infinite}
@keyframes blink{0%,94%,100%{transform:scaleY(1)}96%{transform:scaleY(.1)}}
.tail{transform-box:fill-box;transform-origin:0% 100%;animation:swish 7s ease-in-out infinite alternate}
@keyframes swish{0%{transform:rotate(-6deg)}100%{transform:rotate(8deg)}}
</style>
<defs>
<linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
<stop offset="0" stop-color="#17101b"/><stop offset=".55" stop-color="#110e13"/><stop offset="1" stop-color="#1a0a20"/>
</linearGradient>
<radialGradient id="glow" cx=".85" cy=".1" r=".6">
<stop offset="0" stop-color="#881798" stop-opacity=".28"/><stop offset="1" stop-color="#881798" stop-opacity="0"/>
</radialGradient>
<linearGradient id="meter" x1="0" y1="1" x2="0" y2="0">
<stop offset="0" stop-color="#5b0c6d"/><stop offset=".7" stop-color="#ab1dbe"/><stop offset="1" stop-color="#efacf2"/>
</linearGradient>
</defs>
<rect width="1600" height="1000" fill="url(#bg)"/>
<rect width="1600" height="1000" fill="url(#glow)"/>
<!-- waveform along the top -->
<g opacity=".35"><g class="wave">
<path fill="none" stroke="#d95be6" stroke-width="2" d="M0 70 C50 40 50 100 100 70 S150 40 200 70 S250 100 300 70 S350 40 400 70 S450 100 500 70 S550 40 600 70 S650 100 700 70 S750 40 800 70 S850 100 900 70 S950 40 1000 70 S1050 100 1100 70 S1150 40 1200 70 S1250 100 1300 70 S1350 40 1400 70 S1450 100 1500 70 S1550 40 1600 70 S1650 100 1700 70 S1750 40 1800 70 S1850 100 1900 70 S1950 40 2000 70"/>
</g></g>
<!-- fader bank, pinned to the left edge -->
<svg x="0" y="0" width="1600" height="1000" viewBox="0 0 1600 1000" preserveAspectRatio="xMinYMid meet">
<g opacity=".55">
<rect x="30" y="220" width="250" height="560" rx="10" fill="#0d0b0e" stroke="#2a2330"/>
<g stroke="#3a3140" stroke-width="2">
<path d="M70 300V700M120 300V700M170 300V700M220 300V700"/>
</g>
<g fill="#4a3f50">
<path d="M58 340h8M58 400h8M58 460h8M58 520h8M58 580h8M58 640h8" stroke="#4a3f50"/>
</g>
<g fill="url(#meter)">
<rect class="m" x="248" y="300" width="8" height="400" rx="2"/>
<rect class="m m2" x="260" y="300" width="8" height="400" rx="2"/>
</g>
<g fill="#cfc6d4">
<g class="f"><rect x="56" y="540" width="28" height="40" rx="4"/><rect x="56" y="558" width="28" height="3" fill="#121014"/></g>
<g class="f f2"><rect x="106" y="500" width="28" height="40" rx="4"/><rect x="106" y="518" width="28" height="3" fill="#121014"/></g>
<g class="f f3"><rect x="156" y="560" width="28" height="40" rx="4"/><rect x="156" y="578" width="28" height="3" fill="#121014"/></g>
<g class="f f2"><rect x="206" y="480" width="28" height="40" rx="4" fill="#d95be6"/><rect x="206" y="498" width="28" height="3" fill="#121014"/></g>
</g>
<g fill="url(#meter)" opacity=".8">
<rect class="m m3" x="64" y="230" width="12" height="55" rx="2"/>
<rect class="m m4" x="114" y="230" width="12" height="55" rx="2"/>
<rect class="m m5" x="164" y="230" width="12" height="55" rx="2"/>
<rect class="m" x="214" y="230" width="12" height="55" rx="2"/>
</g>
</g>
</svg>
<!-- a cat on the desk, pinned to the top-right corner -->
<svg x="0" y="0" width="1600" height="1000" viewBox="0 0 1600 1000" preserveAspectRatio="xMaxYMin meet">
<g transform="translate(1380 120)" fill="#08060a">
<path class="tail" d="M120 150 C170 150 185 110 170 80 C165 70 158 74 162 84 C172 110 158 135 118 138Z"/>
<path d="M40 160 C30 110 45 70 75 62 C105 70 125 110 118 160Z"/>
<path d="M50 70 L46 22 L68 48 L82 48 L104 22 L100 70 C95 92 55 92 50 70Z"/>
<rect x="20" y="158" width="130" height="6" rx="3" fill="#2a2330"/>
<g fill="#d95be6">
<ellipse class="eye" cx="64" cy="62" rx="5" ry="4"/>
<ellipse class="eye" cx="86" cy="62" rx="5" ry="4"/>
</g>
</g>
</svg>
</svg>`

/** A purr under faint console crackle, and small cues. Quiet: it runs for hours. */
const SOUND: ThemeSound = {
  ambience: {
    layers: [
      // The purr: brown rumble, lowpassed, pulsed at a cat's ~24 Hz.
      { wave: 'brown', drone: true, gain: 0.18, filter: { type: 'lowpass', hz: 180, to: 260 }, tremolo: { hz: 24, depth: 0.7 } },
      // Room tone off a warm console.
      { wave: 'pink', drone: true, gain: 0.04, filter: { type: 'lowpass', hz: 900 } },
      // The odd crackle, like a pot that needs cleaning.
      { wave: 'crackle', scatter: 0.15, gain: 0.08, filter: { type: 'highpass', hz: 2000 }, release: 0.05 },
    ],
    reverb: 0.2,
  },
  cues: {
    send: { layers: [{ wave: 'sine', notes: ['C5'], glide: 5, gain: 0.25, release: 0.15 }] },
    tool: { layers: [{ wave: 'triangle', notes: ['G5'], gain: 0.08, release: 0.05 }] },
    done: { layers: [{ wave: 'bell', notes: ['E5', 'G5', 'B5'], step: 0.09, gain: 0.25, release: 0.8 }], reverb: 0.35 },
    // A rising "mrrp?" for a question.
    ask: { layers: [{ wave: 'triangle', notes: ['A4', 'E5'], step: 0.1, glide: 3, gain: 0.25, release: 0.2 }] },
    // A small descending "mew" when something breaks.
    error: { layers: [{ wave: 'triangle', notes: ['E5'], glide: -7, gain: 0.25, attack: 0.02, release: 0.35 }] },
    compact: { layers: [{ wave: 'pink', gain: 0.12, attack: 0.3, release: 0.6, filter: { type: 'lowpass', hz: 3000, to: 300 } }] },
    click: { layers: [{ wave: 'bell', notes: ['C5', 'D5', 'F5', 'G5', 'A5', 'C6'], gain: 0.15, release: 0.6 }] },
  },
}

/** Channel-strip messages: solid fills so words stay readable over the scene. */
const STYLE: ThemeStyle = {
  UserMessage: {
    backgroundColor: '#2a1230',
    borderColor: ACCENT.base,
    borderWidth: 1,
    radius: [12, 12, 2, 12],
    paddingX: 14,
    paddingY: 10,
    color: '#f6e9f8',
  },
  AssistantMessage: {
    backgroundColor: '#18151bf2',
    borderColor: '#2e2733',
    borderWidth: 1,
    radius: [2, 12, 12, 12],
    paddingX: 16,
    paddingY: 12,
    shadow: { y: 2, blur: 10, color: '#00000066' },
  },
  ToolUse: {
    fontFamily: ['code'],
    color: '#cdc2d2',
    backgroundColor: '#0d0b0ef0',
    borderColor: '#3a1442',
    borderWidth: 1,
    radius: 6,
    paddingX: 8,
  },
}

const BASE: ThemeSetArgs = {
  colors: theme,
  backdrop: { scene: 'night-session', glass: { blur: 18, tint: '#121014', opacity: 0.72 } },
}

export const register: Register = (on, options) => {
  // Terminal half: the spectrum analyzer band and boot banner.
  registerBand(on, options)

  on('session.start', async ($, e, next) => {
    await $.command.register(JACK_IN_COMMAND)
    await $.command.register(SEASON_COMMAND)
    await $.command.register(ENV_COMMAND)

    const unpainted = problems.find(line => line.startsWith("Desktop won't paint"))
    if (unpainted !== undefined) {
      $.ui.toast(unpainted)
    }

    // Try the full look, then shed the optional parts one at a time if the build refuses.
    const attempts: ThemeSetArgs[] = [
      { ...BASE, sound: SOUND, style: STYLE },
      { ...BASE, style: STYLE },
      BASE,
    ]
    // $.ui.log writes to the transcript unless told otherwise, so expected noise
    // goes to the debug log (`claude --debug`) and only a total failure is shown.
    let lastError: unknown
    let isSet = false
    for (const look of attempts) {
      try {
        const set = await $.theme.set(look)
        // The terminal never draws themes, so "not drawn" is the normal case there.
        if (!set.isDrawn) {
          $.ui.log(`night-session: theme not drawn: ${set.reason}`, { to: 'debug' })
        }
        isSet = true
        break
      } catch (error) {
        // A refused attempt is expected on older builds; the next, smaller look follows.
        lastError = error
        $.ui.log(`night-session: theme attempt refused: ${String(error)}`, { to: 'debug' })
      }
    }
    if (!isSet) {
      $.ui.log(`night-session: no theme could be set: ${String(lastError)}`)
    }

    return next(e)
  })

  // Draw the scene behind the conversation on the surfaces that draw looks.
  on('ui.render', { component: 'Backdrop' }, ($, e, next) => {
    if (e.surface !== 'desktop' && e.surface !== 'mobile') {
      return next(e)
    }
    const { Svg } = $.ui.resolve(e)
    return <Svg source={SCENE} alt="A dim mixing console with slow meters, and a cat watching from the corner" isInteractive />
  })
}
