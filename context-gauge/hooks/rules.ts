// The two rules that act on their own: the wrap-up note near a limit, and
// when to /compact.

import type { EngineInterface, Timer } from 'claude-code'

import type { Limit } from '../types'
import { contextView, isOver, limitLabel, reason, wholePercent } from './format'
import { ensureTicker, quietly } from './live'
import { readCompactAt, readLive, readMeter, readSettings, readWrap, updateCompactAt, updateWrap } from './state'
import { measureSoon, noteFigures, refreshMeter } from './usage'

// ---------- wrap-up ----------

const WRAP_DELAY_MS = 10_000
const WRAP_PROMPT = [
  '[context-gauge] The usage limit is almost reached.',
  'Stop starting new work now. Finish only the step in progress, then wrap up:',
  '1. Leave the code in a working state; save or commit what is done if the task allows it.',
  '2. Write a short handoff: what was done, what is left, and the exact next step.',
  'Keep it brief.',
].join('\n')

let wrapTimer: Timer | null = null

const stopWrapTimer = () => {
  wrapTimer?.cancel()
  wrapTimer = null
}

// Names a limit window by its reset, to ten minutes: a reply and Anthropic's
// usage answer spell the same reset a little apart.
const windowKey = (l: Limit) => {
  const at = l.resetsAt ? Date.parse(l.resetsAt) : NaN
  return `${l.kind}@${Number.isNaN(at) ? '' : Math.round(at / 600_000)}`
}

// Only while a task runs: idle, there is nothing to wrap up, and the one
// chance per limit window is kept for the next task.
export async function checkWrap($: EngineInterface, limits: readonly Limit[]) {
  const s = await readSettings($)
  const w = await readWrap($)
  if (w.pending || !(await readLive($))) return
  const now = await $.clock.now()
  const hit = limits.find(l => {
    // A reading of the window before says nothing of this one.
    if (isOver(l, now)) return false
    const rule = l.kind === 'five_hour' ? s.wrap5h : l.kind === 'seven_day' ? s.wrap7d : null
    return rule?.isOn && l.percent >= rule.at
  })
  if (!hit) return
  const key = windowKey(hit)
  if (w.fired.includes(key)) return
  const label = `${limitLabel(hit.kind)} ${wholePercent(hit.percent)}%`
  const deadline = now + WRAP_DELAY_MS
  // Requests that end together (subagents) all come here: the first one arms it.
  let isFirst = false
  await updateWrap($, x => {
    isFirst = !x.pending && !x.fired.includes(key)
    return isFirst ? { ...x, pending: { deadline, key, label } } : x
  })
  if (!isFirst) return
  $.ui.toast(`${label}: wrap-up prompt in ${WRAP_DELAY_MS / 1000}s (cancel above the prompt)`, { timeoutMs: WRAP_DELAY_MS })
  stopWrapTimer()
  wrapTimer = $.clock.after(WRAP_DELAY_MS, () => quietly(fireWrap($)))
  ensureTicker($)
}

// After each request of a turn, a subagent's too. The engine raises its own
// measure only once the whole turn is done, which can be an hour away: until
// then this is what moves the band, and what sees a limit pass its threshold.
export async function afterStep($: EngineInterface) {
  try {
    await noteFigures($, await $.session.usage())
    await checkWrap($, (await readMeter($))?.limits ?? [])
  } catch {
    // The next request reads them again; this one's answer must not fail.
  }
}

function settleWrap($: EngineInterface) {
  return updateWrap($, x => (x.pending ? { fired: [...x.fired, x.pending.key].slice(-20), pending: null } : x))
}

export async function cancelWrap($: EngineInterface) {
  stopWrapTimer()
  await settleWrap($)
}

export async function fireWrap($: EngineInterface) {
  stopWrapTimer()
  const { pending } = await readWrap($)
  if (!pending) return
  await settleWrap($)
  if (!(await readLive($))) {
    $.ui.toast(`${pending.label}: limit nearly used (idle, nothing to wrap up)`, { timeoutMs: 8000 })
    return
  }
  // Joins the running turn: the model reads it at its next step.
  try {
    await $.session.append({ message: { type: 'user', content: [{ type: 'text', text: WRAP_PROMPT }] } })
    $.ui.toast(`${pending.label}: wrap-up prompt sent`)
  } catch (error) {
    $.ui.toast(`${pending.label}: wrap-up prompt not sent (${reason(error)})`, { timeoutMs: 8000 })
  }
}

// ---------- the /compact rule ----------

let isCompacting = false

// Past the rule while the session is idle: reminds once, or compacts, until
// the context is below it again.
export async function checkCompact($: EngineInterface) {
  const { compact } = await readSettings($)
  const m = await readMeter($)
  if (compact.mode === 'off' || m?.tokens === undefined || (await readLive($)) || isCompacting) return
  const { percent } = contextView(m)
  if (percent < compact.at) {
    await updateCompactAt($, () => null)
    return
  }
  if ((await readCompactAt($)) !== null) return
  // An estimate is enough for a reminder, not to compact a conversation just resumed.
  if (compact.mode === 'auto' && m.isEstimate) return
  await updateCompactAt($, () => percent)
  if (compact.mode === 'remind') {
    $.ui.toast(`Context ${percent}%: a good point to /compact`, { timeoutMs: 8000 })
    return
  }
  $.ui.toast(`Context ${percent}%: compacting…`, { timeoutMs: 6000 })
  // Not waited for: the compaction measures the session itself.
  quietly(compactNow($))
}

async function compactNow($: EngineInterface) {
  isCompacting = true
  try {
    const { skip } = await $.session.compact()
    if (skip) $.ui.toast(`Compaction did not run (${skip})`, { timeoutMs: 8000 })
    measureSoon($)
  } catch (error) {
    $.ui.toast(`Compaction did not run (${reason(error)})`, { timeoutMs: 8000 })
  } finally {
    isCompacting = false
  }
}

const SETTLE_MS = 1000

// A moment after a turn: what it left in the context, and the rule on it,
// unless the next turn already runs. The engine measures after a turn too, but
// only when something moved since a measure in the middle of it.
export function settleTurn($: EngineInterface) {
  $.clock.after(SETTLE_MS, () => quietly(settle($)))
}

async function settle($: EngineInterface) {
  if (await readLive($)) return
  await refreshMeter($)
  await checkCompact($)
}
