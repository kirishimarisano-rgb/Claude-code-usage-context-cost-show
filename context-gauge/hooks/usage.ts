// What the band measures: the context, the limit windows, Claude's status.

import type { EngineInterface, SessionRateLimit } from 'claude-code'

import type { Limit } from '../types'
import { readUsageCheck, updateMeter, updateServiceStatus, updateUsageCheck } from './state'

// ---------- the meter ----------

const KINDS = ['five_hour', 'seven_day', 'seven_day_opus', 'seven_day_sonnet']
const rank = (l: Limit) => (KINDS.includes(l.kind) ? KINDS.indexOf(l.kind) : KINDS.length)

export const limitsOf = (rows: readonly SessionRateLimit[]): Limit[] =>
  rows.map(r => ({ kind: r.kind, percent: r.percentUsed, resetsAt: r.resetsAt }))

// Fresh readings over the ones held. A reply reports the 5-hour and weekly
// windows alone, so a window it leaves out stays until its own reset passes.
export const mergeLimits = (held: readonly Limit[], fresh: readonly Limit[], now: number): Limit[] =>
  [
    ...fresh,
    ...held.filter(x => !fresh.some(y => y.kind === x.kind) && !(x.resetsAt && Date.parse(x.resetsAt) <= now)),
  ].sort((a, b) => rank(a) - rank(b))

// Reads the figures with the breakdown /context shows, and with it where
// auto-compaction runs. `summary` is a local estimate: no request is sent.
export async function refreshMeter($: EngineInterface) {
  const usage = await $.session.usage({ breakdown: 'summary' })
  const now = await $.clock.now()
  const { tokens, window, percent, breakdown } = usage.context
  await updateMeter($, m => ({
    tokens,
    window,
    percent,
    limits: mergeLimits(m?.limits ?? [], limitsOf(usage.rateLimits), now),
    usd: usage.cost?.usd,
    delta: m?.delta,
    threshold: breakdown?.autoCompactThreshold,
    isAutoCompact: breakdown?.isAutoCompactEnabled ?? m?.isAutoCompact ?? true,
    categories: (breakdown?.categories ?? []).filter(c => c.tokens > 0).map(c => ({ name: c.name, tokens: c.tokens })),
  }))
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
    await updateMeter($, m =>
      m
        ? { ...m, limits: mergeLimits(m.limits, limits, now) }
        : { window: 0, isAutoCompact: true, categories: [], limits },
    )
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
