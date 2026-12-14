# Night Session

A cyberpunk theme mod for [Claude Code](https://claude.com/claude-code). It adds a spectrum analyzer with a cat in headphones above your prompt, and a boot banner that's a living neon megacity. The city follows the real time of day, weather, season and location.

![Night Session boot banner: a spectrum analyzer with a headphone-wearing cat above an animated neon city in the rain, "your-handle" on a holographic billboard](docs/media/hero.gif)

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install night-session --marketplace Ellath3may0/claude-night-session
```

From a shell:

```sh
claude plugin install night-session --marketplace Ellath3may0/claude-night-session
```

Answer `y` to add the marketplace, then press Enter to install for your user. It's active straight away.

In the desktop app, where `/plugin` doesn't run, click **+** next to the prompt box, then **Plugins**, **Add marketplace** with `Ellath3may0/claude-night-session`, then **Add plugin**.

## What you get

**In the terminal**, above the prompt:

- **Spectrum analyzer.** It plays a scripted approximation of the feel of "boom" by bbno$, or [a track of your own](#options). It idles quietly, goes to full volume while Claude works, and kicks on every tool call.
- **A cat in headphones.** It sits on the meter bridge, has moods, reacts to your prompts, and dresses for the season (earmuffs in winter, shades in summer). It can be [turned off](#options).
- **Boot banner.** A neon megacity with a handle on a glitching holo-billboard, five layers of skyline, katakana signs, air traffic, searchlights and a blimp. It shows until your first prompt. `/jack-in` brings it back.

**On desktop and mobile:** a console-black and accent-purple look, with a mixing-console backdrop, slow VU meters, a quiet purr, and channel-strip message styling.

## The city follows the real world

| | |
| :---: | :---: |
| ![A night thunderstorm: heavy slanted rain and a lightning flash behind the towers](docs/media/night-storm.gif) | ![A winter night: snowfall, snow on the roofs and a white street](docs/media/night-snow.gif) |
| **Thunderstorm:** wind-driven rain, lightning behind the skyline | **Snow:** heavier with intensity, settles on roofs and the street |
| ![A clear summer night: stars, fireworks bursting behind the towers, fireflies](docs/media/summer-night.gif) | ![Dusk in fall: a burning orange horizon, the sun setting, leaves tumbling](docs/media/dusk-fall.gif) |
| **Summer night:** stars, fireworks, fireflies | **Fall dusk:** the sun setting into an orange haze, falling leaves |
| ![Daytime: a smog-blue sky with clouds drifting on the wind past the sun](docs/media/day-cloudy.gif) | ![Daytime smoke haze: an amber smog over the city with the neon cutting through](docs/media/day-haze.gif) |
| **Partly cloudy day:** clouds drift with the real wind speed | **Smoke haze:** amber smog from smoke, dust or ash, neon cutting through |

- **Time of day.** Dawn, day, dusk and night are worked out from the real sunrise and sunset where you are. Through each twilight the sky fades from one to the next over about 80 minutes instead of jumping. The sun moves east to west during the day, and at night the moon shows its actual phase.
- **Weather.** Clear, cloudy, overcast, haze (smoke, dust, ash), fog, drizzle, rain, sleet (freezing rain, ice pellets, hail), snow and thunderstorms. Rain and snow get heavier with intensity, and the wind slants them.
- **Season.** Seasons go by the calendar and flip for the southern hemisphere. Each one has its own neon palette and extras: cherry blossoms, fireflies and fireworks, falling leaves, snow-capped roofs.
- **No signal?** If it's offline or location is off, each season falls back to a look of its own.

<details>
<summary><b>Every look</b> (stills)</summary>

| | |
| :---: | :---: |
| ![](docs/media/night-rain.png) night · rain (classic) | ![](docs/media/dawn-clear.png) dawn · spring |
| ![](docs/media/day-cloudy.png) day · partly cloudy | ![](docs/media/dusk-fall.png) dusk · fall |
| ![](docs/media/night-snow.png) night · snow | ![](docs/media/night-storm.png) night · thunderstorm |
| ![](docs/media/night-fog.png) night · fog | ![](docs/media/day-haze.png) day · smoke haze |
| ![](docs/media/summer-night.png) summer night | ![](docs/media/night-sleet.png) night · sleet |

</details>

## Commands

| Command | What it does |
| --- | --- |
| `/jack-in` | Replay the boot banner |
| `/env` | Show the current environment, e.g. `dusk · light rain 7°C · <your city> · winter`, and where the data came from |
| `/env time <auto\|dawn\|day\|dusk\|night>` | Lock the time of day, or `auto` to follow the sun |
| `/env weather <auto\|clear\|cloudy\|overcast\|haze\|fog\|drizzle\|rain\|sleet\|snow\|storm>` | Lock the weather |
| `/env location <auto\|off\|city name>` | Find your location by IP (`auto`), set a city, or turn location off |
| `/env refresh` | Fetch fresh weather now |
| `/season <auto\|winter\|spring\|summer\|fall\|classic>` | Lock the palette, or follow the calendar |

## Where the weather comes from

Weather comes from the first source that answers:

1. **[National Weather Service](https://www.weather.gov/documentation/services-web-api)** (US only). It reads the nearest station's latest observation: the real reported weather with light / moderate / heavy intensity, cloud layers, wind and temperature. If the station has gone quiet, it uses the forecast for the current hour.
2. **[Open-Meteo](https://open-meteo.com/)**, which covers anywhere in the world. It's used outside the US or when NWS is down.

Both are free and need no API key. Results are cached and shared across sessions: your location for a day, the weather for 15 minutes, NWS's forecast-area lookup for a week. Having lots of sessions open doesn't mean lots of requests.

### Privacy

- **Location.** With location on `auto` (the default), the mod sends your public IP to [ipwho.is](https://ipwho.is) (with [ipapi.co](https://ipapi.co) as a backup) to find your rough location. If you'd rather not, `/env location <city>` sends only the city name you type, through Open-Meteo's place search, and `/env location off` turns location off entirely.
- **Coordinates** are rounded to about 1 km before they're saved or sent to a weather service.
- **Storage.** Nothing leaves your machine apart from these lookups. Your settings and the cache live in the mod's own local store.
- **Untrusted responses.** Everything a service sends back is checked field by field, and text is cleaned before it's drawn in your terminal. Only links that stay on `api.weather.gov` are followed.

## Make it yours

### Options

Set at install, or any time in Claude Code's config menu (each one has a row there; a change reloads the mod):

| Option | Default | What it does |
| --- | --- | --- |
| **Billboard handle** (`handle`) | `your-handle` | The name on the billboard and the banner's prompt line. |
| **Show the cat** (`showCat`) | on | The cat on the analyzer. Off gives the bars the full width. |
| **Visualizer audio file** (`audioFile`) | empty | A track for the analyzer to follow instead of the built-in groove. |

**Using your own track.** Give the path of an audio file: absolute, or home-relative with `~/`, `$HOME/` or `${HOME}/` (handy when settings sync between machines). The mod analyzes it once when the band first draws (a 5-minute song takes under a second, and the built-in groove plays meanwhile), then the bars show its real spectrum in time, on a loop, up to 20 minutes of it.

- **WAV** (PCM 8/16/24/32-bit or 32/64-bit float, any channel count) is read directly, with nothing else needed.
- **Anything else** (mp3, flac, ogg, m4a, a compressed WAV) needs [ffmpeg](https://ffmpeg.org/) on your `PATH`. It's converted once to a mono WAV in the mod's own data folder.
- **The mod doesn't play the audio.** A terminal has no player the mod can drive, so play the song yourself alongside it. The bars start the loop when the analysis finishes, so they won't be beat-locked to your player.
- **If the file can't be used**, the transcript gets one line saying why, and the built-in groove plays instead.

**In `settings.json`.** The options can also be written by hand under `pluginConfigs`, keyed by the mod's plugin id (`night-session@ellath3may0` when installed with the line in [Install](#install)). A change there takes effect on the next `/reload-plugins` or session:

```json
"pluginConfigs": {
  "night-session@ellath3may0": {
    "options": {
      "handle": "your-handle",
      "showCat": true,
      "audioFile": "~/Music/song.flac"
    }
  }
}
```

Leave out any option to keep its default.

### Your handle

The billboard says `your-handle` until you give it yours: set **Billboard handle** at install or in the config menu, and the city redraws with the new name.

Handles can use letters, digits, `-`, `_`, `.` and spaces, up to 16 characters. Uppercase is drawn in the same block letters, and anything else is left out. The block font lives in [`hooks/handle.ts`](hooks/handle.ts) as plain pixel art (`#` on, `.` off), so adding a glyph is a matter of drawing it.

## Developing

```sh
git clone https://github.com/Ellath3may0/claude-night-session.git
claude --plugin-dir ./claude-night-session      # run a session with your working copy

claude plugin validate ./claude-night-session   # what the engine would load or refuse
claude plugin test ./claude-night-session       # sun math, weather parsing, sources, painting every look
./claude-night-session/docs/render/make-media.sh  # regenerate the pictures in this README
```

The pictures are real frames from the mod's own scene code. They're rasterized the way a truecolor terminal draws them, with seeded randomness and a fake clock, so the same code always produces the same images. `make-media.sh` needs Node and Python 3, and installs esbuild and Pillow into a temporary folder only. On macOS and Linux, set `MONO_FONT` and `KANA_FONT` to a monospace font and a font with halfwidth katakana.

| File | Role |
| --- | --- |
| `hooks/register.tsx` | Entry: desktop look, sounds, commands |
| `hooks/band.tsx` | Terminal band: analyzer, banner, `/env`, refresh loop |
| `hooks/neon-city.ts`, `architecture.ts`, `ambient.ts` | The city: skyline, signs, billboard, traffic, searchlights |
| `hooks/environment.ts` | Sunrise and sunset, moon phase, weather codes, seasons. Pure, no I/O |
| `hooks/forecast.ts` | Location, caching, trying the weather sources in order |
| `hooks/nws.ts`, `open-meteo.ts`, `net.ts` | Weather sources and defensive parsing |
| `hooks/sky.ts`, `weather.ts`, `seasons.ts` | Sky colors and the weather and season effects |
| `hooks/handle.ts` | The billboard handle option and its block font |
| `hooks/cat.ts`, `groove.ts` | The cat and the song |
| `hooks/audio.ts` | The audio file source: WAV decoding, FFT analysis into bands |

## Credits

The `Raster` + `$.ui.blit` animation technique is adapted from the hacker-terminal mod in [CodySpooner/ClaudeCodeThemes](https://github.com/CodySpooner/ClaudeCodeThemes) (MIT). The analyzer, city, cat and weather are original. The groove is an approximation of the feel of "boom" by bbno$, scripted from scratch, with no audio or samples from the track.

## License

[MIT](LICENSE)
