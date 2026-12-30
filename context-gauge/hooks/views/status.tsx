// Claude's service status and your limits, inside the band. Nothing is
// fetched until Refresh is pressed.

import type { EngineInterface, RenderInput } from 'claude-code'

import type { Meter, ServiceStatus } from '../../types'
import { elapsed, limitLabel, limitLevel, resetIn } from '../format'
import type { Level } from '../format'
import { isCharacters, paletteOf } from '../look'
import type { Palette } from '../look'
import {
  readMeter,
  readServiceStatus,
  readSettings,
  readUsageCheck,
  updateIsStatusOpen,
} from '../state'
import { refreshAll } from '../usage'
import { openGauge, openSettings } from './open'
import { rowGap } from './parts'

export const COMPONENT_LABEL: Record<string, string> = {
  operational: 'up',
  degraded_performance: 'slow',
  partial_outage: 'partial outage',
  major_outage: 'down',
  under_maintenance: 'maintenance',
}

const SLOW = ['degraded_performance', 'under_maintenance', 'minor']
export const statusLevel = (status: string): Level =>
  status === 'operational' || status === 'none' ? 'ok' : SLOW.includes(status) ? 'warn' : 'hot'

const colorOf = (status: string, c: Palette) => c[statusLevel(status)] ?? 'success'
export const statusColor = (st: ServiceStatus, c: Palette) => (st.error ? c.rule : colorOf(st.indicator, c))

export const limitsText = (m: Meter | null, now: number) =>
  (m?.limits ?? [])
    .map(x => {
      const left = resetIn(x, now)
      return `${limitLabel(x.kind)} ${x.percent}%${left && ` ↻${left}`}`
    })
    .join(' · ')

export async function drawStatus($: EngineInterface, e: RenderInput<'AbovePrompt'>) {
  const { look } = await readSettings($)
  const c = paletteOf(e.surface, look.style)
  const isText = isCharacters(e.surface, look.style)
  const st = await readServiceStatus($)
  const check = await readUsageCheck($)
  const m = await readMeter($)
  const now = await $.clock.now()
  const { Box, Text, Button } = $.ui.resolve(e)
  const plain = isText ? true : undefined
  return (
    <Box flexDirection="column" rowGap={rowGap(e.surface, 0.3)} borderStyle="round" borderColor={c.rule} paddingX={1}>
      <Box flexDirection="row" flexWrap="wrap" columnGap={2}>
        <Text weight="semibold">Claude status & usage</Text>
        {st ? (
          <Text color={st.error ? c.hot : colorOf(st.indicator, c)}>{st.error ? `check failed: ${st.error}` : st.description || st.indicator}</Text>
        ) : (
          <Text dimColor>not checked yet</Text>
        )}
        {st && <Text dimColor>· {elapsed(now - st.at)} ago</Text>}
      </Box>
      {st && st.components.length > 0 && (
        <Box flexDirection="row" flexWrap="wrap" columnGap={2}>
          {st.components.map(x => (
            <Box flexDirection="row">
              <Text color={colorOf(x.status, c)}>● </Text>
              <Text dimColor>
                {x.name} {COMPONENT_LABEL[x.status] ?? x.status.replace(/_/g, ' ')}
              </Text>
            </Box>
          ))}
        </Box>
      )}
      {st?.incidents.map(i => (
        <Text color={i.impact === 'none' || i.impact === 'minor' ? c.warn : c.hot} wrap="truncate-end">
          ⚠ {i.name} ({i.status})
        </Text>
      ))}
      {(m?.limits ?? []).length > 0 && (
        <Box flexDirection="row" flexWrap="wrap" columnGap={2}>
          {m!.limits.map(x => {
            const level = limitLevel(x.percent)
            const left = resetIn(x, now)
            return (
              <Box flexDirection="row">
                <Text dimColor>{limitLabel(x.kind)} </Text>
                <Text tabular color={level === 'ok' ? undefined : c[level]}>
                  {x.percent}%
                </Text>
                {left !== '' && <Text dimColor> resets {left}</Text>}
              </Box>
            )
          })}
          {check && !check.error && <Text dimColor>· read {elapsed(now - check.at)} ago</Text>}
        </Box>
      )}
      {check?.error && <Text color={c.warn}>Usage: {check.error}</Text>}
      <Box flexDirection="row" flexWrap="wrap" columnGap={isText ? 2 : 1}>
        <Button key="status-refresh" label="↻ Refresh" plain={plain} onPress={() => refreshAll($)} />
        <Button key="status-pane" label="Side panel" plain={plain} dimColor onPress={() => openGauge($)} />
        <Button key="status-settings" label="Settings" plain={plain} dimColor onPress={() => openSettings($)} />
        <Button key="status-close" label={isText ? '✕' : 'Close'} plain={plain} dimColor onPress={() => updateIsStatusOpen($, () => false)} />
      </Box>
    </Box>
  )
}
