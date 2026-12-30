// History: per prompt, the time, what you asked and what Claude answered (the
// opening of each, free), the AI summary when on, and how the turn went. A
// filter narrows it; a press on a prompt jumps back to it. And the mark each
// message wears in the transcript.

import type { EngineInterface, RenderChildren, RenderInput } from 'claude-code'

import { clockTime, entryMeta, short } from '../format'
import { entryColor, isCharacters, paletteOf } from '../look'
import { readHistoryQuery, readLive, readSettings, readTick, readTimeline, updateHistoryQuery } from '../state'
import { jumpTo } from '../timeline'

const SHOWN = 50
const SUMMARY_WAIT_MS = 60_000

export async function drawHistory($: EngineInterface, e: RenderInput<'Pane' | 'CommandOutput'>) {
  const { look, timeline: prefs } = await readSettings($)
  const c = paletteOf(e.surface, look.style)
  const isText = isCharacters(e.surface, look.style)
  const all = await readTimeline($)
  const query = (await readHistoryQuery($)).trim().toLowerCase()
  if (await readLive($)) await readTick($)
  const now = await $.clock.now()
  const { Box, Text, Button } = $.ui.resolve(e)
  if (!all.length) return <Text dimColor>No prompts yet. Each prompt you send is listed here.</Text>
  const list = query ? all.filter(x => `${x.text} ${x.answer ?? ''} ${x.summary ?? ''}`.toLowerCase().includes(query)) : all
  const Input = e.surface === 'mobile' ? undefined : $.ui.resolve(e).Input
  return (
    <Box flexDirection="column" mono={isText ? true : undefined} rowGap={1}>
      {Input && (
        <Box flexDirection="row" gap={1} alignItems="center">
          <Input key="history-filter" placeholder="filter…" value={query} submitLabel="Filter" onSubmit={value => updateHistoryQuery($, () => value)} />
          {query !== '' && <Button key="history-clear" label="✕" plain dimColor onPress={() => updateHistoryQuery($, () => '')} />}
        </Box>
      )}
      {!list.length && <Text dimColor>Nothing matches “{query}”.</Text>}
      {[...list]
        .reverse()
        .slice(0, SHOWN)
        .map(x => {
          const isSummarizing = prefs.isAiSummary && !x.summary && !x.summaryError && x.ms !== null && now - (x.at + x.ms) < SUMMARY_WAIT_MS
          return (
            <Box key={`row-${x.id}`} flexDirection="column">
              <Box flexDirection="row" gap={1} alignItems="center">
                <Text color={entryColor(x, c)}>●</Text>
                <Text size="footnote" tabular dimColor>
                  {clockTime(x.at)}
                </Text>
                {e.surface === 'terminal' ? (
                  <Button key={`tl-${x.id}`} label={short(x.text, 60)} plain onPress={() => jumpTo($, x.id)} />
                ) : (
                  <Button key={`tl-${x.id}`} label={short(x.text, 60)} plain onPress={() => jumpTo($, x.id)}>
                    <Box key={`tl-${x.id}-card`} paddingX={0.5} hover={{ backgroundColor: 'promptBorder' }}>
                      <Text weight="medium" wrap="truncate-end">
                        {short(x.text, 60)}
                      </Text>
                    </Box>
                  </Button>
                )}
              </Box>
              <Box flexDirection="column" paddingLeft={2}>
                {x.answer && (
                  <Text dimColor wrap="truncate-end">
                    Claude: {short(x.answer, 80)}
                  </Text>
                )}
                {x.summary && (
                  <Text>
                    <Text color={c.accent}>✦</Text> {x.summary}
                  </Text>
                )}
                {!x.summary && x.summaryError && <Text dimColor>✦ no summary ({x.summaryError})</Text>}
                {isSummarizing && <Text dimColor>✦ summarizing…</Text>}
                <Text size="footnote" tabular dimColor>
                  {entryMeta(x, now)}
                </Text>
              </Box>
            </Box>
          )
        })}
    </Box>
  )
}

// A colored rule beside the message as the app draws it, and on hover a card
// with how it went.
export async function drawMark($: EngineInterface, e: RenderInput<'UserMessage'>, message: RenderChildren) {
  const { look, timeline: prefs } = await readSettings($)
  if (!prefs.isMarked) return null
  const list = await readTimeline($)
  const head = e.props.text.replace(/\s+/g, ' ').trim().slice(0, 40)
  const x = list.find(y => y.id === e.requestId) ?? [...list].reverse().find(y => head !== '' && y.text.startsWith(head))
  if (!x) return null
  const color = entryColor(x, paletteOf(e.surface, look.style))
  const { Box, Text } = $.ui.resolve(e)
  const now = await $.clock.now()
  return (
    <Box key={`mark-${e.requestId}`} flexDirection="row">
      {e.surface === 'terminal' ? (
        // Low, beside the text: the row begins with a blank line there.
        <Box flexDirection="column" justifyContent="flex-end" flexShrink={0}>
          <Text color={color}>▍</Text>
        </Box>
      ) : (
        <Box width={0.4} marginRight="sm" flexShrink={0} backgroundColor={color} />
      )}
      <Box flexGrow={1} flexShrink={1} flexDirection="column">
        {message}
      </Box>
      <Box position="absolute" top={-3} left={2} display="none" hover={{ display: 'flex' }} borderStyle="round" borderColor={color} paddingX={1}>
        <Text wrap="truncate-end">
          {short(x.summary ?? x.text, 48)} · {entryMeta(x, now)}
        </Text>
      </Box>
    </Box>
  )
}
