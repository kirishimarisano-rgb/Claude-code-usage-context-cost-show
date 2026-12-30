// The text views: for clients that draw text, and the line under an answer.

import type { EngineInterface } from 'claude-code'

import type { Entry, Meter, TurnRow } from '../types'
import {
  bandLimits,
  bar,
  clockTime,
  contextFill,
  contextLevel,
  count,
  dollars,
  elapsed,
  entryMeta,
  limitLabel,
  limitLevel,
  PHASE,
  resetIn,
  short,
} from './format'
import type { Level } from './format'
import { compactText, ruleText } from './settings'
import { readLive, readMeter, readServiceStatus, readSettings, readTimeline } from './state'
import { COMPONENT_LABEL, statusLevel } from './views/status'

const DOT: Record<Level, string> = { ok: '🟢', warn: '🟡', hot: '🔴' }
const STATUS_DOT: Record<Entry['status'], string> = { ok: '🟢', error: '🔴', stopped: '🟡', running: '⚪' }

const contextDot = (m: Meter) => DOT[contextLevel(contextFill(m).ratio)]

export async function footerLine($: EngineInterface, row: TurnRow) {
  const m = await readMeter($)
  const s = await readSettings($)
  const now = await $.clock.now()
  const parts: string[] = []
  if (m) {
    const { percent, ratio } = contextFill(m)
    parts.push(`${contextDot(m)} ctx ${percent}%${contextLevel(ratio) === 'hot' ? ' compacts soon' : ''}`)
    for (const x of bandLimits(m)) {
      const left = resetIn(x, now)
      parts.push(`${DOT[limitLevel(x.percent)]} ${limitLabel(x.kind)} ${x.percent}%${left && ` ↻${left}`}`)
    }
    if (m.usd !== undefined) parts.push(dollars(m.usd))
  }
  parts.push(`⏱ ${elapsed(row.ms)}${row.thinkMs ? ` (think ${elapsed(row.thinkMs)})` : ''}`)
  if (row.tools) parts.push(`${row.tools} ${row.tools === 1 ? 'tool' : 'tools'}`)
  if (row.tps) parts.push(`${row.tps} tok/s`)
  if (m?.tokens !== undefined && s.compact.mode === 'remind' && contextFill(m).percent >= s.compact.at) parts.push('💡 /compact')
  return parts.join('  ·  ')
}

export async function snapshot($: EngineInterface) {
  const m = await readMeter($)
  const l = await readLive($)
  const now = await $.clock.now()
  const rows: string[] = []
  const line = (dot: string, label: string, ratio: number, value: string, note: string) => {
    const [a, b] = bar(ratio, 14, '█', '░')
    rows.push(`${dot} ${label.padEnd(9)} ${a}${b} ${value.padStart(4)}  ${note}`.trimEnd())
  }
  if (m) {
    const { limit, percent, ratio } = contextFill(m)
    const isHot = contextLevel(ratio) === 'hot'
    line(contextDot(m), 'CONTEXT', ratio, `${percent}%`, `${count(m.tokens ?? 0)} / ${count(limit)}${isHot ? ', compacts soon' : ''}`)
    const name: Record<string, string> = { five_hour: '5 HOUR', seven_day: '7 DAY' }
    for (const kind of ['five_hour', 'seven_day']) {
      if (!m.limits.some(x => x.kind === kind)) rows.push(`⚪ ${name[kind]!.padEnd(9)} ${'░'.repeat(14)}    —  after first reply`)
    }
    for (const x of m.limits) {
      const left = resetIn(x, now)
      line(DOT[limitLevel(x.percent)], name[x.kind] ?? limitLabel(x.kind).toUpperCase(), x.percent / 100, `${x.percent}%`, left && `resets ${left}`)
    }
    if (m.usd !== undefined) rows.push(`💰 COST      ${dollars(m.usd)}`)
  }
  if (l) rows.push(`${PHASE[l.phase]} · turn ${elapsed(now - l.startedAt)} · ${l.tools.length} tools`)
  const surfaces = await $.session.surfaces()
  return `\`\`\`\n${rows.join('\n')}\n\`\`\`\nsettings: /gauge settings · clients: ${surfaces.join(', ') || 'none'}`
}

export async function settingsText($: EngineInterface, commands: string) {
  const s = await readSettings($)
  const m = await readMeter($)
  const at = m?.isAutoCompact && m.threshold ? `   (of the ${count(m.threshold)} where Claude auto-compacts)` : ''
  return [
    '```',
    'AUTO WRAP-UP',
    `  5-hour limit   ${ruleText(s.wrap5h)}`,
    `  weekly limit   ${ruleText(s.wrap7d)}`,
    'CONTEXT',
    `  /compact       ${compactText(s)}${at}`,
    `LINE UNDER ANSWERS  ${s.footer}`,
    `DISPLAY  ${s.look.style}, text ${s.look.size.toUpperCase()}`,
    '```',
    '```',
    commands,
    '```',
  ].join('\n')
}

export async function statusText($: EngineInterface) {
  const st = await readServiceStatus($)
  if (!st) return 'Not checked.'
  if (st.error) return `Status check failed: ${st.error}`
  return [
    `${DOT[statusLevel(st.indicator)]} ${st.description}`,
    ...st.components.map(c => `${DOT[statusLevel(c.status)]} ${c.name}: ${COMPONENT_LABEL[c.status] ?? c.status}`),
    ...st.incidents.map(i => `⚠ ${i.name} (${i.status})`),
  ].join('\n')
}

export async function timelineText($: EngineInterface) {
  const list = await readTimeline($)
  if (!list.length) return 'No prompts yet.'
  const now = await $.clock.now()
  return list
    .slice(-20)
    .reverse()
    .map(x =>
      [
        `${STATUS_DOT[x.status]} ${clockTime(x.at)}  You: ${short(x.text, 60)}`,
        x.answer && `      Claude: ${short(x.answer, 70)}`,
        x.summary ? `      ✦ ${x.summary}` : x.summaryError && `      ✦ no summary (${x.summaryError})`,
        `      ${entryMeta(x, now, 6)}`,
      ]
        .filter(Boolean)
        .join('\n'),
    )
    .join('\n')
}
