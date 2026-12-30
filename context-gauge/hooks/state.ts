// Every value the mod keeps for the session, and the settings' defaults. The
// engine lists what a module reads and writes from the file that declares it,
// so the other files come here for both.

import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type {
  Current,
  Entry,
  GaugeSettings,
  Live,
  Meter,
  ServiceStatus,
  SettingsTab,
  TurnRow,
  UsageCheck,
  Wrap,
} from '../types'

export const DEFAULTS: GaugeSettings = {
  wrap5h: { isOn: false, at: 90 },
  wrap7d: { isOn: false, at: 95 },
  compact: { mode: 'remind', at: 70 },
  footer: 'auto',
  look: { style: 'classic', size: 'm' },
  models: {
    isShown: true,
    hasMax: false,
    slots: [
      { model: 'sonnet', effort: 'low' },
      { model: 'sonnet', effort: 'high' },
      { model: 'opus', effort: 'medium' },
      { model: 'opus', effort: 'xhigh' },
      { model: 'fable', effort: 'high' },
    ],
  },
  timeline: { isAiSummary: false, isMarked: true },
  isUsageAtStart: true,
}

const meter = atom({ plugin: 'context-gauge', key: 'meter' } as const, null as Meter | null)
const live = atom({ plugin: 'context-gauge', key: 'live' } as const, null as Live | null)
const history = atom({ plugin: 'context-gauge', key: 'history' } as const, [] as TurnRow[])
const isCollapsed = atom({ plugin: 'context-gauge', key: 'isCollapsed' } as const, false)
const settings = atom({ plugin: 'context-gauge', key: 'settings' } as const, DEFAULTS)
const wrap = atom({ plugin: 'context-gauge', key: 'wrap' } as const, { pending: null, fired: [] } as Wrap)
// Counts seconds while something on screen is counting: reading it redraws.
const tick = atom({ plugin: 'context-gauge', key: 'tick' } as const, 0)
// The context percent the /compact rule last acted at; cleared once the
// context drops below the rule again (after a compaction).
const compactAt = atom({ plugin: 'context-gauge', key: 'compactAt' } as const, null as number | null)
const current = atom({ plugin: 'context-gauge', key: 'current' } as const, {
  slot: null,
  fast: null,
  styles: [],
  youShouldKnow: null,
} as Current)
const timeline = atom({ plugin: 'context-gauge', key: 'timeline' } as const, [] as Entry[])
const settingsTab = atom({ plugin: 'context-gauge', key: 'settingsTab' } as const, 'usage' as SettingsTab)
// The position whose model id is being typed, in settings.
const customSlot = atom({ plugin: 'context-gauge', key: 'customSlot' } as const, null as number | null)
const isPickerOpen = atom({ plugin: 'context-gauge', key: 'isPickerOpen' } as const, false)
const isStatusOpen = atom({ plugin: 'context-gauge', key: 'isStatusOpen' } as const, false)
const historyQuery = atom({ plugin: 'context-gauge', key: 'historyQuery' } as const, '')
const serviceStatus = atom({ plugin: 'context-gauge', key: 'serviceStatus' } as const, null as ServiceStatus | null)
const usageCheck = atom({ plugin: 'context-gauge', key: 'usageCheck' } as const, null as UsageCheck | null)

// ---------- reading: while drawing, a later write draws the reader again ----------

export function readMeter($: EngineInterface) {
  return read($, meter)
}

export function readLive($: EngineInterface) {
  return read($, live)
}

export function readHistory($: EngineInterface) {
  return read($, history)
}

export function readIsCollapsed($: EngineInterface) {
  return read($, isCollapsed)
}

export function readSettings($: EngineInterface) {
  return read($, settings)
}

export function readWrap($: EngineInterface) {
  return read($, wrap)
}

export function readTick($: EngineInterface) {
  return read($, tick)
}

export function readCompactAt($: EngineInterface) {
  return read($, compactAt)
}

export function readCurrent($: EngineInterface) {
  return read($, current)
}

export function readTimeline($: EngineInterface) {
  return read($, timeline)
}

export function readSettingsTab($: EngineInterface) {
  return read($, settingsTab)
}

export function readCustomSlot($: EngineInterface) {
  return read($, customSlot)
}

export function readIsPickerOpen($: EngineInterface) {
  return read($, isPickerOpen)
}

export function readIsStatusOpen($: EngineInterface) {
  return read($, isStatusOpen)
}

export function readHistoryQuery($: EngineInterface) {
  return read($, historyQuery)
}

export function readServiceStatus($: EngineInterface) {
  return read($, serviceStatus)
}

export function readUsageCheck($: EngineInterface) {
  return read($, usageCheck)
}

// ---------- writing, from the value held now ----------

type Change<T> = (held: T) => T

export function updateMeter($: EngineInterface, fn: Change<Meter | null>) {
  return update($, meter, fn)
}

export function updateLive($: EngineInterface, fn: Change<Live | null>) {
  return update($, live, fn)
}

export function updateHistory($: EngineInterface, fn: Change<TurnRow[]>) {
  return update($, history, fn)
}

export function updateIsCollapsed($: EngineInterface, fn: Change<boolean>) {
  return update($, isCollapsed, fn)
}

export function updateSettings($: EngineInterface, fn: Change<GaugeSettings>) {
  return update($, settings, fn)
}

export function updateWrap($: EngineInterface, fn: Change<Wrap>) {
  return update($, wrap, fn)
}

export function updateTick($: EngineInterface, fn: Change<number>) {
  return update($, tick, fn)
}

export function updateCompactAt($: EngineInterface, fn: Change<number | null>) {
  return update($, compactAt, fn)
}

export function updateCurrent($: EngineInterface, fn: Change<Current>) {
  return update($, current, fn)
}

export function updateTimeline($: EngineInterface, fn: Change<Entry[]>) {
  return update($, timeline, fn)
}

export function updateSettingsTab($: EngineInterface, fn: Change<SettingsTab>) {
  return update($, settingsTab, fn)
}

export function updateCustomSlot($: EngineInterface, fn: Change<number | null>) {
  return update($, customSlot, fn)
}

export function updateIsPickerOpen($: EngineInterface, fn: Change<boolean>) {
  return update($, isPickerOpen, fn)
}

export function updateIsStatusOpen($: EngineInterface, fn: Change<boolean>) {
  return update($, isStatusOpen, fn)
}

export function updateHistoryQuery($: EngineInterface, fn: Change<string>) {
  return update($, historyQuery, fn)
}

export function updateServiceStatus($: EngineInterface, fn: Change<ServiceStatus | null>) {
  return update($, serviceStatus, fn)
}

export function updateUsageCheck($: EngineInterface, fn: Change<UsageCheck | null>) {
  return update($, usageCheck, fn)
}
