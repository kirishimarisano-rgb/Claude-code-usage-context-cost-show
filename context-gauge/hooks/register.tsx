// The mod's hooks: what each event changes, and which view each site draws.

import type { EngineInterface, Register } from 'claude-code'

import type { Phase, ToolRow, TurnRow } from '../types'
import { answer } from './commands'
import { count, elapsed, speed } from './format'
import { ensureTicker, quietly, shift, startLive } from './live'
import { loadModes, noteSwitch } from './models'
import { afterStep, checkCompact, checkWrap, settleTurn } from './rules'
import { loadSettings } from './settings'
import {
  readCurrent,
  readLive,
  readMeter,
  readSettings,
  updateCurrent,
  updateHistory,
  updateLive,
  updateWrap,
} from './state'
import { footerLine } from './text'
import { claimEntry, closeEntry, noteDelivery, noteTool, oneLine, recordPrompt, TIMELINE_PANE } from './timeline'
import { checkUsage, measureSoon, noteFigures, refreshMeter, startMinuteHand } from './usage'
import { drawBand } from './views/band'
import { drawGauge } from './views/gauge'
import { drawHistory, drawMark } from './views/history'
import { GAUGE_PANE, SETTINGS_PANE } from './views/open'
import { drawPicker } from './views/picker'
import { drawSettings } from './views/settings'

const NOTIFY_AFTER_MS = 20_000

// Each step on its own: one that fails (a store, the /config rows) leaves the
// defaults in place, never the session without /gauge.
async function each(...steps: (() => unknown)[]) {
  for (const step of steps) {
    try {
      await step()
    } catch {
      // keep going
    }
  }
}

function setUp($: EngineInterface) {
  return each(
    () => loadSettings($),
    () => refreshMeter($),
    () => loadModes($),
    async () => {
      if ((await readSettings($)).isUsageAtStart) quietly(checkUsage($))
    },
  )
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'gauge',
      description: 'Usage gauge; `pane`, `settings`, `history`, `usage`, `model 1-5`, `fast`, `style`, `wrap …`, `compact …`',
      argumentHint: '[pane | settings | history | usage | model 1-5 | fast | style … | wrap … | compact … | help]',
    })
    await each(
      // A reload keeps the running turn, not the timers that counted it.
      () => updateWrap($, w => ({ ...w, pending: null })),
      async () => {
        if (await readLive($)) ensureTicker($)
      },
      () => setUp($),
      () => startMinuteHand($),
    )

    return next(e)
  })

  // These three put every session value back to its default: read the saved
  // settings again, or the next change would save the defaults over them.
  on('classic.SessionStart', { source: ['clear', 'resume', 'fork'] }, async ($, e, next) => {
    await setUp($)

    return next(e)
  })

  on('command.run', { command: 'gauge' }, async ($, e) => ({ text: await answer($, e.args) }))

  on('session.measure', async ($, e, next) => {
    await noteFigures($, e, e.changed.includes('context'))
    await checkWrap($, (await readMeter($))?.limits ?? [])
    if (e.changed.includes('context')) await checkCompact($)

    return next(e)
  })

  // The engine measures at the next reply; until then the band would keep the
  // figures from before the compaction, or before the command.
  on('session.compact', async ($, e, next) => {
    const compacted = await next(e)
    measureSoon($)

    return compacted
  })

  on('command.run', { command: ['model', 'effort', 'autocompact', 'config', 'rewind'] }, async ($, e, next) => {
    const answered = await next(e)
    await noteSwitch($, e.command, e.args)
    measureSoon($)

    return answered
  })

  // Each prompt the person sends starts a line on the timeline; its row's id
  // is what a press scrolls back to.
  on('session.append', async ($, e, next) => {
    const stored = await next(e)
    if (e.agentId) return stored
    if (e.door === 'delivery') noteDelivery(e.message.content)
    if ((e.door === 'prompt' || e.door === 'queue') && e.message.type === 'user') {
      const text = oneLine(e.message.content.map(b => (b.type === 'text' && typeof b.text === 'string' ? b.text : '')).join(' '))
      if (text) await recordPrompt($, e.door, stored.uuid ?? e.uuid, text)
    }

    return stored
  })

  on('turn.start', async ($, e, next) => {
    quietly(loadModes($))
    await startLive($, e.turnId)
    await checkWrap($, (await readMeter($))?.limits ?? [])
    await claimEntry($, e.turnId, e.text)

    return next(e)
  })

  on('turn.step', async function* ($, e, next) {
    if (e.agentId) {
      const answered = yield* next(e)
      await afterStep($)
      return answered
    }
    // What the request really runs on, whoever switched it. Each model has a
    // window of its own.
    if ((await readCurrent($)).model !== e.model) measureSoon($)
    await updateCurrent($, c => ({ ...c, model: e.model, effort: e.effort === undefined ? null : String(e.effort) }))
    await shift($, 'waiting')
    let phase: Phase = 'waiting'
    let firstAt = 0
    const result = yield* watch(next(e), async chunk => {
      const now: Phase | null =
        chunk.kind === 'thinking' ? 'thinking' : chunk.kind === 'text' ? 'responding' : chunk.kind === 'tool' || chunk.kind === 'input' ? 'tool' : null
      if (now && !firstAt) firstAt = await $.clock.now()
      if (now && now !== phase) {
        phase = now
        await shift($, now)
      }
      if (chunk.kind === 'stop' && chunk.usage) {
        const out = chunk.usage.output_tokens
        const spent = firstAt ? (await $.clock.now()) - firstAt : 0
        await updateLive($, l => (l ? { ...l, outTokens: l.outTokens + out, genMs: l.genMs + spent } : l))
      }
    })
    await shift($, 'tool')
    await afterStep($)

    return result
  })

  on('tool.call', async ($, e, next) => {
    const turnId = e.agentId ? undefined : (await readLive($))?.turnId
    if (!turnId) return next(e)
    const startedAt = await $.clock.now()
    const row: ToolRow = { id: e.tool_use_id, name: String(e.tool), startedAt, ms: null, isError: false }
    await updateLive($, l => (l ? { ...l, tools: [...l.tools, row].slice(-30), toolCount: l.toolCount + 1 } : l))
    const result = await next(e)
    const ms = (await $.clock.now()) - startedAt
    const isError = Boolean((result as { isError?: boolean }).isError)
    await updateLive($, l => (l ? { ...l, tools: l.tools.map(t => (t.id === row.id ? { ...t, ms, isError } : t)) } : l))
    await noteTool($, turnId, row.name, (e as { file_path?: unknown }).file_path, isError)

    return result
  })

  on('turn.complete', async ($, e, next) => {
    if (e.agentId) return next(e)
    await shift($, 'waiting')
    const l = await readLive($)
    if (!l || l.turnId !== e.turnId) return next(e)
    const row: TurnRow = {
      ms: e.durationMs,
      thinkMs: l.thinkMs,
      toolMs: l.toolMs,
      outTokens: l.outTokens,
      tps: speed(l),
      tools: l.toolCount,
      isAborted: e.isAborted,
    }
    await updateHistory($, rows => [...rows, row].slice(-20))
    await updateLive($, () => null)
    await closeEntry($, e)
    settleTurn($)
    const { footer } = await readSettings($)
    if (footer === 'on' || (footer === 'auto' && (await $.session.surfaces()).length === 0)) {
      const answered = await next(e)
      // A text other than the answer is shown beneath it; the model never reads it.
      return { ...answered, text: await footerLine($, row) }
    }
    if (e.isAborted) {
      $.ui.toast(`■ Stopped after ${elapsed(e.durationMs)}`)
    } else if (e.durationMs >= NOTIFY_AFTER_MS) {
      const facts = [`✓ Done in ${elapsed(e.durationMs)}`, row.tools && `${row.tools} tools`, `${count(row.outTokens)} out`, row.tps && `${row.tps} tok/s`]
      $.ui.toast(facts.filter(Boolean).join(' · '), { timeoutMs: 6000 })
    }

    return next(e)
  })

  // ---------- what is drawn ----------

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) =>
    e.props.hasSurvey ? next(e) : ((await drawBand($, e)) ?? next(e)),
  )

  on('ui.render', { component: 'UserMessage' }, async ($, e, next) => {
    const message = await next(e)
    if (e.props.isExpanded || e.props.origin.kind !== 'composer') return message

    return (await drawMark($, e, message)) ?? message
  })

  on('ui.render', { component: 'Pane', requestId: GAUGE_PANE }, ($, e) => drawGauge($, e, e.props.bodyColumns))
  on('ui.render', { component: 'Pane', requestId: SETTINGS_PANE }, ($, e) => drawSettings($, e))
  on('ui.render', { component: 'Pane', requestId: TIMELINE_PANE }, ($, e) => drawHistory($, e))

  // The /gauge rows draw live in the transcript on every client that draws
  // plugin trees: the mobile app places no pane.
  on('ui.render', { component: 'CommandOutput', props: { command: 'gauge' } }, ($, e, next) => {
    const sub = e.props.args.trim().toLowerCase()
    if (sub === '' || sub === 'show') return drawGauge($, e, e.viewport?.columns ?? 60)
    if (sub === 'settings') return drawSettings($, e)
    if (sub === 'timeline' || sub === 'history') return drawHistory($, e)
    if (sub === 'model') return drawPicker($, e)
    return next(e)
  })
}

// Passes a stream on as it comes, each piece looked at first.
async function* watch<T, R>(stream: AsyncGenerator<T, R, unknown>, look: (piece: T) => Promise<void>) {
  for (;;) {
    const step = await stream.next()
    if (step.done) return step.value
    await look(step.value)
    yield step.value
  }
}
