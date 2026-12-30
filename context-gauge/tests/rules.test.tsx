import { expect, test } from 'claude-code/testing'

import { band, complete, engine, inHours, measure, measured, run, shown, turn } from './support'

test('the wrap-up waits for a running task, then goes out once per window', async ($, on) => {
  const world = engine(on)
  const sent = () => world.toasts.filter(t => t.endsWith('wrap-up prompt sent')).length
  const at95 = measure(60_000, 0, { limits: [{ kind: 'five_hour', percentUsed: 95, resetsAt: inHours(2) }] })
  await measured($, world, measure(60_000, 10))
  await run($, 'wrap on')

  // Idle past the threshold: nothing arms.
  await measured($, world, at95)
  await world.clock.advance(15_000)
  expect(world.toasts).toEqual([])

  // A task starts: the countdown runs, then the note goes into the turn.
  await turn($, 't4')
  expect(world.toasts).toEqual(['5h 95%: wrap-up prompt in 10s (cancel above the prompt)'])
  await world.clock.advance(11_000)
  expect(sent()).toBe(1)

  // Once per window, even where the reset is spelled a second apart.
  const again = new Date(Date.parse(inHours(2)) + 900).toISOString()
  await measured($, world, measure(60_000, 0, { limits: [{ kind: 'five_hour', percentUsed: 96, resetsAt: again }] }))
  await turn($, 't5')
  await world.clock.advance(11_000)
  expect(sent()).toBe(1)
})

test('the countdown can be cancelled in the band', async ($, on) => {
  const world = engine(on)
  await measured($, world, measure(60_000, 95))
  await run($, 'wrap on')
  await turn($, 't')
  const ui = await $.ui.mount({ ...band(), surface: 'desktop' })
  await world.clock.advance(3000)
  expect(await shown(ui)).toMatch(/wrap-up prompt in 7s/)
  await ui.press({ key: 'wrap-cancel' })
  expect(await ui.find({ key: 'wrap-now' })).toBeUndefined()
  await world.clock.advance(15_000)
  expect(world.toasts.some(t => t.endsWith('sent'))).toBe(false)
  await ui.unmount()
})

test('/compact is reminded of once, by the way to auto-compaction', async ($, on) => {
  // 300k is 30% of the window and 75% of the way to where Claude compacts.
  const world = engine(on, { threshold: 400_000 })
  await measured($, world, measure(300_000, 10, { window: 1_000_000 }))
  await measured($, world, measure(304_000, 10, { window: 1_000_000 }))
  // Another setting changed is no reason to say it again.
  await run($, 'size l')
  await measured($, world, measure(306_000, 10, { window: 1_000_000 }))
  expect(world.toasts).toEqual(['Context 75%: a good point to /compact'])
  // Below the rule and past it again: one more.
  await measured($, world, measure(40_000, 10, { window: 1_000_000 }))
  await measured($, world, measure(320_000, 10, { window: 1_000_000 }))
  expect(world.toasts).toHaveLength(2)
})

test('/compact is reminded of after a turn that filled the context', async ($, on) => {
  const world = engine(on, { threshold: 400_000 })
  await measured($, world, measure(60_000, 10, { window: 1_000_000 }))
  await turn($, 't')
  // Measured while the turn still runs: not the moment.
  await measured($, world, measure(300_000, 10, { window: 1_000_000 }))
  expect(world.toasts).toEqual([])
  await complete($, 't')
  await world.clock.advance(1500)
  expect(world.toasts).toEqual(['Context 75%: a good point to /compact'])
})

test('auto compacts while idle, never during a turn', async ($, on) => {
  const world = engine(on)
  let compactions = 0
  on('session.compact', () => {
    compactions += 1
    return { skip: 'not in a test' }
  })
  await run($, 'compact auto')
  await run($, 'compact 70')
  await measured($, world, measure(60_000, 10))
  await turn($, 't')
  await measured($, world, measure(150_000, 10))
  await world.clock.advance(1)
  expect(compactions).toBe(0)
  await complete($, 't')
  await measured($, world, measure(152_000, 10))
  await world.clock.advance(1)
  expect(compactions).toBe(1)
  expect(world.toasts.slice(-2)).toEqual(['Context 76%: compacting…', 'Compaction did not run (not in a test)'])
})
