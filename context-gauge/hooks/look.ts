// The three looks. Terminal, and every look inside a terminal, is drawn in
// characters with the colors it has always had. Classic and Minimal elsewhere
// are drawn with the app's own elements in the person's theme colors.

import type { RenderSurface } from 'claude-code'

import type { Entry, LookStyle, TextSize } from '../types'
import type { Level } from './format'

export type Palette = Record<Level, string | undefined> & { accent: string; rule: string }

const CHARACTERS: Record<LookStyle, Palette> = {
  classic: { ok: '#2f8a57', warn: '#c47f0e', hot: '#b8322a', accent: '#c96442', rule: '#4a4d55' },
  minimal: { ok: '#8aa892', warn: '#c8a66e', hot: '#c98585', accent: '#a39bd6', rule: '#4a4d55' },
  terminal: { ok: '#2f8a57', warn: '#c47f0e', hot: '#b8322a', accent: '#c96442', rule: '#4a4d55' },
}

// Theme keys, so light, dark and custom themes all read right.
const THEMED: Palette = { ok: 'success', warn: 'warning', hot: 'error', accent: 'claude', rule: 'promptBorder' }

export const isCharacters = (surface: RenderSurface, style: LookStyle) => surface === 'terminal' || style === 'terminal'

// Minimal stays without color until something needs you.
export const paletteOf = (surface: RenderSurface, style: LookStyle): Palette =>
  isCharacters(surface, style) ? CHARACTERS[style] : style === 'minimal' ? { ...THEMED, ok: undefined } : THEMED

// The figures' text size and the notes' beside them, one step apart.
export const TEXT = {
  s: { value: 'footnote', note: 'caption' },
  m: { value: 'body', note: 'footnote' },
  l: { value: 'heading', note: 'body' },
} as const satisfies Record<TextSize, { value: string; note: string }>

// How much room a character takes at each size, in the surface's cells.
export const ROOM: Record<TextSize, number> = { s: 0.88, m: 1, l: 1.18 }

export const entryColor = (x: Entry, c: Palette) =>
  x.status === 'ok' ? (c.ok ?? c.rule) : x.status === 'error' ? c.hot : x.status === 'stopped' ? c.warn : c.accent
