// Numbers and words, with no `$` and no state: what every view shares.

import type { Entry, Limit, Live, Meter, Phase } from '../types'

export type Level = 'ok' | 'warn' | 'hot'

export const count = (n: number): string => {
  if (n < 0) return `-${count(-n)}`
  if (n >= 999_500) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`
  return n >= 1000 ? `${Math.round(n / 1000)}k` : `${n}`
}

// Time spent: 12s, 1m04s, 2h05m.
export const elapsed = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m${String(s % 60).padStart(2, '0')}s`
  return `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}m`
}

// Time left to a reset: 51m, 1h51m, 4d23h.
export const until = (ms: number) => {
  const m = Math.max(0, Math.round(ms / 60_000))
  if (m < 1) return 'now'
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h${String(m % 60).padStart(2, '0')}m`
  return `${Math.floor(h / 24)}d${h % 24}h`
}

export const resetIn = (l: Limit, now: number) => {
  const at = l.resetsAt ? Date.parse(l.resetsAt) : NaN
  return Number.isNaN(at) ? '' : until(at - now)
}

export const dollars = (usd: number) => `$${usd.toFixed(2)}`

export const clockTime = (at: number) => {
  const d = new Date(at)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

export const short = (text: string, n: number) => (text.length > n ? `${text.slice(0, n).trimEnd()}…` : text)

export const firstLine = (text: string | undefined) =>
  (text ?? '').split('\n').find(l => l.trim())?.trim().slice(0, 140) ?? ''

export const reason = (error: unknown) => String(error).slice(0, 80)

export const bar = (ratio: number, width: number, full = '━', empty = '─') => {
  const n = Math.max(0, Math.min(width, Math.round(ratio * width)))
  return [full.repeat(n), empty.repeat(width - n)] as const
}

// ---------- the context and the limits ----------

// How far the context is toward the point auto-compaction runs, or toward the
// whole window while it is off. The number, the bar, the warning and the
// /compact rule all read this one figure.
export const contextFill = (m: Meter) => {
  const limit = m.isAutoCompact && m.threshold ? m.threshold : m.window
  const ratio = m.tokens === undefined || !limit ? 0 : m.tokens / limit
  return { limit, ratio, percent: Math.min(999, Math.round(ratio * 100)) }
}

const levelAt = (ratio: number, warnAt: number, hotAt: number): Level =>
  ratio >= hotAt ? 'hot' : ratio >= warnAt ? 'warn' : 'ok'

export const contextLevel = (ratio: number) => levelAt(ratio, 0.75, 0.9)
export const limitLevel = (percent: number) => levelAt(percent / 100, 0.7, 0.9)

const LIMIT_LABEL: Record<string, string> = {
  five_hour: '5h',
  seven_day: '7d',
  seven_day_opus: '7d Opus',
  seven_day_sonnet: '7d Sonnet',
  spend_limit: 'spend',
}
export const limitLabel = (kind: string) => LIMIT_LABEL[kind] ?? kind

// The windows an account always has; a model's own week joins the band only
// once it runs low.
const MAIN = ['five_hour', 'seven_day', 'spend_limit']
const isMain = (l: Limit) => MAIN.includes(l.kind)
export const bandLimits = (m: Meter) => m.limits.filter(l => isMain(l) || limitLevel(l.percent) !== 'ok')

// ---------- a running turn ----------

export const PHASE: Record<Phase, string> = {
  waiting: '◌ waiting',
  thinking: '◐ thinking',
  responding: '◑ writing',
  tool: '⚙ tools',
}

export const PHASE_NAME: Record<Phase, string> = {
  waiting: 'Waiting',
  thinking: 'Thinking',
  responding: 'Writing',
  tool: 'Running tools',
}

// The tool that runs now, by the name its server gave it.
export const runningTool = (l: Live) => l.tools.find(x => x.ms === null)
export const toolName = (name: string) => short(name.replace(/^mcp__.*?__/, ''), 24)

export const speed = (l: Pick<Live, 'genMs' | 'outTokens'>) =>
  l.genMs > 500 ? Math.round(l.outTokens / (l.genMs / 1000)) : null

// The turn's time so far, by phase, the running phase's clock included.
export const phaseTimes = (l: Live, now: number) => {
  const open = now - l.phaseSince
  return {
    open,
    total: now - l.startedAt,
    think: l.thinkMs + (l.phase === 'thinking' ? open : 0),
    write: l.respondMs + (l.phase === 'responding' ? open : 0),
    tools: l.toolMs + (l.phase === 'tool' ? open : 0),
  }
}

// ---------- the timeline ----------

// How a prompt went, on one line: its time, tools, failures, files.
export const entryMeta = (x: Entry, now: number, files = 3) =>
  [
    x.ms !== null
      ? elapsed(x.ms)
      : x.status !== 'running'
        ? 'sent mid-task'
        : x.turnId
          ? `running ${elapsed(now - x.at)}`
          : 'waiting',
    x.status === 'error' ? 'failed' : x.status === 'stopped' ? 'stopped' : '',
    x.tools ? `${x.tools} ${x.tools === 1 ? 'tool' : 'tools'}${x.errors ? ` (${x.errors} failed)` : ''}` : '',
    x.files.slice(0, files).join(', '),
  ]
    .filter(Boolean)
    .join(' · ')
