import { expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { complete, engine, measure, measured, pane, run, shown, turn } from './support'

const message = (text: string) =>
  ({
    plugin: 'context-gauge',
    component: 'UserMessage',
    requestId: 'u-1',
    props: { text, origin: { kind: 'composer' }, isExpanded: false },
  }) as const

const say = ($: Engine, door: 'prompt' | 'queue', uuid: string, text: string) =>
  $.session.append({ door, uuid, message: { type: 'user', content: [{ type: 'text', text }] } } as never)

test('each prompt is a line, colored by how its turn ended', async ($, on) => {
  const world = engine(on, { isPaneless: true })
  await measured($, world, measure(60_000, 10))
  await turn($, 'a', 'fix the band layout')
  await complete($, 'a')
  await turn($, 'b', 'run the tests')
  await complete($, 'b', { answer: '', isAborted: true, reason: 'aborted' })
  await turn($, 'c', 'deploy')
  await complete($, 'c', { answer: '', reason: 'error' })
  const ui = await $.ui.mount({ ...pane('gauge-timeline'), surface: 'desktop' })
  const dots = (await ui.findAll({ type: 'Text' })).filter(t => t.text === '●').map(t => t.props.color)
  expect(dots).toEqual(['error', 'warning', 'success'])
  expect((await ui.find({ key: 'tl-turn-b' }))?.text).toBe('run the tests')
  await ui.unmount()
  // Where no pane can open, the same as text.
  expect(await run($, 'history')).toMatch(/🔴 .* deploy[\s\S]*🟡 .* run the tests[\s\S]*🟢 .* fix the band layout\n +Claude: done/)
})

test('a turn that succeeds after a failed tool is green, and says one failed', async ($, on) => {
  const world = engine(on)
  let isError = true
  on('tool.call', () => ({ result: '', isError }) as never)
  await measured($, world, measure(60_000, 10))
  await turn($, 'a', 'make the build pass')
  await $.tool.call({ tool: 'Bash', command: 'make', tool_use_id: 'x1' } as never)
  isError = false
  await $.tool.call({ tool: 'Edit', file_path: '/src/app.ts', old_string: 'a', new_string: 'b', tool_use_id: 'x2' } as never)
  await complete($, 'a')
  const ui = await $.ui.mount({ ...pane('gauge-timeline'), surface: 'desktop' })
  expect((await ui.findAll({ type: 'Text' })).find(t => t.text === '●')?.props.color).toBe('success')
  expect(await shown(ui)).toMatch(/2 tools \(1 failed\) · app\.ts/)
  await ui.unmount()
})

test('a message keeps the row the app draws, with a mark beside it', async ($, on) => {
  const world = engine(on)
  // The engine's own row, whatever it holds: the mark goes around it.
  on('ui.render', () => ({ type: 'Text', props: { bold: true }, children: ['fix the band layout (1 image)'] }) as never)
  await measured($, world, measure(60_000, 10))
  await turn($, 'a', 'fix the band layout')
  await complete($, 'a')
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...message('fix the band layout'), surface } as never)
    const texts = await ui.findAll({ type: 'Text' })
    const mark =
      surface === 'terminal'
        ? texts.find(t => t.text === '▍')?.props.color
        : (await ui.findAll({ type: 'Box' })).find(b => b.props.width === 0.4)?.props.backgroundColor
    expect(mark).toBe(surface === 'terminal' ? '#2f8a57' : 'success')
    expect(texts.find(t => t.text === 'fix the band layout (1 image)')?.props.bold).toBe(true)
    expect(texts.map(t => t.text).join('|')).toMatch(/fix the band layout · 4s/)
    await ui.unmount()
  }
  await run($, 'marks off')
  const off = await $.ui.mount({ ...message('fix the band layout'), surface: 'desktop' } as never)
  expect(await shown(off)).toBe('fix the band layout (1 image)')
  await off.unmount()
})

test('History lists what was asked and answered, and filters', async ($, on) => {
  const world = engine(on)
  await measured($, world, measure(60_000, 10))
  await say($, 'prompt', 'u-7', 'fix the band layout')
  await turn($, 'a', 'fix the band layout')
  await complete($, 'a')
  // A turn the engine began, with no message of yours to go back to.
  await turn($, 'b', 'a scheduled wake-up')
  await complete($, 'b')
  for (const surface of ['desktop', 'terminal'] as const) {
    const ui = await $.ui.mount({ ...pane('gauge-timeline'), surface })
    expect(await shown(ui)).toMatch(/Claude: done.*4s/)
    await ui.input({ key: 'history-filter', text: 'nothing like it' })
    expect(await ui.find({ key: 'tl-u-7' })).toBeUndefined()
    await ui.press({ key: 'history-clear' })
    expect((await ui.find({ key: 'tl-u-7' }))?.text).toBe('fix the band layout')
    await ui.press({ key: 'tl-turn-b' })
    expect(world.toasts.pop()).toBe('This line has no message to jump to.')
    await ui.unmount()
  }
})

test('a prompt queued while Claude works ends with the turn it was folded into', async ($, on) => {
  const world = engine(on)
  await measured($, world, measure(60_000, 10))
  await say($, 'prompt', 'u-1', 'write the parser')
  await turn($, 'a', 'write the parser')
  await say($, 'queue', 'q-1', 'and add a test')
  await $.session.append({ door: 'delivery', message: { type: 'user', content: [{ type: 'text', text: 'The user sent: and add a test' }] } } as never)
  await complete($, 'a')
  const ui = await $.ui.mount({ ...pane('gauge-timeline'), surface: 'desktop' })
  const dots = (await ui.findAll({ type: 'Text' })).filter(t => t.text === '●').map(t => t.props.color)
  expect(dots).toEqual(['success', 'success'])
  await ui.unmount()
})

test('AI summaries are asked for only when on, and a failure says why', async ($, on) => {
  const world = engine(on)
  const asked: string[] = []
  let isAnswered = true
  on('model.complete', (_$, e) => {
    asked.push(e.model)
    return { value: isAnswered ? { isAnswered, text: '“Fixed the layout.”' } : { isAnswered, reason: 'api-error', error: 'not found', status: 404 } } as never
  })
  await measured($, world, measure(60_000, 10))
  await turn($, 'a', 'one')
  await complete($, 'a')
  expect(asked).toEqual([])
  await run($, 'summary on')
  await turn($, 'b', 'two')
  await complete($, 'b')
  await world.clock.advance(1)
  isAnswered = false
  await turn($, 'c', 'three')
  await complete($, 'c')
  await world.clock.advance(1)
  expect(asked).toEqual(['claude-haiku-5-5', 'claude-haiku-5-5', 'haiku'])
  const ui = await $.ui.mount({ ...pane('gauge-timeline'), surface: 'desktop' })
  expect(await shown(ui)).toMatch(/no summary \(not found 404\).*✦ Fixed the layout\./)
  await ui.unmount()
})

test('a turn of many tools counts them all', async ($, on) => {
  const world = engine(on, { surfaces: [] })
  on('tool.call', () => ({ result: '' }) as never)
  await measured($, world, measure(60_000, 10))
  await turn($, 't')
  for (let i = 0; i < 42; i++) await $.tool.call({ tool: 'Bash', command: 'true', tool_use_id: `x${i}` } as never)
  expect((await complete($, 't')).text).toMatch(/42 tools/)
})
