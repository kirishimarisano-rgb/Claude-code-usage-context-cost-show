import { expect, test } from 'claude-code/testing'

import { band, engine, measure, measured, pane, row, run, shown, start } from './support'

const SAVED = {
  wrap5h: { isOn: true, at: 85 },
  wrap7d: { isOn: false, at: 95 },
  compact: { mode: 'auto', at: 60 },
  footer: 'off',
  look: { style: 'terminal', size: 'l' },
  models: { isShown: false, hasMax: true, slots: [{ model: 'opus', effort: 'max' }] },
  timeline: { isAiSummary: false, isMarked: false },
  isUsageAtStart: false,
}

test('the settings page sets the rules, on every surface', async ($, on) => {
  const world = engine(on)
  await measured($, world, measure(60_000, 10))
  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...row('settings'), surface })
    for (const tab of ['usage', 'models', 'timeline', 'display']) await ui.press({ key: `tab-${tab}` })
    await ui.press({ key: 'tab-usage' })
    expect(await ui.find({ key: 'wrap5h-toggle' })).toBeDefined()
    await ui.unmount()
  }
  const ui = await $.ui.mount({ ...pane('gauge-settings'), surface: 'desktop' })
  await ui.press({ key: 'wrap5h-toggle' })
  await ui.press({ key: 'wrap5h-up' })
  await ui.press({ key: 'wrap7d-down' })
  await ui.select({ key: 'compact-mode', value: 'auto' })
  await ui.press({ key: 'compact-down' })
  await ui.unmount()
  const text = await run($, 'settings')
  expect(text).toMatch(/5-hour limit   at 95%/)
  expect(text).toMatch(/weekly limit   off/)
  expect(text).toMatch(/\/compact       auto at 65%/)
})

test('the phone, which draws no drop-down, steps through the choices', async ($, on) => {
  engine(on)
  const ui = await $.ui.mount({ ...row('settings'), surface: 'mobile' })
  await ui.press({ key: 'compact-mode' })
  await ui.press({ key: 'tab-display' })
  await ui.press({ key: 'look-style' })
  await ui.unmount()
  expect(await run($, 'settings')).toMatch(/\/compact       auto at 70%[\s\S]*DISPLAY  minimal, text M/)
})

test('the rules are set by command, and a word it does not take changes nothing', async ($, on) => {
  engine(on)
  expect(await run($, 'wrap 7d 92')).toBe('Wrap-up: 5h off, 7d at 92%.')
  expect(await run($, 'wrap 5h on')).toBe('Wrap-up: 5h at 90%, 7d at 92%.')
  expect(await run($, 'compact 80')).toBe('/compact rule: remind at 80%.')
  expect(await run($, 'compact off')).toBe('/compact rule: off.')
  expect(await run($, 'compact 5')).toMatch(/^Usage:/)
  expect(await run($, 'compact')).toBe('/compact rule: off.')
  expect(await run($, 'look classic')).toBe('Display style: classic.')
  expect(await run($, 'size s')).toBe('Text size: S.')
  expect(await run($, 'footer sideways')).toMatch(/^Usage:/)
  expect(await run($, 'bogus')).toMatch(/Unknown: \/gauge bogus[\s\S]*\/gauge model 1-5/)
  expect(await run($, 'constructor')).toMatch(/Unknown/)
  expect(await run($, 'help')).toMatch(/\/gauge settings/)
})

test('look and text size are chosen on the Display tab', async ($, on) => {
  const world = engine(on)
  await measured($, world, measure(60_000, 42))
  const ui = await $.ui.mount({ ...pane('gauge-settings'), surface: 'desktop' })
  await ui.press({ key: 'tab-display' })
  await ui.select({ key: 'look-style', value: 'minimal' })
  await ui.press({ key: 'look-size-up' })
  await ui.press({ key: 'look-size-up' })
  await ui.unmount()
  expect(await run($, 'settings')).toMatch(/DISPLAY  minimal, text L/)
  const drawn = await $.ui.mount({ ...band(), surface: 'desktop' })
  expect(await shown(drawn)).toMatch(/^ctx 30%/)
  await drawn.unmount()
})

test('saved settings are read at start', async ($, on) => {
  engine(on, { stored: { settings: SAVED } })
  await start($)
  expect(await run($, 'settings')).toMatch(/at 85%[\s\S]*auto at 60%[\s\S]*ANSWERS  off[\s\S]*terminal, text L/)
})

test('/clear, /resume and /branch keep the saved settings, and so does the next change', async ($, on) => {
  // These put every session value back to its default without a session.start.
  const world = engine(on, { stored: { settings: SAVED } })
  await $.classic.SessionStart({ source: 'clear' } as never)
  expect(await run($, 'settings')).toMatch(/at 85%[\s\S]*auto at 60%[\s\S]*terminal, text L/)
  await run($, 'size s')
  expect(await run($, 'settings')).toMatch(/at 85%[\s\S]*auto at 60%[\s\S]*terminal, text S/)
  expect(world.toasts).toEqual([])
})

test('a change is made to what is saved, even where the session does not hold it yet', async ($, on) => {
  engine(on, { stored: { settings: SAVED } })
  await run($, 'size s')
  expect(await run($, 'settings')).toMatch(/at 85%[\s\S]*auto at 60%[\s\S]*terminal, text S/)
})

test('a saved value that makes no sense falls back alone', async ($, on) => {
  engine(on, {
    stored: { settings: { ...SAVED, look: { style: 'neon', size: 'l' }, wrap5h: { isOn: true, at: 900 }, compact: 'yes', footer: 3 } },
  })
  await start($)
  const text = await run($, 'settings')
  expect(text).toMatch(/DISPLAY  classic, text L/)
  expect(text).toMatch(/5-hour limit   at 100%/)
  expect(text).toMatch(/\/compact       remind at 70%/)
  expect(text).toMatch(/ANSWERS  auto/)
})

test('settings from version 0.3 carry over', async ($, on) => {
  engine(on, { stored: { wrap: { isOn: true, atPercent: 88 }, footer: 'on' } })
  await start($)
  expect(await run($, 'settings')).toMatch(/5-hour limit   at 88%[\s\S]*weekly limit   at 88%[\s\S]*ANSWERS  on/)
})
