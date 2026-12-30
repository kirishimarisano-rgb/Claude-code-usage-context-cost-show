// The band above the prompt.

import type { EngineInterface, RenderInput } from 'claude-code'

import type { Live, Look, Meter, Wrap } from '../../types'
import {
  bar,
  bandLimits,
  contextFill,
  contextLevel,
  count,
  dollars,
  elapsed,
  limitLabel,
  limitLevel,
  PHASE,
  PHASE_NAME,
  phaseTimes,
  resetIn,
  runningTool,
  speed,
  toolName,
} from '../format'
import { stopTurn } from '../live'
import { isCharacters, paletteOf, ROOM, TEXT } from '../look'
import type { Palette } from '../look'
import { activeSlot, runningLabel } from '../models'
import { cancelWrap, fireWrap } from '../rules'
import {
  readCurrent,
  readIsPickerOpen,
  readIsStatusOpen,
  readLive,
  readMeter,
  readServiceStatus,
  readSettings,
  readTick,
  readWrap,
  updateIsPickerOpen,
  updateIsStatusOpen,
} from '../state'
import { openTimeline } from '../timeline'
import { openGauge, openSettings } from './open'
import { figure, meterCell, readings, rowGap, sign } from './parts'
import type { Reading } from './parts'
import { drawPicker } from './picker'
import { drawStatus, statusColor } from './status'

type Band = RenderInput<'AbovePrompt'>

export async function drawBand($: EngineInterface, e: Band) {
  const m = await readMeter($)
  const l = await readLive($)
  if (!m && !l) return null
  const { look } = await readSettings($)
  const c = paletteOf(e.surface, look.style)
  const { Box, Text } = $.ui.resolve(e)
  if (e.props.isCollapsed) {
    // Nothing of it shows: one line, and no second hand.
    return <Text dimColor>ctx {m ? contextFill(m).percent : 0}%</Text>
  }
  const w = await readWrap($)
  if (l || w.pending) await readTick($)
  const now = await $.clock.now()
  const isText = isCharacters(e.surface, look.style)
  return (
    <Box flexDirection="column" mono={isText ? true : undefined} rowGap={rowGap(e.surface, 0.5)}>
      {w.pending && drawPending($, e, w.pending, now, c)}
      {m && (isText ? await drawTextRow($, e, m, now, c) : await drawMeterRow($, e, m, look, now, c))}
      {(await readIsPickerOpen($)) && (await drawPicker($, e))}
      {(await readIsStatusOpen($)) && (await drawStatus($, e))}
      {l && (isText ? drawTextLive($, e, l, now, c) : drawLive($, e, l, look, now, c))}
    </Box>
  )
}

function drawPending($: EngineInterface, e: Band, pending: NonNullable<Wrap['pending']>, now: number, c: Palette) {
  const { Box, Text, Button } = $.ui.resolve(e)
  return (
    <Box flexDirection="row" flexWrap="wrap" alignItems="center" gap={1}>
      <Text color={c.hot}>{pending.label}</Text>
      <Text dimColor>wrap-up prompt in {elapsed(pending.deadline - now)}</Text>
      <Button key="wrap-cancel" label="Cancel" hotkey="c" onPress={() => cancelWrap($)} />
      <Button key="wrap-now" label="Send now" dimColor onPress={() => fireWrap($)} />
    </Box>
  )
}

// One of the two at a time: opening either closes the other.
async function togglePicker($: EngineInterface) {
  await updateIsStatusOpen($, () => false)
  await updateIsPickerOpen($, x => !x)
}

async function toggleStatus($: EngineInterface) {
  await updateIsPickerOpen($, () => false)
  await updateIsStatusOpen($, x => !x)
}

// Where the session stands among the positions: ○○○●○.
const positionDots = (n: number, at: number | null) => Array.from({ length: n }, (_, i) => (i === at ? '●' : '○')).join('')

// ---------- in characters ----------

// The text band on one line: the richest form that fits `cells`, dropping the
// delta, then the reset times, the token counts, the cost, then narrowing the
// bars, and last the weekly window.
function fitText(m: Meter, now: number, cells: number) {
  const { limit, ratio, percent } = contextFill(m)
  const limits = bandLimits(m)
  const all = limits.map(x => x.kind)
  const levels = [
    { ctxBar: 16, blocks: 5, tokens: true, delta: true, resets: true, cost: true, kinds: all },
    { ctxBar: 16, blocks: 5, tokens: true, delta: false, resets: true, cost: true, kinds: all },
    { ctxBar: 16, blocks: 5, tokens: true, delta: false, resets: false, cost: true, kinds: all },
    { ctxBar: 12, blocks: 5, tokens: false, delta: false, resets: false, cost: true, kinds: all },
    { ctxBar: 10, blocks: 4, tokens: false, delta: false, resets: false, cost: false, kinds: all },
    { ctxBar: 8, blocks: 3, tokens: false, delta: false, resets: false, cost: false, kinds: all },
    { ctxBar: 6, blocks: 3, tokens: false, delta: false, resets: false, cost: false, kinds: ['five_hour'] },
  ]
  const width = (f: (typeof levels)[number]) => {
    let w = 2 + 4 + f.ctxBar + 1 + `${percent}%`.length
    if (f.tokens && m.tokens !== undefined) w += 1 + `${count(m.tokens)}/${count(limit)}`.length
    if (f.delta && m.delta) w += 2 + count(m.delta).length
    if (contextLevel(ratio) === 'hot') w += 16
    for (const x of limits) {
      if (!f.kinds.includes(x.kind)) continue
      w += 3 + limitLabel(x.kind).length + 1 + f.blocks + 1 + `${x.percent}%`.length
      if (f.resets) w += 2 + resetIn(x, now).length
    }
    if (f.cost && m.usd !== undefined) w += 3 + dollars(m.usd).length
    return w
  }
  return levels.find(f => width(f) <= cells) ?? levels[levels.length - 1]!
}

async function drawTextRow($: EngineInterface, e: Band, m: Meter, now: number, c: Palette) {
  const { Box, Text, Button } = $.ui.resolve(e)
  const prefs = (await readSettings($)).models
  const cur = await readCurrent($)
  const status = await readServiceStatus($)
  const isOpen = await readIsPickerOpen($)
  const { limit, ratio, percent } = contextFill(m)
  const level = contextLevel(ratio)
  const name = `${positionDots(prefs.slots.length, activeSlot(cur, prefs))} ${cur.fast ? '⚡ ' : ''}${runningLabel(cur, prefs)}`
  // What the controls beside the meters take, and a little to spare: the
  // meters drop detail and clip, the controls never do.
  const pad = e.surface === 'terminal' ? 1 : 2
  const controls = (prefs.isShown ? name.length + 2 + pad : 0) + 4 + 3 * pad
  const fit = fitText(m, now, Math.max(16, e.props.bodyColumns - controls - 5))
  const [used, free] = bar(ratio, fit.ctxBar)
  const sep = <Text color={c.rule}> │ </Text>
  const chip = `${name} ${isOpen ? '⌄' : '›'}`
  return (
    <Box flexDirection="row" alignItems="center" columnGap={1}>
      <Box flexGrow={1} flexShrink={1} minWidth={10} flexDirection="row" overflow="hidden">
        <Text color={c.accent}>◆ </Text>
        <Text dimColor>ctx </Text>
        <Text color={c[level]}>{used}</Text>
        <Text color={c.rule}>{free}</Text>
        <Text color={c[level]} bold>
          {' '}
          {percent}%
        </Text>
        {fit.tokens && m.tokens !== undefined && (
          <Text dimColor>
            {' '}
            {count(m.tokens)}/{count(limit)}
          </Text>
        )}
        {fit.delta && m.delta ? (
          <Text dimColor>
            {' '}
            {m.delta > 0 ? '+' : ''}
            {count(m.delta)}
          </Text>
        ) : null}
        {level === 'hot' && <Text color={c.hot}> ⚠ compacts soon</Text>}
        {bandLimits(m)
          .filter(x => fit.kinds.includes(x.kind))
          .map(x => {
            const color = c[limitLevel(x.percent)]
            const [a, b] = bar(x.percent / 100, fit.blocks, '▰', '▱')
            const left = resetIn(x, now)
            return (
              <Box flexDirection="row">
                {sep}
                <Text dimColor>{limitLabel(x.kind)} </Text>
                <Text color={color}>{a}</Text>
                <Text color={c.rule}>{b}</Text>
                <Text color={color}> {x.percent}%</Text>
                {fit.resets && left !== '' && <Text dimColor> ↻{left}</Text>}
              </Box>
            )
          })}
        {fit.cost && m.usd !== undefined && (
          <Box flexDirection="row">
            {sep}
            <Text dimColor>{dollars(m.usd)}</Text>
          </Box>
        )}
      </Box>
      <Box flexDirection="row" alignItems="center" columnGap={e.surface === 'terminal' ? 1 : undefined} flexShrink={0}>
        {prefs.isShown &&
          (e.surface === 'terminal' ? (
            <Button key="model-chip" label={chip} plain dimColor={!isOpen} onPress={() => togglePicker($)} />
          ) : (
            sign($, e, { key: 'model-chip', mark: chip, label: `Model: ${runningLabel(cur, prefs)}`, onPress: () => togglePicker($) })
          ))}
        {sign($, e, { key: 'status', mark: '◉', label: 'Claude status and usage', onPress: () => toggleStatus($) })}
        <Text color={status ? statusColor(status, c) : c.rule}>{status ? '●' : '○'}</Text>
        {sign($, e, { key: 'history', mark: '≡', label: 'History', onPress: () => openTimeline($) })}
        {sign($, e, { key: 'settings', mark: '⚙', label: 'Gauge settings', onPress: () => openSettings($) })}
      </Box>
    </Box>
  )
}

function drawTextLive($: EngineInterface, e: Band, l: Live, now: number, c: Palette) {
  const { Box, Text, Button } = $.ui.resolve(e)
  const t = phaseTimes(l, now)
  const tps = speed(l)
  const running = runningTool(l)
  return (
    <Box flexDirection="row" flexWrap="wrap" alignItems="center">
      <Text color={c.accent}>{PHASE[l.phase]} </Text>
      <Text>{elapsed(t.open)}</Text>
      <Text color={c.rule}> │ </Text>
      <Text dimColor>turn {elapsed(t.total)}</Text>
      {t.think > 0 && <Text dimColor> · think {elapsed(t.think)}</Text>}
      {tps !== null && <Text dimColor> · {tps} tok/s</Text>}
      {running && (
        <Text dimColor>
          {' '}
          · {toolName(running.name)} {elapsed(now - running.startedAt)}
        </Text>
      )}
      <Text>{'  '}</Text>
      <Button key="stop" label="■ Stop" hotkey="s" onPress={() => stopTurn($)} />
      <Text> </Text>
      <Button key="pane" label="Panel" dimColor onPress={() => openGauge($)} />
    </Box>
  )
}

// ---------- in the app's own elements ----------

// What the row says at one width: which meters, which notes, and the rest.
type Fit = {
  notes: 'note' | 'brief' | 'resets' | 'alert' | 'none'
  cost: 'named' | 'bare' | 'none'
  hasDots: boolean
  kinds: 'all' | 'no week' | 'context'
}

// From the fullest down. The text keeps its size; what goes first is what is
// said elsewhere, and a meter running low is the last to lose its note.
const FITS: Fit[] = [
  { notes: 'note', cost: 'named', hasDots: true, kinds: 'all' },
  { notes: 'brief', cost: 'named', hasDots: true, kinds: 'all' },
  { notes: 'brief', cost: 'bare', hasDots: false, kinds: 'all' },
  { notes: 'resets', cost: 'bare', hasDots: false, kinds: 'all' },
  { notes: 'alert', cost: 'bare', hasDots: false, kinds: 'all' },
  { notes: 'alert', cost: 'none', hasDots: false, kinds: 'all' },
  { notes: 'none', cost: 'none', hasDots: false, kinds: 'all' },
  { notes: 'none', cost: 'none', hasDots: false, kinds: 'no week' },
  { notes: 'none', cost: 'none', hasDots: false, kinds: 'context' },
]

const isKept = (r: Reading, f: Fit) =>
  f.kinds === 'all' || r.key === 'context' || (f.kinds === 'no week' && (r.key !== 'seven_day' || r.level !== 'ok'))

const noteOf = (r: Reading, f: Fit) => {
  if (f.notes === 'none') return ''
  if (f.notes === 'note') return r.note
  if (r.level !== 'ok' || f.notes === 'brief') return r.brief
  return f.notes === 'resets' && r.key !== 'context' ? r.brief : ''
}

const COST = { named: 'Cost', bare: '', none: '' }

async function drawMeterRow($: EngineInterface, e: Band, m: Meter, look: Look, now: number, c: Palette) {
  const { Box, Text, Button } = $.ui.resolve(e)
  const prefs = (await readSettings($)).models
  const cur = await readCurrent($)
  const status = await readServiceStatus($)
  const isTroubled = status !== null && !status.error && status.indicator !== 'none'
  const name = `${cur.fast ? '⚡ ' : ''}${runningLabel(cur, prefs)}`
  const at = activeSlot(cur, prefs)
  const isBare = look.style === 'minimal'
  const gap = isBare ? 2 : 3
  const all = readings(m, now, look.style)
  const cost = m.usd === undefined ? '' : dollars(m.usd)

  // Estimated in cells of the app's code font: its text is a little narrower.
  const widthOf = (r: Reading, f: Fit) => {
    const note = noteOf(r, f)
    const text = r.label.length + 1 + r.percent.length + (note ? note.length + 2 : 0)
    return Math.ceil((isBare ? text : Math.max(10, text)) * ROOM[look.size])
  }
  const cellsOf = (f: Fit) => {
    const chip = prefs.isShown ? name.length + 4 + (f.hasDots && !isBare ? prefs.slots.length : 0) : 0
    const costs = f.cost === 'none' || !cost ? 0 : Math.ceil((cost.length + (f.cost === 'named' && !isBare ? 5 : 0)) * ROOM[look.size])
    const meters = all.filter(r => isKept(r, f)).reduce((sum, r) => sum + widthOf(r, f) + gap, 0)
    return meters + costs + 2 + chip + (isTroubled ? 9 : 7)
  }
  const fit = FITS.find(f => cellsOf(f) <= e.props.bodyColumns) ?? FITS[FITS.length - 1]!
  const shown = all.filter(r => isKept(r, fit))
  const hasDots = fit.hasDots && !isBare

  return (
    <Box flexDirection="row" alignItems="center" columnGap={2}>
      <Box flexGrow={1} flexShrink={1} minWidth={10} flexDirection="row" alignItems="flex-start" columnGap={gap} overflow="hidden">
        {shown.map(r =>
          isBare ? drawFigure($, e, r, noteOf(r, fit), look, c) : meterCell($, e, r, { width: widthOf(r, fit), note: noteOf(r, fit), size: look.size, c }),
        )}
        {fit.cost !== 'none' && cost !== '' && <Box flexShrink={0}>{figure($, e, isBare ? '' : COST[fit.cost], cost, look.size)}</Box>}
      </Box>
      <Box flexDirection="row" alignItems="center" columnGap="xs" flexShrink={0}>
        {prefs.isShown && (
          <Button key="model-chip" label={`Model: ${name}`} onPress={() => togglePicker($)}>
            {hasDots && prefs.slots.map((_, i) => (i === at ? <Text color={c.accent}>•</Text> : <Text dimColor>•</Text>))}
            {hasDots ? ' ' : ''}
            {name}
          </Button>
        )}
        {sign($, e, { key: 'history', mark: '◷', label: 'History', onPress: () => openTimeline($) })}
        {sign($, e, {
          key: 'status',
          mark: '⋯',
          label: 'Status, usage and settings',
          dot: isTroubled ? statusColor(status, c) : undefined,
          onPress: () => toggleStatus($),
        })}
      </Box>
    </Box>
  )
}

// Minimal's meter: the figure alone, its color and note only when it matters.
function drawFigure($: EngineInterface, e: Band, r: Reading, note: string, look: Look, c: Palette) {
  const { Box, Text } = $.ui.resolve(e)
  const color = r.level === 'ok' ? undefined : c[r.level]
  return (
    <Box key={`meter-${r.key}`} flexDirection="row" alignItems="flex-end" columnGap={1} flexShrink={0}>
      {figure($, e, r.label, r.percent, look.size, color)}
      {note !== '' && (
        <Text size={TEXT[look.size].note} tabular color={color}>
          {note}
        </Text>
      )}
    </Box>
  )
}

// The running turn: what Claude does now, where the time went, and Stop.
function drawLive($: EngineInterface, e: Band, l: Live, look: Look, now: number, c: Palette) {
  const { Box, Text, Button } = $.ui.resolve(e)
  const t = phaseTimes(l, now)
  const tps = speed(l)
  const running = runningTool(l)
  const size = TEXT[look.size]
  const isWide = e.props.bodyColumns >= 84
  const parts = [
    { name: 'think', ms: t.think, color: c.accent },
    { name: 'write', ms: t.write, color: 'suggestion' },
    { name: 'tools', ms: t.tools, color: 'inactive' },
  ].filter(p => p.ms >= 1000)
  const spent = parts.reduce((a, p) => a + p.ms, 0)
  const facts = [`${elapsed(t.total)} total`, tps !== null && `${tps} tok/s`]
  return (
    <Box flexDirection="row" alignItems="center" gap={2}>
      <Box flexGrow={1} flexShrink={1} minWidth={10} flexDirection="row" alignItems="center" gap={2} overflow="hidden">
        <Box flexDirection="row" alignItems="center" gap="xs" flexShrink={0}>
          <Text color={c.accent}>●</Text>
          <Text size={size.value} weight="medium">
            {running ? toolName(running.name) : PHASE_NAME[l.phase]}
          </Text>
          <Text size={size.value} tabular>
            {elapsed(running ? now - running.startedAt : t.open)}
          </Text>
        </Box>
        {look.style === 'classic' && isWide && parts.length > 0 && (
          <Box flexDirection="row" alignItems="center" gap={1} flexShrink={0}>
            <Box flexDirection="row" width={16} height={0.3} columnGap={0.25}>
              {parts.map(p => (
                <Box key={`share-${p.name}`} width={`${Math.max(4, Math.floor((p.ms / spent) * 96))}%`} height={0.3} backgroundColor={p.color} />
              ))}
            </Box>
            {parts.map(p => (
              <Text size={size.note} tabular dimColor>
                <Text color={p.color}>●</Text> {p.name} {elapsed(p.ms)}
              </Text>
            ))}
          </Box>
        )}
        <Text size={size.note} tabular dimColor wrap="truncate-end">
          {facts.filter(Boolean).join(' · ')}
        </Text>
      </Box>
      <Box flexShrink={0}>
        <Button key="stop" label="■ Stop" hotkey="s" onPress={() => stopTurn($)} />
      </Box>
    </Box>
  )
}
