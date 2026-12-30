import type { EngineInterface } from 'claude-code'

import type { SettingsTab } from '../../types'
import { updateSettingsTab } from '../state'

export const GAUGE_PANE = 'gauge'
export const SETTINGS_PANE = 'gauge-settings'

export function openGauge($: EngineInterface) {
  return $.ui.open({ id: GAUGE_PANE, title: 'Gauge' })
}

export async function openSettings($: EngineInterface, tab?: SettingsTab) {
  if (tab) await updateSettingsTab($, () => tab)
  return $.ui.open({ id: SETTINGS_PANE, title: 'Gauge settings' })
}
