// The side panel, and the live /gauge row: every figure, the running turn,
// the last turns, and what fills the context.

import type { EngineInterface, RenderInput } from 'claude-code'

import type { Live, Look, Meter, TurnRow } from '../../types'
import {
  bar,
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
  speed,
  toolName,
} from '../format'
import { stopTurn } from '../live'
import { isCharacters, paletteOf } from '../look'
import type { Palette } from '../look'
import { cancelWrap } from '../rules'
import { compactText, ruleText, toggleCollapsed } from '../settings'
import { readHistory, readIsCollapsed, readLive, readMeter, readSettings, readTick, readWrap } from '../state'
import { openSettings } from './open'
import { meterCell, readings, track } from './parts'
import { drawPicker } from './picker'

type GaugeView = RenderInput<'Pane' | 'CommandOutput'>
type Draw = { c: Palette; look: Look; isText: boolean; now: number; width: number }

export async function drawGauge($: EngineInterface, e: GaugeView, columns: number) {
  const m = await readMeter($)
  const l = await readLive($)
  const turns = await readHistory($)
  const w = await readWrap($)
  const s = await readSettings($)
  const isFolded = await readIsCollapsed($)
  if (l || w.pending) await readTick($)
  const d: Draw = {
    c: paletteOf(e.surface, s.look.style),
    look: s.look,
    isText: isCharacters(e.surface, s.look.style),
    now: await $.clock.now(),
    width: Math.max(12, columns - 2),
  }
  const { Box, Text, Button } = $.ui.resolve(e)

  // Minimized in the desktop app: what reads at a glance, and nothing to press.
  if (e.component === 'Pane' && e.props.placement === 'widget') return drawGlance($, e, m, l, d)

  const plain = d.isText ? true : undefined
  const header = (
    <Box flexDirection="row" justifyContent="space-between">
      <Button key="fold" label={isFolded ? '◂ expand' : '▸ fold'} plain={plain} dimColor hotkey="f" onPress={() => toggleCollapsed($)} />
      <Button key="pane-settings" label="⚙ settings" plain={plain} dimColor onPress={() => openSettings($)} />
    </Box>
  )
  if (isFolded) {
    return (
      <Box flexDirection="column" mono={plain}>
        {header}
        {drawGlance($, e, m, l, d)}
      </Box>
    )
  }

  return (
    <Box flexDirection="column" mono={plain} rowGap={d.isText ? undefined : 'md'}>
      {header}
      {(e.surface === 'mobile' || e.surface === 'vscode') && s.models.isShown && (await drawPicker($, e))}
      {m && (d.isText ? drawTextMeters($, e, m, d) : drawMeters($, e, m, d))}
      {m && (
        <Box flexDirection="column" marginTop={d.isText ? 1 : undefined}>
          <Text dimColor>
            {[
              m.usd !== undefined && `${dollars(m.usd)} this session`,
              m.isAutoCompact && m.threshold && `auto-compact at ${count(m.threshold)}`,
              m.percent !== undefined && m.threshold && `${m.percent}% of the ${count(m.window)} window`,
            ]
              .filter(Boolean)
              .join(' · ')}
          </Text>
          <Text dimColor>
            wrap-up 5h {ruleText(s.wrap5h)} · 7d {ruleText(s.wrap7d)} · /compact {compactText(s)}
          </Text>
        </Box>
      )}
      {w.pending && (
        <Box flexDirection="row" alignItems="center" gap={1}>
          <Text color={d.c.hot}>wrap-up in {elapsed(w.pending.deadline - d.now)}</Text>
          <Button key="pane-wrap-cancel" label="Cancel" onPress={() => cancelWrap($)} />
        </Box>
      )}
      {l && drawTurn($, e, l, d)}
      {turns.length > 0 && drawRecent($, e, turns, d)}
      {m && m.categories.length > 0 && drawBreakdown($, e, m, d)}
    </Box>
  )
}

function heading($: EngineInterface, e: GaugeView, title: string, d: Draw) {
  const { Box, Text } = $.ui.resolve(e)
  if (!d.isText) {
    return (
      <Text size="footnote" weight="semibold" dimColor>
        {title}
      </Text>
    )
  }
  return (
    <Box marginTop={1}>
      <Text color={d.c.accent} bold>
        {title.toUpperCase()}
      </Text>
    </Box>
  )
}

function drawGlance($: EngineInterface, e: GaugeView, m: Meter | null, l: Live | null, d: Draw) {
  const { Box, Text } = $.ui.resolve(e)
  return (
    <Box flexDirection="column">
      {m &&
        readings(m, d.now, 'minimal').map(r => (
          <Text tabular color={r.level === 'ok' && !d.isText ? undefined : d.c[r.level]}>
            {r.label} {r.percent}
          </Text>
        ))}
      {l && (
        <Text color={d.c.accent}>
          {d.isText ? PHASE[l.phase] : `● ${PHASE_NAME[l.phase]}`} {elapsed(d.now - l.phaseSince)}
        </Text>
      )}
    </Box>
  )
}

function drawMeters($: EngineInterface, e: GaugeView, m: Meter, d: Draw) {
  const { Box } = $.ui.resolve(e)
  return (
    <Box flexDirection="column" rowGap="md">
      {readings(m, d.now, 'classic', true).map(r => meterCell($, e, r, { width: '100%', note: r.note, size: d.look.size, c: d.c }))}
    </Box>
  )
}

function drawTextMeters($: EngineInterface, e: GaugeView, m: Meter, d: Draw) {
  const { Box, Text } = $.ui.resolve(e)
  const { limit, ratio, percent } = contextFill(m)
  const rows = [
    { label: 'ctx', ratio, value: `${percent}%`, note: `${count(m.tokens ?? 0)}/${count(limit)}`, level: contextLevel(ratio) },
    ...m.limits.map(x => {
      const left = resetIn(x, d.now)
      return { label: limitLabel(x.kind), ratio: x.percent / 100, value: `${x.percent}%`, note: left && `↻${left}`, level: limitLevel(x.percent) }
    }),
  ]
  const label = Math.max(...rows.map(r => r.label.length)) + 1
  const cells = Math.max(6, Math.min(24, d.width - label - 14))
  return (
    <Box flexDirection="column">
      {heading($, e, 'Usage', d)}
      {rows.map(r => {
        const [a, b] = bar(r.ratio, cells)
        return (
          <Box flexDirection="row">
            <Text dimColor>{r.label.padEnd(label)}</Text>
            <Text color={d.c[r.level]}>{a}</Text>
            <Text color={d.c.rule}>{b}</Text>
            <Text color={r.level === 'hot' ? d.c.hot : undefined}> {r.value.padStart(4)}</Text>
            <Text dimColor> {r.note}</Text>
          </Box>
        )
      })}
    </Box>
  )
}

function drawTurn($: EngineInterface, e: GaugeView, l: Live, d: Draw) {
  const { Box, Text, Button } = $.ui.resolve(e)
  const t = phaseTimes(l, d.now)
  const tps = speed(l)
  return (
    <Box flexDirection="column">
      {heading($, e, 'This turn', d)}
      <Box flexDirection="row" alignItems="center" gap={1}>
        <Text color={d.c.accent}>{d.isText ? PHASE[l.phase] : `● ${PHASE_NAME[l.phase]}`}</Text>
        <Text tabular>{elapsed(t.open)}</Text>
        <Box flexGrow={1} />
        <Button key="pane-stop" label="■ Stop" hotkey="s" onPress={() => stopTurn($)} />
      </Box>
      <Text tabular dimColor>
        total {elapsed(t.total)} · think {elapsed(t.think)} · write {elapsed(t.write)} · tools {elapsed(t.tools)}
      </Text>
      <Text tabular dimColor>
        {count(l.outTokens)} out{tps !== null ? ` · ${tps} tok/s` : ''}
      </Text>
      {l.tools.slice(-8).map(x => (
        <Box flexDirection="row" gap={1}>
          <Text color={x.ms === null ? d.c.accent : x.isError ? d.c.hot : (d.c.ok ?? 'success')}>{x.ms === null ? '◌' : x.isError ? '✕' : '✓'}</Text>
          <Box width={20}>
            <Text dimColor wrap="truncate-end">
              {toolName(x.name)}
            </Text>
          </Box>
          <Text tabular dimColor>
            {elapsed(x.ms ?? d.now - x.startedAt)}
          </Text>
        </Box>
      ))}
    </Box>
  )
}

function drawRecent($: EngineInterface, e: GaugeView, turns: TurnRow[], d: Draw) {
  const { Box, Text } = $.ui.resolve(e)
  return (
    <Box flexDirection="column">
      {heading($, e, 'Recent turns', d)}
      {turns
        .slice(-5)
        .reverse()
        .map((r, i) => (
          <Box flexDirection="row">
            <Text color={i === 0 ? undefined : d.c.rule}>{i === 0 ? '● ' : '○ '}</Text>
            <Text tabular>{elapsed(r.ms)}</Text>
            <Text tabular dimColor>
              {r.thinkMs ? ` · think ${elapsed(r.thinkMs)}` : ''}
              {r.tps ? ` · ${r.tps} tok/s` : ''}
              {r.tools ? ` · ${r.tools} ${r.tools === 1 ? 'tool' : 'tools'}` : ''}
              {r.isAborted ? ' · stopped' : ''}
            </Text>
          </Box>
        ))}
    </Box>
  )
}

// What fills the context, largest first. The shares are of what compaction
// waits for, as the context meter's percent is.
function drawBreakdown($: EngineInterface, e: GaugeView, m: Meter, d: Draw) {
  const { Box, Text } = $.ui.resolve(e)
  const { limit } = contextFill(m)
  const share = (tokens: number) => (limit ? tokens / limit : 0)
  const rows = [...m.categories]
    .filter(x => !/free space|buffer/i.test(x.name))
    .sort((a, b) => b.tokens - a.tokens)
    .slice(0, 8)
  return (
    <Box flexDirection="column" rowGap={d.isText ? undefined : 'sm'}>
      {heading($, e, 'Context breakdown', d)}
      {rows.map(x => {
        const figure = `${count(x.tokens)} · ${Math.max(0.1, Math.round(share(x.tokens) * 1000) / 10)}%`
        return d.isText ? (
          <Box flexDirection="row">
            <Text dimColor>{x.name} </Text>
            <Text>{figure}</Text>
          </Box>
        ) : (
          <Box flexDirection="column" rowGap="xs">
            <Box flexDirection="row" justifyContent="space-between" gap={1}>
              <Text size="footnote" dimColor wrap="truncate-end">
                {x.name}
              </Text>
              <Text size="footnote" tabular>
                {figure}
              </Text>
            </Box>
            {track($, e, share(x.tokens), 'ok', { ...d.c, ok: 'inactive' })}
          </Box>
        )
      })}
    </Box>
  )
}
