// The model control: five positions, Fast mode, the output style, and the
// built-in side agent. Switching runs Claude Code's own commands.

import type { EngineInterface } from 'claude-code'

import type { Current, EffortName, ModelPrefs, Slot } from '../types'
import { firstLine, reason } from './format'
import { quietly } from './live'
import { readCurrent, readSettings, updateCurrent, updateIsPickerOpen } from './state'

const YSK = 'cc-plugin-you-should-know@builtin'

// Aliases follow the newest version; full ids pin one. Any other id can be
// typed in settings.
export const MODEL_CHOICES = [
  'sonnet',
  'opus',
  'haiku',
  'fable',
  'sonnet[1m]',
  'opus[1m]',
  'fable[1m]',
  'claude-sonnet-5-6',
  'claude-opus-5-6',
  'claude-haiku-5-5',
  'claude-fable-5-2',
  'claude-sonnet-5-5',
  'claude-opus-5-5',
]
export const EFFORTS: EffortName[] = ['low', 'medium', 'high', 'xhigh', 'max']
const EFFORT_SHORT: Record<string, string> = { medium: 'med' }
export const effortLabel = (effort: string) => EFFORT_SHORT[effort] ?? effort

// What a typed model id may hold: it becomes the argument of /model.
export const MODEL_ID = /^[A-Za-z0-9._:\-\[\]]{1,80}$/

// ---------- names ----------

// 'claude-opus-5-6', 'opus' and 'Opus 5.6' to the family and version they name.
const parseModel = (id: string) => {
  const m = /(fable|opus|sonnet|haiku)(?:[-\s](\d+)(?:[-.](\d{1,2}))?(?!\d))?/i.exec(id)
  return { family: m?.[1]?.toLowerCase(), version: m?.[2] && (m[3] ? `${m[2]}.${m[3]}` : m[2]) }
}

export const modelLabel = (id: string) => {
  const { family, version } = parseModel(id)
  const name = family ? `${family.charAt(0).toUpperCase()}${family.slice(1)}${version ? ` ${version}` : ''}` : id.replace('[1m]', '')
  return id.endsWith('[1m]') ? `${name} 1M` : name
}

export const slotLabel = (slot: Slot) => `${modelLabel(slot.model)} ${effortLabel(slot.effort)}`
export const isLocked = (slot: Slot, prefs: ModelPrefs) => parseModel(slot.model).family === 'fable' && !prefs.hasMax

// Whether two spellings name one model: an alias matches any version of it.
const isSameModel = (a: string, b: string) => {
  const [x, y] = [parseModel(a), parseModel(b)]
  if (!x.family || !y.family) return a.replace('[1m]', '') === b.replace('[1m]', '')
  return x.family === y.family && (!x.version || !y.version || x.version === y.version)
}

// The position the session runs on: the one picked here while the session
// still runs it, else the first that names the same model and effort. None
// before the effort is known: the engine tells it with the first request.
export function activeSlot(c: Current, prefs: ModelPrefs): number | null {
  const { model, effort } = c
  if (!model) return null
  const isRunning = (slot: Slot | undefined) =>
    slot !== undefined && isSameModel(slot.model, model) && (effort === null || slot.effort === effort)
  if (c.slot !== null && isRunning(prefs.slots[c.slot])) return c.slot
  const i = prefs.slots.findIndex(isRunning)
  return i === -1 ? null : i
}

// What the session runs, in words: the position's name, or the model's own
// when no position is it.
export const runningLabel = (c: Current, prefs: ModelPrefs) => {
  const at = activeSlot(c, prefs)
  if (at !== null) return slotLabel(prefs.slots[at]!)
  return c.model ? [modelLabel(c.model), c.effort && effortLabel(c.effort)].filter(Boolean).join(' ') : 'Model'
}

// ---------- switching ----------

// The model /model shows now, or undefined where the engine does not say.
async function modelNow($: EngineInterface) {
  try {
    return (await $.session.model()) || undefined
  } catch {
    return undefined
  }
}

// A /model or /effort the person ran: named at once where it is sure, and
// left open where only the next request tells.
export async function noteSwitch($: EngineInterface, command: string, args: string) {
  if (command === 'model') {
    const model = await modelNow($)
    if (!model || !parseModel(model).family) return
    await updateCurrent($, c => (c.model && isSameModel(c.model, model) ? c : { ...c, model, effort: undefined }))
  }
  if (command === 'effort') {
    const effort = EFFORTS.find(x => x === args.trim().toLowerCase())
    if (args.trim()) await updateCurrent($, c => ({ ...c, effort }))
  }
}

// Commands cannot run inside a command's own hook: the /gauge forms put them past it.
export function later($: EngineInterface, fn: () => Promise<void>) {
  $.clock.after(0, () => quietly(fn()))
}

export async function applySlot($: EngineInterface, i: number) {
  const { models } = await readSettings($)
  const slot = models.slots[i]
  if (!slot) return
  // Settings are the person's, but a stored file can be edited by hand: only
  // a well-formed id and a known effort ever reach /model and /effort.
  if (!MODEL_ID.test(slot.model) || !EFFORTS.includes(slot.effort)) {
    $.ui.toast(`Position ${i + 1} holds an invalid model or effort; fix it in /gauge settings → Models.`, { timeoutMs: 7000 })
    return
  }
  if (isLocked(slot, models)) {
    $.ui.toast(`${slotLabel(slot)} is for Max plans. On Max? Unlock it in /gauge settings → Models.`, { timeoutMs: 7000 })
    return
  }
  try {
    const answer = await $.command.run({ command: 'model', args: slot.model })
    // /model answers a refusal as text, so what the session runs is the proof.
    const now = await modelNow($)
    if (now && parseModel(now).family && !isSameModel(slot.model, now)) {
      await updateCurrent($, c => ({ ...c, model: now }))
      $.ui.toast(`Still on ${modelLabel(now)}: ${firstLine(answer.text) || `/model did not take ${slot.model}`}`, { timeoutMs: 8000 })
      return
    }
    await $.command.run({ command: 'effort', args: slot.effort })
    await updateCurrent($, c => ({ ...c, slot: i, model: slot.model, effort: slot.effort }))
    await updateIsPickerOpen($, () => false)
    $.ui.toast(`→ ${slotLabel(slot)}`)
  } catch (error) {
    $.ui.toast(`Could not switch to ${slotLabel(slot)} (${reason(error)})`, { timeoutMs: 7000 })
  }
}

export async function toggleFast($: EngineInterface) {
  try {
    const text = firstLine((await $.command.run({ command: 'fast' })).text)
    const isOn = /unavailable|\boff\b|disabled/i.test(text) ? false : /\bon\b|enabled/i.test(text) ? true : null
    await updateCurrent($, c => ({ ...c, fast: isOn ?? (c.fast === null ? null : !c.fast) }))
    $.ui.toast(text || 'Fast mode toggled', { timeoutMs: 6000 })
  } catch (error) {
    $.ui.toast(`Fast mode did not change (${reason(error)})`, { timeoutMs: 7000 })
  }
}

// ---------- modes ----------

async function isSideAgentOn($: EngineInterface) {
  try {
    const enabled = (await $.settings.read()).enabledPlugins as Record<string, unknown> | undefined
    return enabled?.[YSK] === true
  } catch {
    return null
  }
}

// Reads what the session is set to, never hooked: no settings write passes
// through this mod.
export async function loadModes($: EngineInterface) {
  const style = (await $.config.list()).find(r => r.key === 'outputStyle')
  const youShouldKnow = await isSideAgentOn($)
  const model = await modelNow($)
  await updateCurrent($, c => ({
    ...c,
    model: c.model ?? (model && parseModel(model).family ? model : undefined),
    outputStyle: style ? String(style.value) : c.outputStyle,
    styles: style?.options ? [...style.options] : c.styles,
    youShouldKnow,
  }))
}

export const stylesOf = (c: Current) => (c.styles.length ? c.styles : ['default', 'Concise', 'Explanatory', 'Learning'])

// Sets the output style named, or the next one.
export async function setStyle($: EngineInterface, wanted?: string) {
  const c = await readCurrent($)
  const list = stylesOf(c)
  const next =
    wanted === undefined
      ? list[(Math.max(0, list.indexOf(c.outputStyle ?? 'default')) + 1) % list.length]
      : list.find(x => x.toLowerCase() === wanted.toLowerCase())
  if (!next) return `Output styles: ${list.join(', ')}.`
  try {
    await $.config.set({ key: 'outputStyle', value: next })
    await updateCurrent($, x => ({ ...x, outputStyle: next }))
    return `Output style: ${next}.`
  } catch (error) {
    return `Output style did not change (${reason(error)}).`
  }
}

export async function setYouShouldKnow($: EngineInterface, isOn: boolean) {
  try {
    const r = await $.command.run({ command: 'plugin', args: `${isOn ? 'enable' : 'disable'} ${YSK}` })
    const actual = await isSideAgentOn($)
    await updateCurrent($, c => ({ ...c, youShouldKnow: actual ?? isOn }))
    $.ui.toast(firstLine(r.text) || `You should know ${isOn ? 'on' : 'off'}`, { timeoutMs: 6000 })
  } catch (error) {
    $.ui.toast(`You should know did not change (${reason(error)})`, { timeoutMs: 7000 })
  }
}
