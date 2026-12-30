import { expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { band, engine, measure, measured, pane, row, run, shown, start, step, turn, typed } from './support'

const chip = async ($: Engine, surface: 'desktop' | 'terminal' = 'terminal') => {
  const ui = await $.ui.mount({ ...band(), surface })
  const text = (await ui.find({ key: 'model-chip' }))?.text ?? ''
  await ui.unmount()
  return text
}

test('/gauge model switches model and effort, and keeps Fable locked without Max', async ($, on) => {
  const world = engine(on)
  await measured($, world, measure(60_000, 10))
  await run($, 'model 3')
  await world.clock.advance(1)
  expect(world.ran).toEqual(['/model opus', '/effort medium'])
  expect(world.toasts.pop()).toBe('→ Opus med')
  expect(await chip($)).toBe('○○●○○ Opus med ›')

  await run($, 'model 5')
  await world.clock.advance(1)
  expect(world.ran).toHaveLength(2)
  expect(world.toasts.pop()).toMatch(/Fable high is for Max plans/)

  await run($, 'max on')
  await run($, 'model 5')
  await world.clock.advance(1)
  expect(world.ran.slice(2)).toEqual(['/model fable', '/effort high'])

  await run($, 'fast')
  await world.clock.advance(1)
  expect(world.ran[4]).toBe('/fast')
  expect(world.toasts.pop()).toBe('Fast mode ON')
  expect(await chip($)).toMatch(/⚡/)
})

test('a /model that is refused is told as refused, and nothing is marked', async ($, on) => {
  const world = engine(on, { model: 'claude-sonnet-5-6', isModelFixed: true })
  await measured($, world, measure(60_000, 10))
  await run($, 'model 3')
  await world.clock.advance(1)
  expect(world.ran).toEqual(['/model opus'])
  expect(world.toasts).toEqual(["Still on Sonnet 5.6: Model 'opus' is not available. Check with your administrator."])
  expect(await chip($)).not.toMatch(/Opus/)
})

test('the control follows a model or effort changed elsewhere', async ($, on) => {
  const world = engine(on)
  await measured($, world, measure(60_000, 10))
  await run($, 'model 3')
  await world.clock.advance(1)
  await turn($, 't1')
  await step($, 't1', 'claude-opus-5-6', 'medium')
  expect(await chip($)).toBe('○○●○○ Opus med ›')
  // /effort max, typed by hand: no position is that.
  await step($, 't1', 'claude-opus-5-6', 'max')
  expect(await chip($)).toBe('○○○○○ Opus 5.6 max ›')
  await step($, 't1', 'claude-sonnet-5-6', 'high')
  expect(await chip($)).toBe('○●○○○ Sonnet high ›')
  // A model that takes no effort: the model alone decides.
  await step($, 't1', 'claude-haiku-5-5')
  expect(await chip($)).toBe('○○○○○ Haiku 5.5 ›')
})

test('before the first reply the control names the model the session starts on', async ($, on) => {
  engine(on, { model: 'claude-opus-5-6[1m]' })
  await start($)
  // Its effort is not known yet, so no position is claimed.
  expect(await chip($)).toBe('○○○○○ Opus 5.6 1M ›')
})

test('the picker opens in the band, switches, and closes', async ($, on) => {
  const world = engine(on)
  await measured($, world, measure(60_000, 10))
  for (const surface of ['desktop', 'terminal', 'vscode'] as const) {
    world.ran.length = 0
    const ui = await $.ui.mount({ ...band(), surface })
    expect(await ui.find({ key: 'pick-0' })).toBeUndefined()
    await ui.press({ key: 'model-chip' })
    expect((await ui.find({ key: 'pick-4' }))?.text).toMatch(/⊘ Fable high/)
    expect(await ui.find({ key: 'picker-fast' })).toBeDefined()
    await ui.press({ key: 'pick-1' })
    expect(world.ran).toEqual(['/model sonnet', '/effort high'])
    expect(await ui.find({ key: 'pick-1' })).toBeUndefined()
    // The status panel and the picker take turns.
    await ui.press({ key: 'model-chip' })
    await ui.press({ key: 'status' })
    expect(await ui.find({ key: 'pick-1' })).toBeUndefined()
    await ui.press({ key: 'model-chip' })
    expect(await ui.find({ key: 'status-refresh' })).toBeUndefined()
    await ui.press({ key: 'picker-close' })
    await ui.unmount()
  }
})

test('/gauge model draws the picker in the transcript, everywhere', async ($, on) => {
  const world = engine(on)
  await measured($, world, measure(60_000, 10))
  for (const surface of ['desktop', 'terminal', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...row('model'), surface })
    expect((await ui.findAll({ type: 'Button' })).map(b => b.text)).toEqual(
      expect.arrayContaining(['Sonnet low', 'Sonnet high', 'Opus med', 'Opus xhigh', '⊘ Fable high', '⚡ Fast']),
    )
    await ui.unmount()
  }
})

test('the model control shows and hides as one', async ($, on) => {
  const world = engine(on)
  await measured($, world, measure(60_000, 10))
  const isShown = async () => {
    const ui = await $.ui.mount({ ...band(), surface: 'desktop' })
    const found = await ui.find({ key: 'model-chip' })
    await ui.unmount()
    return Boolean(found)
  }
  expect(await isShown()).toBe(true)
  expect(await run($, 'slider off')).toMatch(/off/)
  expect(await isShown()).toBe(false)
  await run($, 'models on')
  expect(await isShown()).toBe(true)
})

test('a position takes any listed model, or an id typed by hand', async ($, on) => {
  const world = engine(on)
  await measured($, world, measure(60_000, 10))
  const ui = await $.ui.mount({ ...pane('gauge-settings'), surface: 'desktop' })
  await ui.press({ key: 'tab-models' })
  const model = async (i: number) => (await ui.findAll({ type: 'Select' as never })).find(x => x.key === `slot-${i}-model`)?.props.value
  for (const id of ['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-haiku-5-5', 'claude-fable-5-2']) {
    await ui.select({ key: 'slot-1-model', value: id })
    expect(await model(1)).toBe(id)
  }
  expect(await ui.find({ key: 'slot-1-custom' })).toBeUndefined()
  await ui.select({ key: 'slot-1-model', value: 'custom…' })
  await ui.input({ key: 'slot-1-custom', text: 'opus; rm -rf /' })
  expect(world.toasts.pop()).toMatch(/A model id is/)
  await ui.input({ key: 'slot-1-custom', text: 'us.anthropic.claude-opus-5-6-v1:0' })
  expect(await model(1)).toBe('us.anthropic.claude-opus-5-6-v1:0')
  expect(await ui.find({ key: 'slot-1-custom' })).toBeUndefined()
  await ui.select({ key: 'slot-1-effort', value: 'max' })
  await ui.unmount()
  await run($, 'model 2')
  await world.clock.advance(1)
  expect(world.ran).toEqual(['/model us.anthropic.claude-opus-5-6-v1:0', '/effort max'])
})

test('a stored position with a malformed model id never reaches /model', async ($, on) => {
  const world = engine(on, {
    stored: { settings: { models: { isShown: true, hasMax: false, slots: [{ model: 'opus; /plugin install x', effort: 'high' }] } } },
  })
  await start($)
  await run($, 'model 1')
  await world.clock.advance(1)
  expect(world.ran).toEqual([])
  expect(world.toasts.pop()).toMatch(/invalid model or effort/)
})

test('the desktop chip names the running model', async ($, on) => {
  const world = engine(on, { model: 'claude-opus-5-6' })
  await start($)
  await measured($, world, measure(60_000, 10))
  expect(await chip($, 'desktop')).toBe('••••• Opus 5.6')
  await run($, 'model 4')
  await world.clock.advance(1)
  expect(await chip($, 'desktop')).toBe('••••• Opus xhigh')
  const ui = await $.ui.mount({ ...band(), surface: 'desktop' })
  expect(await shown(ui)).toMatch(/Context/)
  await ui.unmount()
})

test('a /model or /effort typed by hand shows in the control at once', async ($, on) => {
  const world = engine(on)
  await measured($, world, measure(60_000, 10))
  await step($, 't1', 'claude-opus-5-6', 'medium')
  expect(await chip($)).toBe('○○●○○ Opus med ›')
  // The model is known, its effort only with the next request.
  await typed($, 'model', 'claude-sonnet-5-6')
  expect(await chip($)).toBe('○○○○○ Sonnet 5.6 ›')
  await typed($, 'effort', 'high')
  expect(await chip($)).toBe('○●○○○ Sonnet high ›')
})
