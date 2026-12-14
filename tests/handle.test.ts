/** The billboard handle: the font, cleaning what the person typed, and padding. */
import { expect, test } from 'claude-code/testing'

import { FALLBACK_HANDLE, glyph, HANDLE_CHARACTERS, makeHandle, MAX_HANDLE_LENGTH, normalizeHandle } from '../hooks/handle'

test('the font still draws ellath3may0 exactly as the old hand-made glyphs did', async () => {
  // The glyphs band.tsx carried before the font was generalised.
  const OLD: Record<string, readonly [string, string]> = {
    e: ['█▀▀', '██▄'], l: ['█  ', '█▄▄'], a: ['▄▀█', '█▀█'], t: ['▀█▀', ' █ '], h: ['█ █', '█▀█'],
    '3': ['▀▀█', '▄██'], m: ['█▀▄▀█', '█ ▀ █'], y: ['█▄█', ' █ '], '0': ['█▀█', '█▄█'],
  }
  const handle = makeHandle('ellath3may0')
  const old = [0, 1].map(row => [...'ellath3may0'].map(c => OLD[c]![row]).join(' '))
  expect(handle.rows[0].trim()).toBe(old[0]!.trim())
  expect(handle.rows[1].trim()).toBe(old[1]!.trim())
})

test('every glyph folds to two rows of one width', async () => {
  for (const c of HANDLE_CHARACTERS) {
    const [top, bottom] = makeHandle(`a${c}a`).rows
    expect(top.length).toBe(bottom.length)
  }
  expect(glyph(['#.', '##', '..', '.#'])).toEqual(['█▄', ' ▄'])
})

test('what the person types is cleaned to what the font can draw', async () => {
  expect(normalizeHandle('NeTRunner_99')).toBe('netrunner_99')
  expect(normalizeHandle('\u001b[31mhax<script>')).toBe('31mhaxscript')
  expect(normalizeHandle('  ')).toBe(FALLBACK_HANDLE)
  expect(normalizeHandle(undefined)).toBe(FALLBACK_HANDLE)
  expect(normalizeHandle(42)).toBe(FALLBACK_HANDLE)
  expect(normalizeHandle('x'.repeat(40)).length).toBe(MAX_HANDLE_LENGTH)
})

test('short handles are padded so the billboard labels fit; long ones are not', async () => {
  const short = makeHandle('bob')
  expect(short.columns).toBe(28)
  expect(short.rows[0].length).toBe(28)
  const long = makeHandle('m'.repeat(MAX_HANDLE_LENGTH))
  expect(long.columns).toBe(MAX_HANDLE_LENGTH * 6 - 1)
})
