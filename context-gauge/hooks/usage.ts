// What the band measures: the context, the limit windows, Claude's status.

import type { EngineInterface, SessionUsage, Timer } from 'claude-code'

import type { Limit, Live, Meter } from '../types'
import { isMain, isOver } from './format'
import { quietly } from './live'
import { readLive, readMeter, readUsageCheck, updateMeter, updateServiceStatus, updateTick, updateUsageCheck } from './state'

// ---------- the meter ----------

const KINDS = ['five_hour', 'seven_day', 'seven_day_opus', 'seven_day_sonnet']
const rank = (l: Limit) => (KINDS.includes(l.kind) ? KINDS.indexOf(l.kind) : KINDS.length)

const isSame = (a: Limit, b: Limit) => a.kind === b.kind && a.percent === b.percent && a.resetsAt === b.resetsAt

// Fresh readings over the ones held. A reply reports the 5-hour and weekly
// windows alone, so a model's own week stays until its reset passes. The main
// windows stay past it, as reset, until the next reading.
const mergeLimits = (held: readonly Limit[], fresh: readonly Limit[], now: number): Limit[] =>
  [...fresh, ...held.filter(x => !fresh.some(y => y.kind === x.kind) && (isMain(x) || !isOver(x, now)))].sort((a, b) => rank(a) - rank(b))

type Reading = Pick<SessionUsage, 'rateLimits' | 'cost'>

// The limits and the cost from what the engine says now.
const limitsAndCost = (m: Meter | null, { rateLimits, cost }: Reading, now: number) => {
  const reported = rateLimits.map(r => ({ kind: r.kind, percent: r.percentUsed, resetsAt: r.resetsAt }))
  const news = reported.filter(r => !(m?.reported ?? []).some(x => isSame(x, r)))
  return { limits: mergeLimits(m?.limits ?? [], news, now), reported, usd: cost?.usd }
}

// How much the context moved: since the turn began, or while idle since the
// last reading. Only from a reply's reading: the first one after an estimate
// corrects it, and is no growth.
const deltaOf = (m: Meter | null, l: Live | null, tokens: number | undefined) => {
  const from = l ? l.tokensBefore : m?.isEstimate ? undefined : m?.tokens
  if (tokens === undefined || from === undefined) return l ? undefined : m?.delta
  return !l && tokens === from ? m?.delta : tokens - from
}

// Reads the figures with the breakdown /context shows: the window the percent
// is of, where compaction runs, and an estimate of the context for when no
// reply has measured it yet (a new, resumed, cleared or just compacted
// conversation). `summary` is counted locally: no request is sent.
export async function refreshMeter($: EngineInterface) {
  const usage = await $.session.usage({ breakdown: 'summary' })
  const now = await $.clock.now()
  const l = await readLive($)
  const { tokens, window, breakdown } = usage.context
  const isOn = breakdown?.isAutoCompactEnabled === true
  await updateMeter($, m => {
    const next: Meter = {
      ...limitsAndCost(m, usage, now),
      tokens: tokens ?? breakdown?.totalTokens,
      isEstimate: tokens === undefined,
      window: (isOn && breakdown.rawMaxTokens) || window,
      modelWindow: window,
      threshold: isOn ? breakdown.autoCompactThreshold : undefined,
      categories: (breakdown?.categories ?? []).filter(c => c.kind === 'used' && c.tokens > 0).map(c => ({ name: c.name, tokens: c.tokens })),
      delta: deltaOf(m, l, tokens ?? breakdown?.totalTokens),
    }
    // The same figures again are no reason to draw.
    return m && JSON.stringify(next) === JSON.stringify(m) ? m : next
  })
}

// Figures without the breakdown, as the engine's own measure brings them. In
// the middle of a turn only the fill moves, and the rest is read after it.
export async function noteFigures($: EngineInterface, e: Reading & Pick<SessionUsage, 'context'>, isContext = true) {
  const { tokens, window } = e.context
  const l = await readLive($)
  const m = await readMeter($)
  if (!m || window !== m.modelWindow || (isContext && !(l && tokens !== undefined))) return refreshMeter($)
  const now = await $.clock.now()
  await updateMeter($, x =>
    x
      ? {
          ...x,
          ...limitsAndCost(x, e, now),
          ...(tokens === undefined ? {} : { tokens, isEstimate: false, delta: deltaOf(x, l, tokens) }),
        }
      : x,
  )
}

const SOON_MS = 1000

// A moment after something the engine raises no measure for: a compaction,
// which replaces the conversation once its hooks are done, or a command that
// moves the window.
export function measureSoon($: EngineInterface) {
  $.clock.after(SOON_MS, () => quietly(refreshMeter($)))
}

let minuteHand: Timer | null = null

// Once a minute while idle: the countdowns to a reset move on, and what was
// changed outside the conversation (a window, a model) shows.
export function startMinuteHand($: EngineInterface) {
  minuteHand ??= $.clock.every(60_000, () => quietly(idleMinute($)))
}

async function idleMinute($: EngineInterface) {
  if ((await readLive($)) || !(await $.session.surfaces()).length) return
  await refreshMeter($)
  await updateTick($, n => n + 1)
}

// ---------- the limits, asked of Anthropic ----------

const USAGE_EVERY_MS = 60_000
let isAsking = false

// Asks Anthropic for the account's limit windows (what /usage shows) with the
// session's own login, held by the host: the plugin sees a handle, never the
// token, and the host only sends it to Anthropic. At most once a minute,
// however it is asked for. Answers whether a request went out.
export async function checkUsage($: EngineInterface): Promise<boolean> {
  const now = await $.clock.now()
  const last = await readUsageCheck($)
  if (isAsking || (last?.isAsked && now - last.at < USAGE_EVERY_MS)) return false
  isAsking = true
  let isAsked = false
  const settle = (error?: string) => updateUsageCheck($, () => ({ at: now, isAsked, error }))
  try {
    const auth = await $.session.authorize()
    if (!auth) {
      await settle('no Claude login (API key or gateway sessions have no usage windows)')
      return true
    }
    isAsked = true
    const r = await $.http.fetch('https://api.anthropic.com/api/oauth/usage', {
      auth: auth.handle,
      headers: { 'anthropic-beta': 'oauth-2025-04-20' },
    })
    if (!r.ok) {
      await settle(
        r.status === 401 || r.status === 403
          ? 'this login cannot read usage (cloud sessions cannot)'
          : r.status === 429
            ? 'asked too often; try again in a minute'
            : `HTTP ${r.status}`,
      )
      return true
    }
    const limits = readWindows(r.text)
    if (!limits.length) {
      await settle('no usage windows in the answer')
      return true
    }
    if (!(await readMeter($))) await refreshMeter($)
    await updateMeter($, m => m && { ...m, limits: mergeLimits(m.limits, limits, now) })
    await settle()
  } catch (error) {
    await settle(String(error).slice(0, 100))
  } finally {
    isAsking = false
  }
  return true
}

// Only the windows /usage names; the answer also carries internal entries
// (codenames at 100%) that are not limits on you.
function readWindows(text: string): Limit[] {
  const d = JSON.parse(text) as Record<string, unknown>
  const limits: Limit[] = []
  for (const kind of KINDS) {
    const w = d[kind] as { utilization?: unknown; resets_at?: unknown } | null | undefined
    if (!w || typeof w !== 'object' || typeof w.utilization !== 'number') continue
    limits.push({
      kind,
      percent: Math.round(Math.max(0, w.utilization) * 10) / 10,
      resetsAt: typeof w.resets_at === 'string' ? w.resets_at.slice(0, 40) : undefined,
    })
  }
  return limits
}

// ---------- Claude's service status ----------

// Asks status.claude.com once; only Refresh and /gauge status call it.
export async function refreshStatus($: EngineInterface) {
  const at = await $.clock.now()
  try {
    const r = await $.http.fetch('https://status.claude.com/api/v2/summary.json', {})
    if (!r.ok) throw new Error(`HTTP ${r.status}`)
    const d = JSON.parse(r.text) as {
      status?: { indicator?: string; description?: string }
      components?: { name?: string; status?: string; group?: boolean }[]
      incidents?: { name?: string; impact?: string; status?: string }[]
    }
    await updateServiceStatus($, () => ({
      at,
      indicator: (d.status?.indicator ?? 'unknown').slice(0, 20),
      description: (d.status?.description ?? '').slice(0, 80),
      components: (d.components ?? [])
        .filter(c => !c.group && c.name)
        .slice(0, 8)
        .map(c => ({ name: c.name!.slice(0, 60), status: (c.status ?? 'unknown').slice(0, 30) })),
      incidents: (d.incidents ?? []).slice(0, 3).map(i => ({
        name: (i.name ?? '').slice(0, 120),
        impact: (i.impact ?? '').slice(0, 20),
        status: (i.status ?? '').slice(0, 30),
      })),
    }))
  } catch (error) {
    await updateServiceStatus($, x => ({
      at,
      indicator: 'unknown',
      description: x?.description ?? '',
      components: x?.components ?? [],
      incidents: x?.incidents ?? [],
      error: String(error).slice(0, 120),
    }))
  }
}

export function refreshAll($: EngineInterface) {
  return Promise.all([refreshStatus($), checkUsage($)])
}
