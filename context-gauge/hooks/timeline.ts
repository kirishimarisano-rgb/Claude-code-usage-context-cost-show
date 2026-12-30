// The timeline: one line per prompt you send, claimed by the turn that
// answers it, and the optional AI one-line summary.

import type { EngineInterface } from 'claude-code'

import type { Entry } from '../types'
import { firstLine } from './format'
import { quietly } from './live'
import { readSettings, updateTimeline } from './state'

export const TIMELINE_PANE = 'gauge-timeline'
const KEPT = 100

const EDITS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])
const baseName = (path: string) => path.split(/[\\/]/).pop() ?? path

export const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim().slice(0, 300)

const newEntry = (id: string, text: string, at: number): Entry => ({
  id,
  text,
  at,
  ms: null,
  tools: 0,
  errors: 0,
  files: [],
  status: 'running',
})

// Same prompt, as the transcript stored it and as the turn read it.
const sameText = (a: string, b: string) => {
  const [x, y] = [a.slice(0, 100), b.slice(0, 100)]
  return x !== '' && y !== '' && (x.startsWith(y) || y.startsWith(x))
}

function edit($: EngineInterface, isIt: (x: Entry) => boolean, fn: (x: Entry) => Entry) {
  return updateTimeline($, list => list.map(x => (isIt(x) ? fn(x) : x)))
}

// ---------- prompts ----------

// What reached the running turn as deliveries (prompts sent while it ran).
let delivered: string[] = []

export const noteDelivery = (content: unknown) => {
  delivered.push(JSON.stringify(content).replace(/\\n|\s+/g, ' ').slice(0, 4000))
}

// A prompt is a `prompt` row; one sent while Claude works is first a `queue`
// row, then folded into the running turn or given a turn of its own.
export async function recordPrompt($: EngineInterface, door: 'prompt' | 'queue', uuid: string | undefined, text: string) {
  const at = await $.clock.now()
  const id = door === 'prompt' ? (uuid ?? `row-${at}`) : `queue-${uuid ?? at}`
  await updateTimeline($, list => {
    const waiting = list.find(x => !x.turnId && x.id.startsWith('queue-') && sameText(x.text, text))
    if (!waiting) return [...list, newEntry(id, text, at)].slice(-KEPT)
    // The queued line gets the row's id once the prompt is stored, so a press can jump to it.
    return door === 'prompt' ? list.map(x => (x === waiting ? { ...x, id } : x)) : list
  })
}

// The turn claims the line of the prompt it answers: the oldest unclaimed one
// with its text. A turn whose prompt row was not seen (or one started without
// one) gets a line of its own, which cannot jump back.
export async function claimEntry($: EngineInterface, turnId: string, prompt: string) {
  const now = await $.clock.now()
  const text = oneLine(prompt)
  delivered = []
  await updateTimeline($, list => {
    // A line whose turn never completed has ended.
    const settled = list.map(x =>
      x.status === 'running' && x.turnId && x.turnId !== turnId ? { ...x, status: 'stopped' as const } : x,
    )
    const free = settled.filter(x => !x.turnId)
    const mine = free.find(x => sameText(x.text, text)) ?? (free.length === 1 && free[0]!.status === 'running' ? free[0] : undefined)
    if (mine) return settled.map(x => (x === mine ? { ...x, turnId, status: 'running' as const, ms: null } : x))
    return text ? [...settled, { ...newEntry(`turn-${turnId}`, text, now), turnId }].slice(-KEPT) : settled
  })
}

export function noteTool($: EngineInterface, turnId: string, tool: string, path: unknown, isError: boolean) {
  const file = EDITS.has(tool) && typeof path === 'string' ? baseName(path) : undefined
  return edit(
    $,
    x => x.turnId === turnId,
    x => ({
      ...x,
      tools: x.tools + 1,
      errors: x.errors + (isError ? 1 : 0),
      files: file && !x.files.includes(file) ? [...x.files, file].slice(-6) : x.files,
    }),
  )
}

type Ending = { turnId: string; durationMs: number; isAborted: boolean; reason: string; answer: string }

// A tool that failed on the way is counted, not blamed: Claude often tries
// again, so only the turn's own ending makes a line red.
export async function closeEntry($: EngineInterface, e: Ending) {
  const status = e.isAborted ? 'stopped' : e.reason === 'error' || e.reason === 'refusal' ? 'error' : 'ok'
  const list = await edit(
    $,
    x => x.turnId === e.turnId,
    x => ({ ...x, ms: e.durationMs, status, answer: firstLine(e.answer).slice(0, 200) || undefined }),
  )
  const entry = list.find(x => x.turnId === e.turnId)
  if (!entry) return
  // Prompts sent during this turn that no turn claimed were folded into it:
  // they end as it did. A later turn that answers one claims it back.
  const folded = list.filter(x => !x.turnId && x.status === 'running' && delivered.some(d => d.includes(x.text.slice(0, 80))))
  const ids = folded.map(x => x.id)
  if (ids.length) await edit($, x => ids.includes(x.id), x => ({ ...x, status }))
  if (!e.answer.trim() || !(await readSettings($)).timeline.isAiSummary) return
  const asked = folded.length ? `${entry.text}\nAlso asked during the task: ${folded.map(x => x.text).join(' / ')}` : entry.text
  quietly(summarize($, entry.id, asked, e.answer))
}

// ---------- AI summaries ----------

// The newest Haiku where the account has it, else whatever `haiku` names
// there (Bedrock, Vertex and gateways may not serve 5.5 yet).
const SUMMARY_MODELS = ['claude-haiku-5-5', 'haiku']

async function summarize($: EngineInterface, id: string, prompt: string, answer: string) {
  let why = 'no reply'
  for (const model of SUMMARY_MODELS) {
    try {
      const r = await $.model.complete({
        model,
        effort: 'low',
        maxTokens: 80,
        timeoutMs: 30_000,
        prompt: [
          'In one short line (at most 12 words, in the language of the request), say what was done.',
          `Request: ${prompt.slice(0, 600)}`,
          `Result: ${answer.slice(0, 1500)}`,
        ].join('\n'),
      })
      if (r.isAnswered && r.text.trim()) {
        const summary = firstLine(r.text).replace(/^["'“「]+|["'”」]+$/g, '').slice(0, 160)
        await edit($, x => x.id === id, x => ({ ...x, summary, summaryError: undefined }))
        return
      }
      why = r.isAnswered ? 'empty reply' : r.reason === 'api-error' ? `${r.error}${r.status ? ` ${r.status}` : ''}` : r.reason
      // Only a model this account cannot use is worth a second try.
      if (r.isAnswered || r.reason !== 'api-error' || ![400, 403, 404].includes(r.status ?? 0)) break
    } catch (error) {
      // The engine refuses a model it will not send (not on the allowlist).
      why = String(error).slice(0, 80)
    }
  }
  await edit($, x => x.id === id, x => ({ ...x, summaryError: why }))
}

// ---------- the History window ----------

export function openTimeline($: EngineInterface) {
  return $.ui.open({ id: TIMELINE_PANE, title: 'History' })
}

export async function jumpTo($: EngineInterface, id: string) {
  if (/^(turn|queue|row)-/.test(id)) {
    $.ui.toast('This line has no message to jump to.', { timeoutMs: 4000 })
    return
  }
  const r = await $.ui.scroll({ to: { requestId: id }, block: 'start' })
  if (r.deny) $.ui.toast(`Could not jump there (${r.deny})`, { timeoutMs: 5000 })
}
