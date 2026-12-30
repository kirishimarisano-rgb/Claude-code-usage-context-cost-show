// What the tests share: the engine beneath the plugin, and the sites it draws.

import { mock } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

type Limit = { kind: string; percentUsed: number; resetsAt?: string }
type Changed = 'context' | 'rateLimits' | 'cost'

export const START = 1_000_000
export const inHours = (h: number) => new Date(START + h * 3_600_000).toISOString()

export const measure = (
  // Undefined before the first reply of a conversation.
  tokens: number | undefined,
  fiveHour: number,
  more: { window?: number; limits?: Limit[]; usd?: number; changed?: Changed[] } = {},
) => {
  const window = more.window ?? 200_000
  return {
    context: { tokens, window, percent: tokens === undefined ? undefined : Math.round((tokens / window) * 100) },
    rateLimits: more.limits ?? [{ kind: 'five_hour', percentUsed: fiveHour }],
    cost: { usd: more.usd ?? 1.84 },
    changed: more.changed ?? (['context', 'rateLimits', 'cost'] as Changed[]),
  }
}

// What a compaction leaves.
export const SUMMARY = [{ role: 'user' as const, text: 'What was done so far.', toolUses: [] }]

type Category = { name: string; tokens: number; kind?: 'used' | 'free' | 'buffer' | 'deferred' }

type Setup = {
  // What the plugin store holds at the start.
  stored?: Record<string, unknown>
  // The auto-compact window and where in it compaction runs, as /context
  // reports them; `estimate` is its own count, there before any reply.
  compactWindow?: number
  threshold?: number
  estimate?: number
  categories?: Category[]
  // The clients that draw; none is a session with no band.
  surfaces?: string[]
  // Whether no client places a pane.
  isPaneless?: boolean
  // What /model shows, and whether /model may change it.
  model?: string
  isModelFixed?: boolean
}

// The engine beneath the plugin: clock, store, figures, turns, commands.
export function engine(on: On, setup: Setup = {}) {
  const world = {
    clock: mock.clock(on, { now: START }),
    store: mock.store(on, setup.stored ?? {}),
    toasts: [] as string[],
    ran: [] as string[],
    aborted: [] as string[],
    opened: [] as string[],
    model: setup.model ?? '',
    compactWindow: setup.compactWindow,
    threshold: setup.threshold,
    estimate: setup.estimate,
    figures: measure(0, 0),
  }
  on('session.usage', () => {
    const { context, rateLimits, cost } = world.figures
    const breakdown = {
      categories: (setup.categories ?? []).map(c => ({ kind: 'used', ...c })),
      totalTokens: context.tokens ?? world.estimate ?? 0,
      rawMaxTokens: world.compactWindow ?? context.window,
      autoCompactThreshold: world.threshold,
      isAutoCompactEnabled: world.threshold !== undefined,
    }
    return { value: { startedAt: 0, context: { ...context, breakdown: breakdown as never }, rateLimits, cost } }
  })
  on('session.measure', (_$, e) => ({ changed: [...e.changed] }))
  on('session.surfaces', () => ({ value: (setup.surfaces ?? ['desktop']) as never }))
  on('session.model', () => ({ value: world.model }) as never)
  on('settings.read', () => ({ value: {} }))
  on('config.list', () => ({ value: [] }))
  on('command.register', () => ({ value: { name: 'gauge' } }) as never)
  on('command.run', (_$, e) => {
    world.ran.push(`/${e.command} ${e.args}`.trim())
    if (e.command !== 'model') return { text: e.command === 'fast' ? 'Fast mode ON' : `ran ${e.command}` }
    if (setup.isModelFixed) return { text: `Model '${e.args}' is not available. Check with your administrator.` }
    world.model = e.args
    return { text: `Set model to ${e.args}` }
  })
  on('ui.toast', (_$, e) => {
    world.toasts.push(e.text)
    return { value: undefined }
  })
  on('ui.open', (_$, e) => {
    world.opened.push(e.id)
    return { value: setup.isPaneless ? { isPlaced: false, reason: 'no surface places panes' } : { isPlaced: true } } as never
  })
  on('session.start', () => ({ cwd: '/tmp' }))
  on('classic.SessionStart', () => ({}) as never)
  on('session.append', (_$, e, next) => next(e))
  on('turn.start', (_$, e) => ({ turnId: e.turnId }))
  on('turn.step', async function* (_$, e) {
    return { turnId: e.turnId, index: e.index, answer: 'ok', toolUses: [] } as never
  })
  on('turn.complete', (_$, e) => ({ text: e.answer }))
  on('turn.abort', (_$, e) => {
    world.aborted.push(e.turnId)
    return { value: undefined }
  })
  return world
}

export type World = ReturnType<typeof engine>

export async function measured($: Engine, world: World, figures: ReturnType<typeof measure>) {
  world.figures = figures
  await $.session.measure(figures)
}

export const start = ($: Engine) => $.session.start({ source: 'startup', cwd: '/tmp', sessionId: 's' } as never)

export const run = async ($: Engine, args: string) =>
  (
    await $.command.run({
      command: 'gauge',
      args,
      origin: { kind: 'composer' },
      presentation: { isFullscreen: false, columns: 100 },
    })
  ).text ?? ''

// One request of a turn, as the engine tells it.
export async function step($: Engine, turnId: string, model: string, effort?: string, agentId?: string) {
  const stream = $.turn.step({ turnId, index: 0, model, effort, agentId } as never) as AsyncIterable<unknown>
  for await (const _ of stream) {
    // read to its end
  }
}

// Another command, as the person types it.
export const typed = ($: Engine, command: string, args = '') =>
  $.command.run({ command, args, origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } })

export const turn = ($: Engine, turnId: string, text = 'go') => $.turn.start({ text, turnId })

export const complete = ($: Engine, turnId: string, more: { answer?: string; durationMs?: number; isAborted?: boolean; reason?: string } = {}) =>
  $.turn.complete({ answer: 'done', durationMs: 4000, isAborted: false, reason: 'answer', ...more, turnId } as never)

// ---------- where it draws ----------

export const band = (bodyColumns = 120, more: { hasSurvey?: boolean; isCollapsed?: boolean } = {}) =>
  ({
    plugin: 'context-gauge',
    component: 'AbovePrompt',
    props: {
      hasSurvey: false,
      isCollapsed: false,
      isWorking: false,
      maxRows: 10,
      bodyColumns,
      scroll: { offset: 0, bodyRows: 10 },
      view: {},
      ...more,
    },
  }) as const

export const pane = (requestId: string, placement: 'dock' | 'inline' | 'widget' = 'dock') =>
  ({
    plugin: 'context-gauge',
    component: 'Pane',
    requestId,
    props: { title: 'Gauge', isFocused: false, bodyColumns: 40, placement, scroll: { offset: 0, bodyRows: 30 }, view: {} },
  }) as const

// The transcript row of `/gauge <args>`.
export const row = (args: string) =>
  ({
    plugin: 'context-gauge',
    component: 'CommandOutput',
    props: { command: 'gauge', args, text: '', isErrored: false },
  }) as const

type Found = { text: string; props: Record<string, unknown> }
type Drawing = { findAll: (q: { type: 'Text' | 'Box' | 'Button' }) => Promise<Found[]> }

// The text a drawing shows, one ` | ` between elements.
export const shown = async (ui: Drawing) => (await ui.findAll({ type: 'Text' })).map(t => t.text).join(' | ')

// The text band's meters as one line: the innermost Box that holds them all.
export const line = async (ui: Drawing) => {
  const rows = (await ui.findAll({ type: 'Box' })).map(b => b.text).filter(t => t.startsWith('◆'))
  return rows.sort((a, b) => a.length - b.length)[0] ?? ''
}

// How far the filled part of each bar reaches, in the order drawn.
export const bars = async (ui: Drawing) =>
  (await ui.findAll({ type: 'Box' }))
    .filter(b => b.props.height === 0.3 && b.props.backgroundColor === 'promptBorder')
    .map(b => (b as unknown as { children: { props?: { width?: string } }[] }).children.map(c => c.props?.width).find(Boolean))
