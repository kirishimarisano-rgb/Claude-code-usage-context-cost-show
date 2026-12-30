import { expect, test } from 'claude-code/testing'

import { complete, engine, measure, measured, pane, row, run, shown, turn } from './support'

test('the side panel draws, folds and unfolds', async ($, on) => {
  const world = engine(on)
  await measured($, world, measure(60_000, 42))
  for (const look of ['classic', 'terminal']) {
    await run($, `look ${look}`)
    for (const surface of ['terminal', 'desktop', 'vscode'] as const) {
      const ui = await $.ui.mount({ ...pane('gauge'), surface })
      expect(await shown(ui)).toMatch(/42%/)
      expect(await ui.find({ type: 'Text', text: /this session/ })).toBeDefined()
      await ui.press({ key: 'fold' })
      expect(await ui.find({ type: 'Text', text: /this session/ })).toBeUndefined()
      expect(await shown(ui)).toMatch(/42%/)
      await ui.press({ key: 'fold' })
      await ui.unmount()
    }
  }
})

test('minimized in the desktop app, the panel is a glance with nothing to press', async ($, on) => {
  const world = engine(on)
  await measured($, world, measure(60_000, 42))
  const ui = await $.ui.mount({ ...pane('gauge', 'widget'), surface: 'desktop' })
  expect(await shown(ui)).toMatch(/ctx 30%.*5h 42%/)
  expect(await ui.findAll({ type: 'Button' })).toEqual([])
  await ui.unmount()
})

test('it lists every limit window, the breakdown with numbers, and recent turns', async ($, on) => {
  const world = engine(on, {
    threshold: 190_000,
    categories: [
      { name: 'Messages', tokens: 120_000 },
      { name: 'System prompt', tokens: 8_000 },
      { name: 'System tools (deferred)', tokens: 19_000, kind: 'deferred' },
      { name: 'Free space', tokens: 500_000, kind: 'free' },
    ],
  })
  await measured(
    $,
    world,
    measure(60_000, 0, {
      limits: [
        { kind: 'five_hour', percentUsed: 42 },
        { kind: 'seven_day_opus', percentUsed: 12 },
      ],
    }),
  )
  await turn($, 't9')
  await complete($, 't9', { durationMs: 3000 })
  for (const look of ['classic', 'minimal', 'terminal']) {
    await run($, `look ${look}`)
    const ui = await $.ui.mount({ ...pane('gauge'), surface: 'desktop' })
    const texts = await shown(ui)
    expect(texts).toMatch(/7d Opus/)
    expect(texts).toMatch(/Messages.*120k/)
    expect(texts).toMatch(/System prompt.*8k/)
    // Tools loaded on demand are not in the context yet.
    expect(texts).not.toMatch(/Free space|deferred/)
    expect(texts).toMatch(/●  ?\| 3s/)
    expect(texts).toMatch(/auto-compact at 190k, 95%/)
    await ui.unmount()
  }
})

test('on the phone the /gauge row is the live gauge, with the model positions', async ($, on) => {
  const world = engine(on)
  await measured($, world, measure(60_000, 42))
  const ui = await $.ui.mount({ ...row(''), surface: 'mobile' })
  expect(await shown(ui)).toMatch(/Context 30%.*5h 42%/)
  expect(await ui.find({ key: 'pick-0' })).toBeDefined()
  await measured($, world, measure(120_000, 55))
  expect(await shown(ui)).toMatch(/Context 60%.*5h 55%/)
  await ui.unmount()
})
