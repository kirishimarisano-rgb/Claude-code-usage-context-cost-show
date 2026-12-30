export type Limit = { kind: string; percent: number; resetsAt?: string }

export type Category = { name: string; tokens: number }

export type Meter = {
  // What the last reply was answered over; before one, the engine's estimate.
  tokens?: number
  isEstimate: boolean
  // What the percent is of, as in /context and the status line: the
  // auto-compact window, or the model's own while auto-compaction is off.
  window: number
  modelWindow: number
  // Where auto-compaction runs, in tokens; absent while it is off.
  threshold?: number
  // What fills the context, by kind.
  categories: Category[]
  limits: Limit[]
  // The limits as the engine last gave them: it repeats a reading until the
  // next reply, and a repeat is no news over what Anthropic said since.
  reported: Limit[]
  usd?: number
  // How much the running or last turn moved the context, or a compaction since.
  delta?: number
}

export type Phase = 'waiting' | 'thinking' | 'responding' | 'tool'

export type ToolRow = {
  id: string
  name: string
  startedAt: number
  ms: number | null
  isError: boolean
}

export type Live = {
  turnId: string
  startedAt: number
  // The context as the turn found it, where a reply had measured it.
  tokensBefore?: number
  phase: Phase
  phaseSince: number
  thinkMs: number
  respondMs: number
  toolMs: number
  waitMs: number
  outTokens: number
  genMs: number
  // The latest calls, and how many there were in all.
  tools: ToolRow[]
  toolCount: number
}

export type TurnRow = {
  ms: number
  thinkMs: number
  toolMs: number
  outTokens: number
  tps: number | null
  tools: number
  isAborted: boolean
}

export type FooterMode = 'auto' | 'on' | 'off'

export type CompactMode = 'off' | 'remind' | 'auto'

// One wrap-up rule: on or off, and the percent of its limit window it fires at.
export type WrapRule = { isOn: boolean; at: number }

export type LookStyle = 'classic' | 'minimal' | 'terminal'

export type TextSize = 's' | 'm' | 'l'

export type Look = { style: LookStyle; size: TextSize }

export type EffortName = 'low' | 'medium' | 'high' | 'xhigh' | 'max'

// One position of the model control: what /model and /effort are given.
export type Slot = { model: string; effort: EffortName }

export type ModelPrefs = {
  isShown: boolean
  slots: Slot[]
  // Fable is for Max plans: its positions stay locked until this is set.
  hasMax: boolean
}

// The timeline: a mark on each of your messages, and the AI one-line
// summaries in History (they cost tokens).
export type TimelinePrefs = { isAiSummary: boolean; isMarked: boolean }

export type GaugeSettings = {
  wrap5h: WrapRule
  wrap7d: WrapRule
  // `at` is a percent of the context, as the band shows it.
  compact: { mode: CompactMode; at: number }
  footer: FooterMode
  look: Look
  models: ModelPrefs
  timeline: TimelinePrefs
  // Ask Anthropic for the 5-hour and weekly usage when the session starts.
  isUsageAtStart: boolean
}

// Claude's service status as status.claude.com last answered it.
export type ServiceStatus = {
  at: number
  indicator: string
  description: string
  components: { name: string; status: string }[]
  incidents: { name: string; impact: string; status: string }[]
  error?: string
}

// The last try at reading the limits from Anthropic.
export type UsageCheck = {
  at: number
  error?: string
  // A request went out: the next one waits a minute.
  isAsked?: boolean
}

// What the session runs now, as the last request and this mod's switches saw it.
export type Current = {
  model?: string
  // Absent until a request tells it; null where the model takes none.
  effort?: string | null
  // The position picked here, kept only while it is what the session runs.
  slot: number | null
  fast: boolean | null
  outputStyle?: string
  styles: string[]
  youShouldKnow: boolean | null
}

export type EntryStatus = 'running' | 'ok' | 'error' | 'stopped'

// One prompt of the session on the timeline.
export type Entry = {
  id: string
  text: string
  at: number
  ms: number | null
  tools: number
  errors: number
  files: string[]
  status: EntryStatus
  // The first line of Claude's answer, kept free of any model call.
  answer?: string
  summary?: string
  // Why the AI summary could not be made, when it could not.
  summaryError?: string
  // The turn that answered this prompt, once one claimed it.
  turnId?: string
}

export type SettingsTab = 'usage' | 'models' | 'timeline' | 'display'

export type Wrap = {
  pending: { deadline: number; key: string; label: string } | null
  fired: string[]
}

declare module 'claude-code' {
  interface PluginState {
    'context-gauge': {
      meter: Meter | null
      live: Live | null
      history: TurnRow[]
      isCollapsed: boolean
      settings: GaugeSettings
      wrap: Wrap
      tick: number
      compactAt: number | null
      current: Current
      timeline: Entry[]
      settingsTab: SettingsTab
      customSlot: number | null
      isPickerOpen: boolean
      historyQuery: string
      isStatusOpen: boolean
      serviceStatus: ServiceStatus | null
      usageCheck: UsageCheck | null
    }
  }
}
