// The settings page, in four tabs.

import type { EngineInterface, RenderChildren, RenderInput } from 'claude-code'

import type { CompactMode, EffortName, FooterMode, LookStyle, SettingsTab, Slot } from '../../types'
import { compactsAt, count } from '../format'
import { isCharacters, paletteOf } from '../look'
import { effortLabel, EFFORTS, isLocked, MODEL_CHOICES, MODEL_ID, modelLabel, setStyle, setYouShouldKnow, stylesOf, toggleFast } from '../models'
import { changeSettings, clampPercent, SIZES, withRule } from '../settings'
import {
  readCurrent,
  readCustomSlot,
  readMeter,
  readSettings,
  readSettingsTab,
  updateCustomSlot,
  updateSettingsTab,
} from '../state'
import { openTimeline } from '../timeline'
import { choice, rowGap } from './parts'

type SettingsView = RenderInput<'Pane' | 'CommandOutput'>

const TABS: [SettingsTab, string][] = [
  ['usage', 'Usage'],
  ['models', 'Models'],
  ['timeline', 'Timeline'],
  ['display', 'Display'],
]
const COMPACT: { value: CompactMode; label: string }[] = [
  { value: 'off', label: 'Off' },
  { value: 'remind', label: 'Remind' },
  { value: 'auto', label: 'Auto' },
]
const FOOTER: { value: FooterMode; label: string }[] = [
  { value: 'auto', label: 'Auto' },
  { value: 'on', label: 'On' },
  { value: 'off', label: 'Off' },
]
const STYLE: { value: LookStyle; label: string }[] = [
  { value: 'classic', label: 'Classic' },
  { value: 'minimal', label: 'Minimal' },
  { value: 'terminal', label: 'Terminal' },
]
const CUSTOM = 'custom…'

export async function drawSettings($: EngineInterface, e: SettingsView) {
  const s = await readSettings($)
  const cur = await readCurrent($)
  const tab = await readSettingsTab($)
  const typing = await readCustomSlot($)
  const m = await readMeter($)
  const point = compactsAt(m)
  const c = paletteOf(e.surface, s.look.style)
  const isText = isCharacters(e.surface, s.look.style)
  const { Box, Text, Button } = $.ui.resolve(e)
  const Input = e.surface === 'mobile' ? undefined : $.ui.resolve(e).Input

  const section = (title: string, note: string, ...rows: RenderChildren[]) => (
    <Box flexDirection="column" marginTop={1} rowGap={rowGap(e.surface, 0.3)}>
      <Text color={isText ? c.accent : undefined} weight="semibold">
        {title}
      </Text>
      <Text size="footnote" dimColor>
        {note}
      </Text>
      {rows}
    </Box>
  )

  // A name, its controls, and what they mean, each in its own column.
  const row = (label: string, hint: string, ...controls: RenderChildren[]) => (
    <Box flexDirection="row" alignItems="center" columnGap={1}>
      <Box width={15} flexShrink={0}>
        <Text>{label}</Text>
      </Box>
      <Box flexDirection="row" flexWrap="wrap" alignItems="center" columnGap={1} rowGap={rowGap(e.surface, 0.3)} flexShrink={hint ? 0 : 1}>
        {controls}
      </Box>
      {hint !== '' && (
        <Box flexShrink={1} flexGrow={1}>
          <Text size="footnote" dimColor>
            {hint}
          </Text>
        </Box>
      )}
    </Box>
  )

  const toggle = (key: string, isOn: boolean | null, onPress: () => unknown) => (
    <Button key={key} label={isOn ? 'On' : 'Off'} variant={isOn ? 'primary' : undefined} dimColor={!isOn} onPress={async () => void (await onPress())} />
  )

  const stepper = (key: string, value: string, isOn: boolean, onStep: (d: 1 | -1) => unknown) => (
    <Box flexDirection="row" alignItems="center" gap={1}>
      <Button key={`${key}-down`} label="−" plain dimColor onPress={async () => void (await onStep(-1))} />
      <Text tabular dimColor={!isOn}>
        {value}
      </Text>
      <Button key={`${key}-up`} label="+" plain dimColor onPress={async () => void (await onStep(1))} />
    </Box>
  )

  const ruleRow = (which: 'wrap5h' | 'wrap7d', label: string) => {
    const r = s[which]
    return row(
      label,
      '',
      toggle(`${which}-toggle`, r.isOn, () => changeSettings($, x => withRule(which, { isOn: !x[which].isOn })(x))),
      <Text dimColor>at</Text>,
      stepper(which, `${r.at}%`, r.isOn, d => changeSettings($, x => withRule(which, { at: x[which].at + d * 5 })(x))),
    )
  }

  const usage = () => (
    <Box flexDirection="column">
      {section(
        'Auto wrap-up',
        'A note into the running task: finish the step, save, hand off.',
        ruleRow('wrap5h', '5-hour limit'),
        ruleRow('wrap7d', 'Weekly limit'),
      )}
      {section(
        'Usage windows',
        'Read 5-hour and weekly usage from Anthropic, not only from replies.',
        row(
          'At start',
          'or /gauge usage; once a minute at most',
          toggle('usage-at-start', s.isUsageAtStart, () => changeSettings($, x => ({ ...x, isUsageAtStart: !x.isUsageAtStart }))),
        ),
      )}
      {section(
        'Context',
        `When to /compact, by the context percent in the band. Auto runs only while idle.${
          point === null
            ? ''
            : ` Claude compacts by itself at ${point}% (${count(m!.threshold!)})${s.compact.at >= point ? ', before this rule' : ''}.`
        }`,
        row(
          '/compact',
          '',
          choice($, e, {
            key: 'compact-mode',
            options: COMPACT,
            value: s.compact.mode,
            onPick: mode => changeSettings($, x => ({ ...x, compact: { ...x.compact, mode } })),
          }),
          <Text dimColor>at</Text>,
          stepper('compact', `${s.compact.at}%`, s.compact.mode !== 'off', d =>
            changeSettings($, x => ({ ...x, compact: { ...x.compact, at: clampPercent(x.compact.at + d * 5) } })),
          ),
        ),
      )}
    </Box>
  )

  const setSlot = (i: number, change: Partial<Slot>) =>
    changeSettings($, x => ({
      ...x,
      models: { ...x.models, slots: x.models.slots.map((slot, j) => (j === i ? { ...slot, ...change } : slot)) },
    }))

  const pickModel = async (i: number, model: string) => {
    await updateCustomSlot($, () => (model === CUSTOM ? i : null))
    if (model !== CUSTOM) await setSlot(i, { model })
  }

  const slotRow = (slot: Slot, i: number) => {
    const listed = MODEL_CHOICES.includes(slot.model) ? MODEL_CHOICES : [slot.model, ...MODEL_CHOICES]
    const options = [...listed, ...(Input ? [CUSTOM] : [])].map(x => ({ value: x, label: x === CUSTOM ? 'Other id…' : modelLabel(x) }))
    return row(
      `Position ${i + 1}`,
      '',
      choice($, e, { key: `slot-${i}-model`, options, value: typing === i ? CUSTOM : slot.model, onPick: v => pickModel(i, v) }),
      choice<EffortName>($, e, {
        key: `slot-${i}-effort`,
        options: EFFORTS.map(x => ({ value: x, label: effortLabel(x) })),
        value: slot.effort,
        onPick: effort => setSlot(i, { effort }),
      }),
      isLocked(slot, s.models) && <Text color={c.warn}>Max only</Text>,
      Input && typing === i && (
        <Input
          key={`slot-${i}-custom`}
          placeholder={slot.model}
          submitLabel="Set"
          onSubmit={async value => {
            const id = value.trim()
            if (!MODEL_ID.test(id)) {
              $.ui.toast('A model id is letters, digits and . _ - [ ] : only.', { timeoutMs: 5000 })
              return
            }
            await updateCustomSlot($, () => null)
            await setSlot(i, { model: id })
          }}
        />
      ),
    )
  }

  const models = () => (
    <Box flexDirection="column">
      {section(
        'Model control',
        'Five positions a press apart, in the band and at /gauge model 1-5.',
        row('In the band', '', toggle('models-shown', s.models.isShown, () => changeSettings($, x => ({ ...x, models: { ...x.models, isShown: !x.models.isShown } })))),
        s.models.slots.map(slotRow),
        row(
          'Max plan',
          'Fable stays locked until this is on',
          toggle('has-max', s.models.hasMax, () => changeSettings($, x => ({ ...x, models: { ...x.models, hasMax: !x.models.hasMax } }))),
        ),
      )}
      {section(
        'Modes',
        'Apply to this session.',
        row('Fast mode', '', <Button key="fast-toggle" label={cur.fast === null ? 'Toggle' : cur.fast ? 'On' : 'Off'} dimColor={!cur.fast} onPress={() => toggleFast($)} />),
        row(
          'Output style',
          '',
          choice($, e, {
            key: 'style-next',
            options: stylesOf(cur).map(x => ({ value: x, label: x })),
            value: cur.outputStyle ?? 'default',
            onPick: async x => $.ui.toast(await setStyle($, x)),
          }),
        ),
      )}
      {section(
        'You should know',
        'Anthropic’s built-in side agent that flags things you or Claude might miss.',
        row('Side agent', '', toggle('ysk-toggle', cur.youShouldKnow, () => setYouShouldKnow($, !cur.youShouldKnow))),
      )}
    </Box>
  )

  const timelineTab = () =>
    section(
      'Timeline',
      'Per prompt: green done, red failed, amber stopped. History lists them; a press jumps back.',
      row(
        'On messages',
        'a colored rule on each message; hover for a card',
        toggle('marks-toggle', s.timeline.isMarked, () => changeSettings($, x => ({ ...x, timeline: { ...x.timeline, isMarked: !x.timeline.isMarked } }))),
      ),
      row('History', 'what you asked and what Claude did', <Button key="timeline-open" label="Open" dimColor onPress={() => openTimeline($)} />),
      row(
        'AI summaries',
        'one Haiku call per prompt (uses tokens); the rest is free',
        toggle('summary-toggle', s.timeline.isAiSummary, () =>
          changeSettings($, x => ({ ...x, timeline: { ...x.timeline, isAiSummary: !x.timeline.isAiSummary } })),
        ),
      ),
    )

  const resize = (d: 1 | -1) =>
    changeSettings($, x => ({
      ...x,
      look: { ...x.look, size: SIZES[Math.max(0, Math.min(SIZES.length - 1, SIZES.indexOf(x.look.size) + d))]! },
    }))

  const display = () =>
    section(
      'Display',
      'Classic: meters with bars. Minimal: figures alone, colored when they matter. Terminal: the text bars, everywhere.',
      row(
        'Style',
        '',
        choice($, e, { key: 'look-style', options: STYLE, value: s.look.style, onPick: style => changeSettings($, x => ({ ...x, look: { ...x.look, style } })) }),
      ),
      row(
        'Text size',
        isText ? 'for Classic and Minimal outside a terminal' : '',
        stepper('look-size', s.look.size.toUpperCase(), !isText, resize),
      ),
      row(
        'Answer line',
        'usage under each answer; Auto: only where no band shows',
        choice($, e, { key: 'footer-mode', options: FOOTER, value: s.footer, onPick: footer => changeSettings($, x => ({ ...x, footer })) }),
      ),
    )

  const body = { usage, models, timeline: timelineTab, display }[tab]
  return (
    <Box flexDirection="column" mono={isText ? true : undefined}>
      <Box flexDirection="row" gap={1}>
        {TABS.map(([id, label]) => (
          <Button
            key={`tab-${id}`}
            label={label}
            variant={id === tab ? 'primary' : undefined}
            dimColor={id !== tab}
            onPress={() => updateSettingsTab($, () => id)}
          />
        ))}
      </Box>
      {body()}
    </Box>
  )
}
