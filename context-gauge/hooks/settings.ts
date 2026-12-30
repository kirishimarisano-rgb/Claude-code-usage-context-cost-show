// The settings: read from the plugin store, checked, changed and saved.

import type { EngineInterface } from 'claude-code'

import type { CompactMode, FooterMode, GaugeSettings, LookStyle, TextSize, WrapRule } from '../types'
import { cancelWrap, checkWrap } from './rules'
import { DEFAULTS, readMeter, readSettings, updateCompactAt, updateIsCollapsed, updateSettings } from './state'

export const STYLES: LookStyle[] = ['classic', 'minimal', 'terminal']
export const SIZES: TextSize[] = ['s', 'm', 'l']
export const COMPACT_MODES: CompactMode[] = ['off', 'remind', 'auto']
export const FOOTER_MODES: FooterMode[] = ['auto', 'on', 'off']

export const oneOf = <T,>(list: readonly T[], value: unknown): value is T => (list as readonly unknown[]).includes(value)

export const clampPercent = (n: number) => Math.max(30, Math.min(100, Math.round(n)))

const ruleOf = (value: unknown, fallback: WrapRule): WrapRule => {
  const r = value as Partial<WrapRule> | undefined
  return typeof r?.at === 'number' ? { isOn: r.isOn === true, at: clampPercent(r.at) } : fallback
}

// What the store holds, each part checked: a value from an older version, or
// one edited by hand, falls back alone.
async function savedSettings($: EngineInterface): Promise<GaugeSettings> {
  const saved = ((await $.store.get('settings')) ?? {}) as Partial<GaugeSettings>
  // 0.3 and before kept one wrap-up switch for both windows, and the footer apart.
  const old = (await $.store.get('wrap')) as { isOn?: boolean; atPercent?: number } | undefined
  const oldRule = old && { isOn: old.isOn, at: old.atPercent }
  const footer = saved.footer ?? (await $.store.get('footer'))
  const { compact, look, models } = saved
  return {
    wrap5h: ruleOf(saved.wrap5h ?? oldRule, DEFAULTS.wrap5h),
    wrap7d: ruleOf(saved.wrap7d ?? oldRule, DEFAULTS.wrap7d),
    compact:
      oneOf(COMPACT_MODES, compact?.mode) && typeof compact?.at === 'number'
        ? { mode: compact.mode, at: clampPercent(compact.at) }
        : DEFAULTS.compact,
    footer: oneOf(FOOTER_MODES, footer) ? footer : DEFAULTS.footer,
    look: {
      style: oneOf(STYLES, look?.style) ? look.style : DEFAULTS.look.style,
      size: oneOf(SIZES, look?.size) ? look.size : DEFAULTS.look.size,
    },
    models: {
      isShown: models?.isShown ?? DEFAULTS.models.isShown,
      hasMax: models?.hasMax ?? DEFAULTS.models.hasMax,
      slots: Array.isArray(models?.slots) && models.slots.length ? models.slots : DEFAULTS.models.slots,
    },
    timeline: { ...DEFAULTS.timeline, ...saved.timeline },
    isUsageAtStart: saved.isUsageAtStart ?? DEFAULTS.isUsageAtStart,
  }
}

// Copies the saved settings into the session: at start, and again after
// /clear, /resume and /branch, which put every session value back to its default.
export async function loadSettings($: EngineInterface) {
  const s = await savedSettings($)
  const folded = await $.store.get('isCollapsed')
  await updateSettings($, () => s)
  await updateIsCollapsed($, () => folded === true)
}

// One change at a time: two quick presses each build on the other.
let saving: Promise<unknown> = Promise.resolve()

export function changeSettings($: EngineInterface, fn: (s: GaugeSettings) => GaugeSettings): Promise<GaugeSettings> {
  const change = saving.then(() => applyChange($, fn))
  saving = change.catch(() => undefined)
  return change
}

// Changes what the store holds now, so a change made in another session stays.
async function applyChange($: EngineInterface, fn: (s: GaugeSettings) => GaugeSettings) {
  const before = await readSettings($)
  const s = fn(await savedSettings($))
  await $.store.set('settings', s)
  await updateSettings($, () => s)
  if (!s.wrap5h.isOn && !s.wrap7d.isOn) await cancelWrap($)
  else await checkWrap($, (await readMeter($))?.limits ?? [])
  // A new /compact rule may act again; any other change leaves it be.
  if (s.compact.mode !== before.compact.mode || s.compact.at !== before.compact.at) await updateCompactAt($, () => null)
  return s
}

export const withRule = (which: 'wrap5h' | 'wrap7d', change: Partial<WrapRule>) => (s: GaugeSettings) => ({
  ...s,
  [which]: { ...s[which], ...change, at: clampPercent(change.at ?? s[which].at) },
})

export async function toggleCollapsed($: EngineInterface) {
  const v = await updateIsCollapsed($, c => !c)
  await $.store.set('isCollapsed', v)
}

export const ruleText = (r: WrapRule) => (r.isOn ? `at ${r.at}%` : 'off')
export const compactText = (s: GaugeSettings) => (s.compact.mode === 'off' ? 'off' : `${s.compact.mode} at ${s.compact.at}%`)
