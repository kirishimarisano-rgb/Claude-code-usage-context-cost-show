import { expect, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import { band, engine, inHours, measure, measured, run, shown, start } from './support'

const MINUTE = 60_000

// Anthropic's usage answer and the status page, and every address asked.
function network(on: On) {
  const net = { asked: [] as string[], auth: [] as unknown[], status: 200, windows: {} as Record<string, unknown> }
  on('session.authorize', () => ({ value: { handle: 'h-1', kind: 'bearer' } }))
  on('http.fetch', (_$, e) => {
    const x = e as { url: string; auth?: unknown; init?: { auth?: unknown } }
    net.asked.push(x.url)
    net.auth.push(x.init?.auth ?? x.auth)
    const text = x.url.includes('status.claude.com')
      ? JSON.stringify({
          status: { indicator: 'minor', description: 'Minor Service Outage' },
          components: [
            { name: 'claude.ai', status: 'operational' },
            { name: 'Claude API (api.anthropic.com)', status: 'degraded_performance' },
            { name: 'Group', status: 'operational', group: true },
          ],
          incidents: [{ name: 'Elevated errors on Opus', impact: 'minor', status: 'investigating' }],
        })
      : JSON.stringify(net.windows)
    return { value: { status: net.status, ok: net.status === 200, headers: {}, text } }
  })
  return net
}

const WINDOWS = {
  five_hour: { utilization: 34, resets_at: inHours(2) },
  seven_day: { utilization: 96.04, resets_at: inHours(90) },
  seven_day_opus: { utilization: 12 },
  extra_usage: null,
  'bad key!': { utilization: 5 },
  iguana_necktie: { utilization: 100 },
}

test('/gauge usage asks Anthropic for the limit windows with the session login', async ($, on) => {
  const world = engine(on)
  const net = network(on)
  net.windows = WINDOWS
  const text = await run($, 'usage')
  expect(net.asked).toEqual(['https://api.anthropic.com/api/oauth/usage'])
  expect(net.auth).toEqual(['h-1'])
  expect(text).toMatch(/5h 34% ↻2h00m · 7d 96% ↻3d18h · 7d Opus 12%/)
  expect(text).not.toMatch(/bad key|iguana/)

  // A reply that carries no limit windows keeps the ones just read.
  await measured($, world, measure(60_000, 0, { limits: [] }))
  expect(await run($, 'show')).toMatch(/5 HOUR .* 34%/)
  // Past its reset the reading is of the window before.
  await world.clock.advance(3 * 60 * MINUTE)
  await measured($, world, measure(60_000, 0, { limits: [] }))
  expect(await run($, 'show')).toMatch(/5 HOUR .* –  has reset/)

  net.status = 403
  expect(await run($, 'usage')).toMatch(/cannot read usage/)
  await world.clock.advance(MINUTE)
  net.status = 429
  expect(await run($, 'usage')).toMatch(/asked too often/)
})

test('Anthropic is asked at most once a minute, whatever asks', async ($, on) => {
  const world = engine(on)
  const net = network(on)
  net.windows = WINDOWS
  const asks = () => net.asked.filter(x => x.includes('oauth/usage')).length
  await start($)
  await world.clock.advance(1)
  expect(asks()).toBe(1)
  await world.clock.advance(20_000)
  expect(await run($, 'usage')).toMatch(/5h 34%.*\nRead 20s ago; Anthropic is asked at most once a minute/)
  const ui = await $.ui.mount({ ...band(), surface: 'desktop' })
  await ui.press({ key: 'status' })
  await ui.press({ key: 'status-refresh' })
  await ui.press({ key: 'status-refresh' })
  expect(asks()).toBe(1)
  await world.clock.advance(MINUTE)
  await ui.press({ key: 'status-refresh' })
  expect(asks()).toBe(2)
  await ui.unmount()
})

test('what Anthropic just said is not undone by the engine repeating an older reply', async ($, on) => {
  const world = engine(on)
  const net = network(on)
  net.windows = WINDOWS
  const old = { limits: [{ kind: 'five_hour', percentUsed: 22, resetsAt: inHours(2) }] }
  await measured($, world, measure(60_000, 0, old))
  await run($, 'usage')
  expect(await run($, 'show')).toMatch(/5 HOUR .* 34%/)
  // The cost moved; the limits are the last reply's, still.
  await measured($, world, measure(60_000, 0, { ...old, usd: 2, changed: ['cost'] }))
  expect(await run($, 'show')).toMatch(/5 HOUR .* 34%/)
  await measured($, world, measure(61_000, 0, { limits: [{ ...old.limits[0]!, percentUsed: 35 }] }))
  expect(await run($, 'show')).toMatch(/5 HOUR .* 35%/)
})

test('/gauge usage says so when there is no Claude login', async ($, on) => {
  engine(on)
  on('session.authorize', () => ({ value: null }))
  expect(await run($, 'usage')).toMatch(/no Claude login/)
  expect(await run($, 'usage')).toMatch(/no Claude login/)
})

test('the status panel asks status.claude.com only on Refresh', async ($, on) => {
  const world = engine(on)
  const net = network(on)
  net.windows = WINDOWS
  await measured($, world, measure(60_000, 10))
  for (const look of ['classic', 'terminal']) {
    await run($, `look ${look}`)
    net.asked.length = 0
    const ui = await $.ui.mount({ ...band(), surface: 'desktop' })
    await ui.press({ key: 'status' })
    expect(net.asked).toEqual([])
    await ui.press({ key: 'status-refresh' })
    expect(net.asked).toContain('https://status.claude.com/api/v2/summary.json')
    const text = await shown(ui)
    expect(text).toMatch(/Minor Service Outage/)
    expect(text).toMatch(/Claude API \(api\.anthropic\.com\) slow/)
    expect(text).toMatch(/Elevated errors on Opus/)
    expect(text).not.toMatch(/Group/)
    await ui.press({ key: 'status-close' })
    expect(await ui.find({ key: 'status-refresh' })).toBeUndefined()
    await ui.unmount()
  }
})
