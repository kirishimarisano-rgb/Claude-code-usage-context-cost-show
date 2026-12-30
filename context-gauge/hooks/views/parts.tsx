// Pieces more than one view draws.

import type { EngineInterface, RenderInput, RenderSurface } from 'claude-code'

import type { LookStyle, Meter, TextSize } from '../../types'
import { bandLimits, contextFill, contextLevel, count, limitLabel, limitLevel, resetIn } from '../format'
import type { Level } from '../format'
import { TEXT } from '../look'
import type { Palette } from '../look'

export type View = RenderInput<'AbovePrompt' | 'Pane' | 'CommandOutput'>

// Space between rows that hold the app's own controls. A terminal's rows need
// none, and it has no half rows.
export const rowGap = (surface: RenderSurface, rows: number) => (surface === 'terminal' ? undefined : rows)

// A control without a frame: in a terminal a plain label, elsewhere a card, so
// the app does not put its own button around a single sign. `label` is its name.
export function sign(
  $: EngineInterface,
  e: View,
  { key, mark, label, dot, onPress }: { key: string; mark: string; label: string; dot?: string; onPress: () => unknown },
) {
  const { Box, Text, Button } = $.ui.resolve(e)
  const press = async () => void (await onPress())
  if (e.surface === 'terminal') return <Button key={key} label={mark} plain dimColor onPress={press} />
  return (
    <Button key={key} label={label} plain onPress={press}>
      <Box key={`${key}-card`} paddingX={1} hover={{ backgroundColor: 'promptBorder' }}>
        <Text dimColor>
          {dot && <Text color={dot}>● </Text>}
          {mark}
        </Text>
      </Box>
    </Button>
  )
}

// ---------- meters ----------

export type Reading = {
  key: string
  label: string
  ratio: number
  percent: string
  // The figure behind the percent, and the same where there is little room.
  note: string
  brief: string
  level: Level
}

// Minimal names a figure's note only once the figure needs you.
export function readings(m: Meter, now: number, style: LookStyle, isAll = false): Reading[] {
  const { limit, ratio, percent } = contextFill(m)
  const isBare = style === 'minimal'
  const level = contextLevel(ratio)
  const used = count(m.tokens ?? 0)
  const context: Reading = {
    key: 'context',
    label: isBare ? 'ctx' : 'Context',
    ratio,
    percent: `${percent}%`,
    note: isBare && m.isAutoCompact ? `compacts at ${count(limit)}` : `${used} / ${count(limit)}`,
    brief: `${used}/${count(limit)}`,
    level,
  }
  const limits = (isAll ? m.limits : bandLimits(m)).map((l): Reading => {
    const left = resetIn(l, now)
    return {
      key: l.kind,
      label: limitLabel(l.kind),
      ratio: l.percent / 100,
      percent: `${l.percent}%`,
      note: left && `resets ${left}`,
      brief: left && `↻ ${left}`,
      level: limitLevel(l.percent),
    }
  })
  return [context, ...limits].map(r => (isBare && r.level === 'ok' ? { ...r, note: '', brief: '' } : r))
}

// A level's bar: a filled part of a thin track. Never an empty track where
// something is used, never past its end.
export function track($: EngineInterface, e: View, ratio: number, level: Level, c: Palette) {
  const { Box } = $.ui.resolve(e)
  const percent = ratio <= 0 ? 0 : Math.max(1, Math.min(100, Math.round(ratio * 100)))
  return (
    <Box width="100%" height={0.3} backgroundColor="promptBorder">
      {percent > 0 && <Box width={`${percent}%`} height={0.3} backgroundColor={c[level] ?? 'inactive'} />}
    </Box>
  )
}

// A figure and its name on one baseline.
export function figure($: EngineInterface, e: View, label: string, value: string, size: TextSize, color?: string) {
  const { Text } = $.ui.resolve(e)
  return (
    <Text size={TEXT[size].value} tabular wrap="truncate-end">
      {label !== '' && (
        <Text size={TEXT[size].note} dimColor>
          {label}{' '}
        </Text>
      )}
      <Text weight="semibold" color={color}>
        {value}
      </Text>
    </Text>
  )
}

// One meter: its name and figure, the note at the far end, the bar beneath.
export function meterCell(
  $: EngineInterface,
  e: View,
  r: Reading,
  { width, note, size, c }: { width: number | string; note: string; size: TextSize; c: Palette },
) {
  const { Box, Text } = $.ui.resolve(e)
  const color = r.level === 'ok' ? undefined : c[r.level]
  return (
    <Box key={`meter-${r.key}`} flexDirection="column" width={width} flexShrink={1} rowGap="xs" overflow="hidden">
      <Box flexDirection="row" justifyContent="space-between" alignItems="flex-end" columnGap={1}>
        <Box flexShrink={0}>{figure($, e, r.label, r.percent, size, color)}</Box>
        {note !== '' && (
          <Text size={TEXT[size].note} tabular dimColor={!color} color={color} wrap="truncate-end">
            {note}
          </Text>
        )}
      </Box>
      {track($, e, r.ratio, r.level, c)}
    </Box>
  )
}

// ---------- settings rows ----------

type Option<T extends string> = { value: T; label: string }

// One of several: a drop-down, or on the phone, which draws none, a button
// that moves on to the next.
export function choice<T extends string>(
  $: EngineInterface,
  e: View,
  { key, options, value, onPick }: { key: string; options: Option<T>[]; value: T; onPick: (value: T) => unknown },
) {
  const pick = async (v: string) => {
    const option = options.find(x => x.value === v)
    if (option) await onPick(option.value)
  }
  if (e.surface === 'mobile') {
    const { Button } = $.ui.resolve(e)
    const at = options.findIndex(x => x.value === value)
    const next = options[(at + 1) % options.length]!
    return <Button key={key} label={options[at]?.label ?? value} onPress={() => pick(next.value)} />
  }
  const { Select } = $.ui.resolve(e)
  return <Select key={key} options={options} value={value} onSelect={v => void pick(v)} />
}
