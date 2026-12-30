// The running turn: its phases' clocks, and the second hand that redraws them.

import type { EngineInterface, Timer } from 'claude-code'

import type { Phase } from '../types'
import { readLive, readMeter, readWrap, updateLive, updateTick } from './state'

// Background work (a timer, a compaction, a summary) whose failure must not
// surface as an unhandled rejection.
export const quietly = (work: Promise<unknown>) => void work.catch(() => undefined)

let ticker: Timer | null = null

// Ticks once a second while a turn runs or a countdown is open, then stops.
export function ensureTicker($: EngineInterface) {
  if (ticker) return
  ticker = $.clock.every(1000, () => {
    quietly(
      (async () => {
        if ((await readLive($)) || (await readWrap($)).pending) {
          await updateTick($, n => n + 1)
          return
        }
        ticker?.cancel()
        ticker = null
      })(),
    )
  })
}

export async function startLive($: EngineInterface, turnId: string) {
  const now = await $.clock.now()
  const m = await readMeter($)
  await updateLive($, () => ({
    turnId,
    startedAt: now,
    tokensBefore: m?.isEstimate ? undefined : m?.tokens,
    phase: 'waiting' as const,
    phaseSince: now,
    thinkMs: 0,
    respondMs: 0,
    toolMs: 0,
    waitMs: 0,
    outTokens: 0,
    genMs: 0,
    tools: [],
    toolCount: 0,
  }))
  ensureTicker($)
}

const CLOCK = { waiting: 'waitMs', thinking: 'thinkMs', responding: 'respondMs', tool: 'toolMs' } as const

// Close the running phase's clock and start another.
export async function shift($: EngineInterface, phase: Phase) {
  const now = await $.clock.now()
  await updateLive($, l => {
    if (!l) return l
    const spent = CLOCK[l.phase]
    return { ...l, [spent]: l[spent] + (now - l.phaseSince), phase, phaseSince: now }
  })
}

export async function stopTurn($: EngineInterface) {
  const l = await readLive($)
  if (l) await $.turn.abort({ turnId: l.turnId })
}
