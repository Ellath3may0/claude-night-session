"""Rasterizes dumped Raster cells (ch, fg, bg words) into PNG stills and GIFs, the way a
truecolor terminal would draw them.

Usage: render.py <scene> png <out.png> [frame] | render.py <scene> gif <out.gif>
Reads frames/<scene>.json written by dump.ts. Fonts: MONO_FONT (Cascadia Mono by
default) and KANA_FONT (Yu Gothic, for the halfwidth katakana signs).
"""
import base64
import json
import os
import struct
import sys

from PIL import Image, ImageDraw, ImageFont

CW, CH = 8, 16
DEFAULT = 0x01000000
TERM_BG = 0x0C0A10
TERM_FG = 0xE6F1FF
MONO = ImageFont.truetype(os.environ.get("MONO_FONT", "C:/Windows/Fonts/CascadiaMono.ttf"), 13)
KANA = ImageFont.truetype(os.environ.get("KANA_FONT", "C:/Windows/Fonts/YuGothM.ttc"), 14)

HEAVY = {  # heavy box drawing: (up, down, left, right)
    0x2501: (0, 0, 1, 1), 0x2503: (1, 1, 0, 0), 0x250F: (0, 1, 0, 1),
    0x2513: (0, 1, 1, 0), 0x2517: (1, 0, 0, 1), 0x251B: (1, 0, 1, 0),
}


def rgb(c, fallback):
    if c == DEFAULT:
        c = fallback
    return ((c >> 16) & 255, (c >> 8) & 255, c & 255)


def mix(a, b, t):
    return tuple(round(x * (1 - t) + y * t) for x, y in zip(a, b))


def draw_cell(d, x, y, ch, fg, bg):
    px, py = x * CW, y * CH
    fgc, bgc = rgb(fg, TERM_FG), rgb(bg, TERM_BG)
    d.rectangle([px, py, px + CW - 1, py + CH - 1], fill=bgc)
    if ch == 0x20:
        return
    if ch == 0x2580:
        d.rectangle([px, py, px + CW - 1, py + CH // 2 - 1], fill=fgc)
    elif 0x2581 <= ch <= 0x2588:
        h = round(CH * (ch - 0x2580) / 8)
        d.rectangle([px, py + CH - h, px + CW - 1, py + CH - 1], fill=fgc)
    elif 0x2591 <= ch <= 0x2593:
        d.rectangle([px, py, px + CW - 1, py + CH - 1], fill=mix(bgc, fgc, (ch - 0x2590) / 4))
    elif ch in HEAVY:
        up, down, left, right = HEAVY[ch]
        cx, cy = px + CW // 2 - 1, py + CH // 2 - 1
        if left: d.rectangle([px, cy, cx + 1, cy + 1], fill=fgc)
        if right: d.rectangle([cx, cy, px + CW - 1, cy + 1], fill=fgc)
        if up: d.rectangle([cx, py, cx + 1, cy + 1], fill=fgc)
        if down: d.rectangle([cx, cy, cx + 1, py + CH - 1], fill=fgc)
    else:
        font = KANA if 0xFF61 <= ch <= 0xFF9F else MONO
        d.text((px + CW / 2, py + CH / 2), chr(ch), font=font, fill=fgc, anchor="mm")


def draw_raster(d, b64, columns, rows, top):
    words = struct.unpack(f"<{columns * rows * 3}I", base64.b64decode(b64))
    for r in range(rows):
        for c in range(columns):
            i = (r * columns + c) * 3
            draw_cell(d, c, top + r, words[i], words[i + 1], words[i + 2])


def draw_text(d, text, row, color):
    for i, ch in enumerate(text):
        draw_cell(d, i, row, ord(ch), color, DEFAULT)


def lines(handle):
    return [
    (f"{handle.replace(' ', '_')}@n30n-d1str1ct:~$ ./jack_in --deck=console --ice=bypass", 0x00F0FF),
    ("[ LINK ] neural uplink 98.6% · ICE: purring · daemons: 1 cat · 0x3F04 · type to jack in_", 0x7F8AA8),
    # The place is redacted on purpose: these pictures are public.
    ("[ ENV  ] night · light rain 7°C · ██████, ██ · winter", 0x7F8AA8),
    ]


def frame_image(data, f, band):
    columns, rows = data["columns"], data["rows"]
    fr = data["frames"][f]
    text_lines = lines(data["handle"])
    extra = (data["analyzerRows"] + len(text_lines)) if band else 0
    img = Image.new("RGB", (columns * CW, (rows + extra) * CH), rgb(TERM_BG, 0))
    d = ImageDraw.Draw(img)
    top = 0
    if band:
        draw_raster(d, fr["analyzer"], columns, data["analyzerRows"], 0)
        top = data["analyzerRows"]
    draw_raster(d, fr["city"], columns, rows, top)
    if band:
        for i, (text, color) in enumerate(text_lines):
            draw_text(d, text[:columns], top + rows + i, color)
    return img


def main():
    name, mode, out = sys.argv[1], sys.argv[2], sys.argv[3]
    data = json.load(open(f"frames/{name}.json"))
    band = data["frames"][0].get("analyzer") is not None
    if mode == "png":
        frame_image(data, int(sys.argv[4]) if len(sys.argv) > 4 else 0, band).save(out, optimize=True)
        return
    frames = [frame_image(data, f, band) for f in range(len(data["frames"]))]
    # One shared palette (no dithering) so gradients do not crawl between frames.
    sample = Image.new("RGB", (frames[0].width, frames[0].height * 4))
    for k, f in enumerate(frames[:: max(1, len(frames) // 4)][:4]):
        sample.paste(f, (0, k * frames[0].height))
    palette = sample.quantize(colors=255, method=Image.Quantize.MEDIANCUT)
    quantized = [f.quantize(palette=palette, dither=Image.Dither.NONE) for f in frames]
    quantized[0].save(out, save_all=True, append_images=quantized[1:], duration=80, loop=0, optimize=True, disposal=1)


main()
