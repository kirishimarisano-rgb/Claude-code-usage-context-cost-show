// The /gauge command: what each word does, and the text it answers with.

import type { EngineInterface } from 'claude-code'

import type { WrapRule } from '../types'
import { elapsed } from './format'
import { activeSlot, applySlot, isLocked, later, setStyle, setYouShouldKnow, slotLabel, toggleFast } from './models'
import { changeSettings, clampPercent, COMPACT_MODES, compactText, FOOTER_MODES, oneOf, ruleText, SIZES, STYLES, withRule } from './settings'
import { readCurrent, readMeter, readSettings, readUsageCheck, updateIsPickerOpen, updateIsStatusOpen } from './state'
import { settingsText, snapshot, statusText, timelineText } from './text'
import { openTimeline } from './timeline'
import { checkUsage, refreshStatus } from './usage'
import { openGauge } from './views/open'
import { limitsText } from './views/status'

export const COMMANDS = [
  '/gauge                     live gauge',
  '/gauge pane                side pane',
  '/gauge settings            settings',
  '/gauge wrap 5h 90|on|off   wrap-up at the 5-hour limit',
  '/gauge wrap 7d 95|on|off   wrap-up at the weekly limit',
  '/gauge compact 70|remind|auto|off   when to /compact',
  '/gauge footer auto|on|off  line under each answer',
  '/gauge look classic|minimal|terminal  display style',
  '/gauge size s|m|l          text size',
  '/gauge model 1-5           switch to a position',
  '/gauge model               the model picker',
  '/gauge models on|off       show or hide the model control',
  '/gauge max on|off          you have a Max plan (unlocks Fable)',
  '/gauge fast                toggle fast mode',
  '/gauge style [name]        next output style, or one by name',
  '/gauge ysk on|off          the You should know side agent',
  '/gauge history             what you asked and what Claude did, per prompt',
  '/gauge summary on|off      AI summaries on the timeline (uses tokens)',
  '/gauge marks on|off        timeline marks on your messages',
  '/gauge status              Claude service status (checks status.claude.com)',
  '/gauge usage               ask Anthropic for the 5-hour and weekly usage now',
  '/gauge help                this list',
].join('\n')

const LIST = `\`\`\`\n${COMMANDS}\n\`\`\``
const USAGE = `Usage:\n${LIST}`

const percentOf = (word: string | undefined) => {
  const n = Number(word)
  return n >= 30 && n <= 100 ? clampPercent(n) : null
}

const isSwitch = (word: string | undefined) => word === 'on' || word === 'off'

export async function answer($: EngineInterface, args: string): Promise<string> {
  const words = args.trim().split(/\s+/)
  const [word, a, b] = words.map(x => x.toLowerCase())
  const isOn = a === 'on'
  switch (word) {
    case '':
    case undefined:
    case 'show':
      // A text snapshot for any client that draws the row as text; clients
      // that draw plugin trees replace it with the live gauge.
      return snapshot($)
    case 'help':
      return LIST
    case 'settings':
      return settingsText($, COMMANDS)
    case 'pane': {
      const opened = await openGauge($)
      return opened.isPlaced ? 'Gauge pane opened.' : `Gauge pane waits: ${opened.reason}`
    }
    case 'history':
    case 'timeline':
      return (await openTimeline($)).isPlaced ? 'History opened.' : timelineText($)
    case 'wrap': {
      const which = a === '5h' ? 'wrap5h' : a === '7d' ? 'wrap7d' : null
      const wanted = which ? b : a
      const at = percentOf(wanted)
      const change: Partial<WrapRule> | null = isSwitch(wanted) ? { isOn: wanted === 'on' } : at ? { at, isOn: true } : null
      if (!change) return USAGE
      const s = await changeSettings($, x =>
        which ? withRule(which, change)(x) : withRule('wrap7d', change)(withRule('wrap5h', change)(x)),
      )
      return `Wrap-up: 5h ${ruleText(s.wrap5h)}, 7d ${ruleText(s.wrap7d)}.`
    }
    case 'compact': {
      const at = percentOf(a)
      if (a !== undefined && !at && !oneOf(COMPACT_MODES, a)) return USAGE
      if (at) {
        await changeSettings($, x => ({ ...x, compact: { mode: x.compact.mode === 'off' ? 'remind' : x.compact.mode, at } }))
      } else if (oneOf(COMPACT_MODES, a)) {
        await changeSettings($, x => ({ ...x, compact: { ...x.compact, mode: a } }))
      }
      return `/compact rule: ${compactText(await readSettings($))}.`
    }
    case 'footer':
      if (a !== undefined && !oneOf(FOOTER_MODES, a)) return USAGE
      if (a) await changeSettings($, x => ({ ...x, footer: a }))
      return `Line under each answer: ${(await readSettings($)).footer}.`
    case 'look':
      if (!oneOf(STYLES, a)) return USAGE
      await changeSettings($, x => ({ ...x, look: { ...x.look, style: a } }))
      return `Display style: ${a}.`
    case 'size':
      if (!oneOf(SIZES, a)) return USAGE
      await changeSettings($, x => ({ ...x, look: { ...x.look, size: a } }))
      return `Text size: ${a.toUpperCase()}.`
    case 'model':
      return answerModel($, a)
    case 'models':
    case 'slider':
      if (!isSwitch(a)) return USAGE
      await changeSettings($, x => ({ ...x, models: { ...x.models, isShown: isOn } }))
      return `Model control ${a}.`
    case 'max':
      if (!isSwitch(a)) return USAGE
      await changeSettings($, x => ({ ...x, models: { ...x.models, hasMax: isOn } }))
      return isOn ? 'Max plan: Fable positions unlocked.' : 'Fable positions locked.'
    case 'fast':
      later($, () => toggleFast($))
      return 'Toggling fast mode.'
    case 'style':
      return setStyle($, words[1])
    case 'ysk':
      if (!isSwitch(a)) return USAGE
      later($, () => setYouShouldKnow($, isOn))
      return `Turning You should know ${a}.`
    case 'summary':
      if (!isSwitch(a)) return USAGE
      await changeSettings($, x => ({ ...x, timeline: { ...x.timeline, isAiSummary: isOn } }))
      return `AI summaries on the timeline: ${a}.`
    case 'marks':
      if (!isSwitch(a)) return USAGE
      await changeSettings($, x => ({ ...x, timeline: { ...x.timeline, isMarked: isOn } }))
      return `Timeline marks on messages: ${a}.`
    case 'usage':
      return answerUsage($)
    case 'status':
      await refreshStatus($)
      await updateIsPickerOpen($, () => false)
      await updateIsStatusOpen($, () => true)
      return statusText($)
    default:
      return `Unknown: /gauge ${word}\n${LIST}`
  }
}

async function answerModel($: EngineInterface, position: string | undefined) {
  const prefs = (await readSettings($)).models
  if (position === undefined) {
    await updateIsStatusOpen($, () => false)
    await updateIsPickerOpen($, () => true)
    const at = activeSlot(await readCurrent($), prefs)
    const rows = prefs.slots.map((x, i) => `${i === at ? '●' : '○'} ${i + 1} ${slotLabel(x)}${isLocked(x, prefs) ? ' (Max)' : ''}`)
    return `${rows.join('\n')}\nUse /gauge model 1-5.`
  }
  const slot = prefs.slots[Number(position) - 1]
  if (!slot) return 'Use /gauge model 1-5.'
  later($, () => applySlot($, Number(position) - 1))
  return `Switching to ${slotLabel(slot)}.`
}

async function answerUsage($: EngineInterface) {
  const isAsked = await checkUsage($)
  const check = await readUsageCheck($)
  if (check?.error) return `Usage check failed: ${check.error}`
  const now = await $.clock.now()
  const text = limitsText(await readMeter($), now) || 'No usage windows.'
  return isAsked || !check ? text : `${text}\nRead ${elapsed(now - check.at)} ago; Anthropic is asked at most once a minute.`
}
