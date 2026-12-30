// The model picker: a press per position, Fast mode, the output style. Inside
// the band while it is open, and whole as the /gauge model row.

import type { EngineInterface } from 'claude-code'

import { isCharacters, paletteOf } from '../look'
import { activeSlot, applySlot, isLocked, setStyle, slotLabel, stylesOf, toggleFast } from '../models'
import { readCurrent, readSettings, updateIsPickerOpen } from '../state'
import { openSettings } from './open'
import { choice, rowGap } from './parts'
import type { View } from './parts'

export async function drawPicker($: EngineInterface, e: View) {
  const { look, models } = await readSettings($)
  const cur = await readCurrent($)
  const c = paletteOf(e.surface, look.style)
  const isText = isCharacters(e.surface, look.style)
  const at = activeSlot(cur, models)
  const isBand = e.component === 'AbovePrompt'
  const { Box, Text, Button } = $.ui.resolve(e)
  const pickStyle = async (name?: string) => $.ui.toast(await setStyle($, name))
  const plain = isText ? true : undefined

  const positions = models.slots.map((slot, i) => {
    const isOff = isLocked(slot, models)
    return (
      <Button
        key={`pick-${i}`}
        label={`${isOff ? '⊘ ' : ''}${slotLabel(slot)}`}
        plain={plain}
        variant={i === at ? 'primary' : undefined}
        dimColor={i !== at}
        onPress={() => applySlot($, i)}
      />
    )
  })

  return (
    <Box flexDirection="column" rowGap={rowGap(e.surface, 0.4)} borderStyle={isBand ? 'round' : undefined} borderColor={isBand ? c.rule : undefined} paddingX={isBand ? 1 : undefined}>
      <Box flexDirection="row" flexWrap="wrap" columnGap={isText ? 2 : 1} alignItems="center">
        {positions}
      </Box>
      <Box flexDirection="row" flexWrap="wrap" columnGap={isText ? 2 : 1} alignItems="center">
        <Button key="picker-fast" label={cur.fast ? '⚡ Fast on' : '⚡ Fast'} plain={plain} dimColor={!cur.fast} onPress={() => toggleFast($)} />
        {isText ? (
          <Button key="picker-style" label={`Style: ${cur.outputStyle ?? 'default'}`} plain dimColor onPress={() => pickStyle()} />
        ) : (
          <Box flexDirection="row" alignItems="center" gap="xs">
            <Text dimColor>Style</Text>
            {choice($, e, {
              key: 'picker-style',
              options: stylesOf(cur).map(x => ({ value: x, label: x })),
              value: cur.outputStyle ?? 'default',
              onPick: pickStyle,
            })}
          </Box>
        )}
        <Button key="picker-settings" label="Edit positions" plain={plain} dimColor onPress={() => openSettings($, 'models')} />
        {isBand && <Button key="picker-close" label={isText ? '✕' : 'Close'} plain={plain} dimColor onPress={() => updateIsPickerOpen($, () => false)} />}
      </Box>
    </Box>
  )
}
