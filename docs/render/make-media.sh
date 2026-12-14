#!/usr/bin/env sh
# Regenerates the README's pictures (docs/media) from the mod's own scene code.
# Needs node (npx) and python 3; installs esbuild and Pillow into a temp dir only.
# Randomness is seeded in dump.ts, so the output is reproducible.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
mod=$(cd "$here/../.." && pwd)
out="$mod/docs/media"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

mkdir -p "$work/src" "$work/frames" "$out"
cp "$mod"/hooks/*.ts "$mod"/hooks/*.tsx "$mod"/hooks/*.js "$work/src/"
# The dump needs the analyzer from band.tsx; export it from the copy only.
echo 'export { SpectrumAnalyzer }' >> "$work/src/band.tsx"
# The billboard shows the handle option's default from the manifest.
HANDLE=$(node -e "console.log(require(process.argv[1]).userConfig.handle.default)" "$mod/.claude-plugin/plugin.json")
export HANDLE
cp "$here/dump.ts" "$here/stub.ts" "$here/render.py" "$work/"
cd "$work"
npx --yes esbuild dump.ts --bundle --platform=node --format=esm --outfile=dump.mjs \
  --alias:claude-code=./stub.ts --jsx-factory=h --log-level=warning
python -m venv venv
py=venv/Scripts/python; [ -x "$py" ] || py=venv/bin/python
"$py" -m pip install -q pillow

for scene in night-rain dawn-clear day-cloudy dusk-fall night-snow night-storm night-fog day-haze summer-night night-sleet; do
  node dump.mjs "$scene" 100 18 60 1
  "$py" render.py "$scene" png "$out/$scene.png" 0
done
# Warm-up 100 frames (8 s) skips the song's 4-bar intro so the analyzer is in the hook.
node dump.mjs night-rain 120 22 100 60 band && "$py" render.py night-rain gif "$out/hero.gif"
# Warm-up 22 puts the storm's lightning mid-loop rather than on the seam.
node dump.mjs night-storm 100 18 22 60 && "$py" render.py night-storm gif "$out/night-storm.gif"
for scene in night-snow summer-night dusk-fall day-cloudy day-haze; do
  node dump.mjs "$scene" 100 18 40 60 && "$py" render.py "$scene" gif "$out/$scene.gif"
done
echo "media written to $out"
