import { expect, test } from 'claude-code/testing'

import { band, bars, complete, engine, inHours, line, measure, measured, run, shown, start, step, SUMMARY, turn, typed } from './support'

const SURFACES = ['terminal', 'desktop', 'vscode'] as const
const LOOKS = ['classic', 'minimal', 'terminal'] as const

test('the band shows the context and the limits, on every surface that has one', async ($, on) => {
  const world = engine(on)
  await measured($, world, measure(60_000, 42))
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...band(), surface })
    expect(await shown(ui)).toMatch(/30%/)
    expect(await shown(ui)).toMatch(/42%/)
    expect(await shown(ui)).toMatch(/\$1\.84/)
    await ui.unmount()
  }
})

// Auto-compaction as Claude Code sets it for a 1M model: a 400k window,
// compacted at 367k.
const AT_400K = { compactWindow: 400_000, threshold: 367_000 }

test('the context percent is Claude Code’s own, and warns by where compaction runs', async ($, on) => {
  const world = engine(on, AT_400K)
  await measured($, world, measure(148_000, 10, { window: 1_000_000 }))
  const desktop = await $.ui.mount({ ...band(), surface: 'desktop' })
  // What /context and the status line say: 148k of 400k.
  expect(await shown(desktop)).toMatch(/37% \| 148k \/ 400k/)
  await measured($, world, measure(345_000, 10, { window: 1_000_000 }))
  expect(await shown(desktop)).toMatch(/86% \| compacts at 367k/)
  expect((await bars(desktop))[0]).toBe('86%')
  await desktop.unmount()
  const terminal = await $.ui.mount({ ...band(140), surface: 'terminal' })
  expect(await line(terminal)).toMatch(/86% 345k\/400k \+197k ⚠ compacts soon/)
  await terminal.unmount()
  expect(await run($, 'show')).toMatch(/🔴 CONTEXT .* 86%  345k \/ 400k, compacts soon/)
})

test('with auto-compaction off the context is of the model’s window, and nothing compacts', async ($, on) => {
  const world = engine(on, { compactWindow: 300_000 })
  await measured($, world, measure(190_000, 10))
  for (const look of LOOKS) {
    await run($, `look ${look}`)
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...band(140), surface })
      expect(await shown(ui)).toMatch(/95%/)
      expect(await shown(ui)).not.toMatch(/compacts/)
      await ui.unmount()
    }
  }
  expect(await run($, 'show')).toMatch(/95%  190k \/ 200k, nearly full/)
})

test('before the first reply, and in a resumed conversation, the context is estimated, not 0%', async ($, on) => {
  const world = engine(on, { ...AT_400K, estimate: 120_000 })
  world.figures = measure(undefined, 10, { window: 1_000_000 })
  await start($)
  const ui = await $.ui.mount({ ...band(140), surface: 'terminal' })
  expect(await line(ui)).toMatch(/ctx ━+─+ 30% 120k\/400k/)
  // The first reply corrects the estimate: that is no growth to show.
  await measured($, world, measure(123_000, 10, { window: 1_000_000 }))
  expect(await line(ui)).toMatch(/31% 123k\/400k │/)
  await ui.unmount()
})

test('a long task moves the context with every request, not only at its end', async ($, on) => {
  const world = engine(on, AT_400K)
  await measured($, world, measure(100_000, 10, { window: 1_000_000 }))
  await turn($, 't')
  const ui = await $.ui.mount({ ...band(140), surface: 'terminal' })
  // The engine raises no measure until the turn is done.
  for (const [tokens, text] of [[140_000, '35% 140k/400k +40k'], [180_000, '45% 180k/400k +80k']] as const) {
    world.figures = measure(tokens, 12, { window: 1_000_000 })
    await step($, 't', 'claude-opus-5-6', 'high')
    expect(await line(ui)).toContain(text)
  }
  expect(await line(ui)).toMatch(/5h ▰▱▱▱▱ 12%/)
  await complete($, 't')
  await measured($, world, measure(180_000, 12, { window: 1_000_000 }))
  // What the whole turn added, not its last request.
  expect(await line(ui)).toMatch(/45% 180k\/400k \+80k/)
  await ui.unmount()
})

test('a compaction shows at once, though the engine measures only at the next reply', async ($, on) => {
  const world = engine(on, AT_400K)
  on('session.compact', () => ({ messages: SUMMARY }))
  await measured($, world, measure(300_000, 10, { window: 1_000_000 }))
  const ui = await $.ui.mount({ ...band(140), surface: 'terminal' })
  await $.session.compact({ trigger: 'manual', messages: SUMMARY } as never)
  world.figures = measure(undefined, 10, { window: 1_000_000 })
  world.estimate = 32_000
  await world.clock.advance(1500)
  expect(await line(ui)).toMatch(/8% 32k\/400k -268k/)
  await ui.unmount()
})

test('a window moved by /autocompact shows without waiting for a reply', async ($, on) => {
  const world = engine(on, AT_400K)
  await measured($, world, measure(200_000, 10, { window: 1_000_000 }))
  const ui = await $.ui.mount({ ...band(140), surface: 'terminal' })
  expect(await line(ui)).toMatch(/50% 200k\/400k/)
  world.compactWindow = 1_000_000
  world.threshold = 967_000
  await typed($, 'autocompact', '1m')
  await world.clock.advance(1500)
  expect(await line(ui)).toMatch(/20% 200k\/1M/)
  await ui.unmount()
})

test('idle, the countdown moves on, and a window past its reset says so', async ($, on) => {
  const world = engine(on)
  const limits = [
    { kind: 'five_hour', percentUsed: 95, resetsAt: inHours(1) },
    { kind: 'seven_day', percentUsed: 24, resetsAt: inHours(100) },
  ]
  world.figures = measure(60_000, 0, { limits })
  await start($)
  const ui = await $.ui.mount({ ...band(160), surface: 'terminal' })
  expect(await line(ui)).toMatch(/5h ▰▰▰▰▰ 95% ↻1h00m/)
  await world.clock.advance(20 * 60_000)
  expect(await line(ui)).toMatch(/5h ▰▰▰▰▰ 95% ↻40m/)
  // The engine drops a window whose reset has passed.
  world.figures = measure(60_000, 0, { limits: limits.slice(1) })
  await world.clock.advance(41 * 60_000)
  expect(await line(ui)).toMatch(/5h ▱▱▱▱▱ – reset │ 7d ▰▱▱▱▱ 24%/)
  await ui.unmount()
  for (const look of ['classic', 'minimal']) {
    await run($, `look ${look}`)
    const desktop = await $.ui.mount({ ...band(160), surface: 'desktop' })
    expect(await shown(desktop)).toMatch(/5h  \| –/)
    expect(await shown(desktop)).not.toMatch(/95%/)
    await desktop.unmount()
  }
  expect(await run($, 'show')).toMatch(/🟢 5 HOUR .* –  has reset/)
})

test('limit percents are whole, and 100% only once the limit is reached', async ($, on) => {
  const world = engine(on)
  const ui = await $.ui.mount({ ...band(140), surface: 'terminal' })
  for (const [used, text] of [[23.5, '24%'], [99.7, '99%'], [100, '100%']] as const) {
    await measured($, world, measure(60_000, used))
    expect(await line(ui)).toMatch(new RegExp(`5h [▰▱]+ ${text}`))
  }
  await ui.unmount()
})

test('a figure takes a color only once it runs low', async ($, on) => {
  const world = engine(on)
  await measured($, world, measure(60_000, 42))
  const colorOf = async (text: string) => {
    const ui = await $.ui.mount({ ...band(), surface: 'desktop' })
    const found = (await ui.findAll({ type: 'Text' })).find(t => t.text === text)
    await ui.unmount()
    return found?.props.color
  }
  for (const look of ['classic', 'minimal']) {
    await run($, `look ${look}`)
    await measured($, world, measure(60_000, 42))
    expect(await colorOf('42%')).toBeUndefined()
    await measured($, world, measure(60_000, 75))
    expect(await colorOf('75%')).toBe('warning')
    await measured($, world, measure(60_000, 93))
    expect(await colorOf('93%')).toBe('error')
  }
})

test('Classic and Minimal are drawn in theme colors, with no picture and no fixed color', async ($, on) => {
  const world = engine(on)
  await measured($, world, measure(190_000, 95))
  await turn($, 't')
  for (const look of ['classic', 'minimal']) {
    await run($, `look ${look}`)
    for (const surface of ['desktop', 'vscode'] as const) {
      const ui = await $.ui.mount({ ...band(), surface })
      await ui.press({ key: 'status' })
      const drawn = [...(await ui.findAll({ type: 'Text' })), ...(await ui.findAll({ type: 'Box' }))]
      const colors = drawn.flatMap(x => [x.props.color, x.props.backgroundColor, x.props.borderColor]).filter(Boolean)
      expect(colors.length).toBeGreaterThan(3)
      expect(colors.filter(x => String(x).startsWith('#'))).toEqual([])
      expect(await ui.findAll({ type: 'Svg' })).toEqual([])
      await ui.press({ key: 'status' })
      await ui.unmount()
    }
  }
})

test('the Terminal look keeps its characters, and is monospace off the terminal', async ($, on) => {
  const world = engine(on)
  await measured($, world, measure(60_000, 42))
  await run($, 'look terminal')
  for (const surface of ['desktop', 'vscode'] as const) {
    const ui = await $.ui.mount({ ...band(140), surface })
    expect(await line(ui)).toMatch(/^◆ ctx ━+─+ 30% 60k\/200k │ 5h ▰▰▱▱▱ 42% │ \$1\.84$/)
    expect((await ui.findAll({ type: 'Box' })).some(b => b.props.mono === true)).toBe(true)
    await ui.unmount()
  }
  // In a terminal every look is this one.
  for (const look of LOOKS) {
    await run($, `look ${look}`)
    const ui = await $.ui.mount({ ...band(140), surface: 'terminal' })
    expect(await line(ui)).toMatch(/^◆ ctx ━+─+ 30%/)
    await ui.unmount()
  }
})

test('a reset more than a day away is told in days', async ($, on) => {
  const world = engine(on)
  await measured(
    $,
    world,
    measure(60_000, 0, {
      limits: [
        { kind: 'five_hour', percentUsed: 57, resetsAt: inHours(1.85) },
        { kind: 'seven_day', percentUsed: 24, resetsAt: inHours(119) },
      ],
    }),
  )
  const ui = await $.ui.mount({ ...band(160), surface: 'terminal' })
  expect(await line(ui)).toMatch(/5h ▰▰▰▱▱ 57% ↻1h51m │ 7d ▰▱▱▱▱ 24% ↻4d23h/)
  await ui.unmount()
})

test('a model’s own weekly window joins the band once it runs low', async ($, on) => {
  const world = engine(on)
  const limits = (opus: number) => [
    { kind: 'five_hour', percentUsed: 10 },
    { kind: 'seven_day', percentUsed: 20 },
    { kind: 'seven_day_opus', percentUsed: opus },
  ]
  for (const look of LOOKS) {
    await run($, `look ${look}`)
    await measured($, world, measure(60_000, 0, { limits: limits(40) }))
    const ui = await $.ui.mount({ ...band(180), surface: 'desktop' })
    expect(await shown(ui)).not.toMatch(/7d Opus/)
    await measured($, world, measure(60_000, 0, { limits: limits(91) }))
    expect(await shown(ui)).toMatch(/7d Opus/)
    // The next reply reports the two main windows alone: it stays.
    await measured($, world, measure(61_000, 0, { limits: limits(91).slice(0, 2) }))
    expect(await shown(ui)).toMatch(/7d Opus/)
    await ui.unmount()
  }
})

test('the last change of the context stays through a measure of the cost', async ($, on) => {
  const world = engine(on)
  await measured($, world, measure(60_000, 42))
  await measured($, world, measure(110_000, 42))
  const ui = await $.ui.mount({ ...band(160), surface: 'terminal' })
  expect(await line(ui)).toMatch(/110k\/200k \+50k/)
  await measured($, world, measure(110_000, 42, { usd: 2.1, changed: ['cost'] }))
  expect(await line(ui)).toMatch(/110k\/200k \+50k.*\$2\.10/)
  // After a compaction the change reads as one figure too.
  await measured($, world, measure(20_000, 42))
  expect(await line(ui)).toMatch(/20k\/200k -90k/)
  await ui.unmount()
})

test('a running turn shows its phase and a Stop that aborts it', async ($, on) => {
  const world = engine(on)
  await measured($, world, measure(60_000, 10))
  await turn($, 't1')
  for (const look of LOOKS) {
    await run($, `look ${look}`)
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...band(), surface })
      expect(await shown(ui)).toMatch(/waiting/i)
      await ui.press({ key: 'stop' })
      expect(world.aborted.pop()).toBe('t1')
      await ui.unmount()
    }
  }
})

test('the band counts the seconds of a turn, and rests after it', async ($, on) => {
  const world = engine(on)
  await measured($, world, measure(60_000, 10))
  await turn($, 't1')
  const ui = await $.ui.mount({ ...band(), surface: 'desktop' })
  await world.clock.advance(12_000)
  expect(await shown(ui)).toMatch(/12s total/)
  await complete($, 't1')
  expect(await ui.find({ key: 'stop' })).toBeUndefined()
  await ui.unmount()
})

test('every control is there at every width and in every look', async ($, on) => {
  const world = engine(on)
  await measured($, world, measure(95_000, 57))
  for (const look of LOOKS) {
    await run($, `look ${look}`)
    for (const columns of [220, 140, 100, 70, 50]) {
      for (const surface of SURFACES) {
        const ui = await $.ui.mount({ ...band(columns), surface })
        const isText = surface === 'terminal' || look === 'terminal'
        for (const key of ['model-chip', 'history', 'status', ...(isText ? ['settings'] : [])]) {
          expect(await ui.find({ key })).toBeDefined()
        }
        // The controls' box never shrinks; the meters' box does.
        expect((await ui.findAll({ type: 'Box' })).some(b => b.props.flexShrink === 0)).toBe(true)
        await ui.unmount()
      }
    }
  }
})

test('settings and the side panel are one press into the ⋯ panel', async ($, on) => {
  const world = engine(on)
  await measured($, world, measure(60_000, 10))
  const ui = await $.ui.mount({ ...band(), surface: 'desktop' })
  await ui.press({ key: 'history' })
  await ui.press({ key: 'status' })
  await ui.press({ key: 'status-settings' })
  await ui.press({ key: 'status-pane' })
  expect(world.opened).toEqual(['gauge-timeline', 'gauge-settings', 'gauge'])
  await ui.unmount()
})

test('a narrow band drops the notes first, and keeps one that matters', async ($, on) => {
  const world = engine(on)
  const limits = (five: number) => [
    { kind: 'five_hour', percentUsed: five, resetsAt: inHours(2) },
    { kind: 'seven_day', percentUsed: 24, resetsAt: inHours(100) },
  ]
  await measured($, world, measure(95_000, 0, { limits: limits(57) }))
  const at = async (columns: number) => {
    const ui = await $.ui.mount({ ...band(columns), surface: 'desktop' })
    const text = await shown(ui)
    await ui.unmount()
    return text
  }
  expect(await at(160)).toMatch(/95k \/ 200k.*resets 2h.*7d.*\$1\.84/)
  // The resets outlast the token count, which the percent says already.
  expect(await at(80)).not.toMatch(/95k|resets/)
  expect(await at(80)).toMatch(/48%.*57% \| ↻ 2h00m.*24% \| ↻ 4d4h.*\$1\.84/)
  expect(await at(62)).not.toMatch(/95k|↻/)
  expect(await at(62)).toMatch(/48%.*57%.*24%/)
  expect(await at(34)).toMatch(/48%/)
  await measured($, world, measure(95_000, 0, { limits: limits(92) }))
  expect(await at(66)).toMatch(/92% \| ↻ 2h/)
})

test('text size L stays L in a medium band by dropping detail', async ($, on) => {
  const world = engine(on)
  await measured($, world, measure(95_000, 57))
  await run($, 'size l')
  for (const columns of [200, 110, 80]) {
    const ui = await $.ui.mount({ ...band(columns), surface: 'desktop' })
    const figure = (await ui.findAll({ type: 'Text' })).find(t => t.text === 'Context 48%')
    expect(figure?.props.size).toBe('heading')
    await ui.unmount()
  }
})

test('the text band stays on one line at any width', async ($, on) => {
  const world = engine(on)
  await measured($, world, measure(95_000, 57))
  await run($, 'look terminal')
  await run($, 'models off')
  for (const columns of [200, 120, 80, 60, 45]) {
    const ui = await $.ui.mount({ ...band(columns), surface: 'desktop' })
    const text = await line(ui)
    expect(text.length).toBeLessThanOrEqual(columns)
    if (columns >= 120) expect(text).toMatch(/95k\/200k/)
    if (columns <= 60) expect(text).not.toMatch(/95k\/200k/)
    await ui.unmount()
  }
})

test('a full context fits the narrow text band too: the warning becomes a sign', async ($, on) => {
  const world = engine(on, AT_400K)
  await measured($, world, measure(100_000, 57, { window: 1_000_000 }))
  await run($, 'look terminal')
  await turn($, 't')
  await measured($, world, measure(345_000, 57, { window: 1_000_000 }))
  await complete($, 't')
  for (const columns of [120, 80, 64, 56, 48, 44]) {
    const ui = await $.ui.mount({ ...band(columns), surface: 'desktop' })
    const chip = (await ui.find({ key: 'model-chip' }))!.text
    const text = await line(ui)
    // The controls: the chip, three signs and the dot, with their spaces.
    expect(text.length + chip.length + 10).toBeLessThanOrEqual(columns)
    expect(text).toMatch(columns >= 80 ? /86% .*⚠ compacts soon/ : /86% ⚠/)
    await ui.unmount()
  }
})

test('collapsed, the band is one quiet line that does not follow the clock', async ($, on) => {
  const world = engine(on)
  await measured($, world, measure(60_000, 42))
  await turn($, 't')
  const ui = await $.ui.mount({ ...band(120, { isCollapsed: true }), surface: 'terminal' })
  expect(await shown(ui)).toBe('ctx 30%')
  await world.clock.advance(5000)
  expect(await shown(ui)).toBe('ctx 30%')
  expect(await ui.findAll({ type: 'Button' })).toEqual([])
  await ui.unmount()
})

test('with no client drawing, a line goes under each answer', async ($, on) => {
  const world = engine(on, { surfaces: [] })
  await measured($, world, measure(60_000, 42))
  await turn($, 't2')
  const r = await complete($, 't2', { durationMs: 5000 })
  expect(r.text).toBe('🟢 ctx 30%  ·  🟢 5h 42%  ·  $1.84  ·  ⏱ 5s')
})

test('with a client drawing, the answer is left alone', async ($, on) => {
  const world = engine(on, { surfaces: ['terminal'] })
  await measured($, world, measure(60_000, 42))
  await turn($, 't3')
  const r = await complete($, 't3', { durationMs: 5000 })
  expect(r.text).toBe('done')
})

test('/gauge answers a text snapshot for clients that draw text', async ($, on) => {
  const world = engine(on, { surfaces: ['terminal'] })
  await measured($, world, measure(60_000, 42))
  const text = await run($, '')
  expect(text).toMatch(/🟢 CONTEXT .* 30%  60k \/ 200k/)
  expect(text).toMatch(/🟢 5 HOUR .* 42%/)
  expect(text).toMatch(/clients: terminal/)
})
