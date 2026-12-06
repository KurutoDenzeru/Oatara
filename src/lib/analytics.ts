import type { MeetingItem, TranscriptSegment } from "./types"

export interface TalkSlice {
  speaker: string
  ms: number
  percent: number
  turns: number
}

/** Speech time per speaker. The percentages use total speech, not meeting length. */
export function talkTime(segments: TranscriptSegment[]): TalkSlice[] {
  const totals = new Map<string, { ms: number; turns: number }>()
  for (const segment of segments) {
    const duration = Math.max(0, segment.endMs - segment.startMs)
    const entry = totals.get(segment.speaker) ?? { ms: 0, turns: 0 }
    entry.ms += duration
    entry.turns += 1
    totals.set(segment.speaker, entry)
  }

  const speech = [...totals.values()].reduce((sum, entry) => sum + entry.ms, 0)
  return [...totals.entries()]
    .map(([speaker, entry]) => ({
      speaker,
      ms: entry.ms,
      turns: entry.turns,
      percent: speech > 0 ? entry.ms / speech : 0,
    }))
    .sort((a, b) => b.ms - a.ms)
}

/**
 * Words spoken in each minute of the meeting.
 *
 * A segment can span several minutes. Spreading its words by the part of the
 * segment inside each minute keeps the curve at speaking pace; bucketing the
 * whole segment by its midpoint made one long line spike a single minute.
 */
export function paceSeries(
  segments: TranscriptSegment[],
  durationMs: number
): { minute: number; wpm: number }[] {
  const minutes = Math.max(1, Math.ceil(Math.max(0, durationMs) / 60_000))
  const buckets = Array.from({ length: minutes }, () => 0)

  for (const segment of segments) {
    const words = countWords(segment.text)
    if (words === 0) {
      continue
    }
    const start = Math.max(0, segment.startMs)
    const end = Math.max(start + 1, segment.endMs)
    const span = end - start
    const firstMinute = Math.floor(start / 60_000)
    const lastMinute = Math.min(minutes - 1, Math.floor((end - 1) / 60_000))
    for (let minute = firstMinute; minute <= lastMinute; minute += 1) {
      const overlap =
        Math.min(end, (minute + 1) * 60_000) - Math.max(start, minute * 60_000)
      if (overlap > 0) {
        buckets[minute] += (words * overlap) / span
      }
    }
  }

  return buckets.map((wpm, minute) => ({
    minute,
    wpm: Math.round(wpm),
  }))
}

const STOP_WORDS: Record<string, true> = {
  the: true,
  and: true,
  for: true,
  that: true,
  this: true,
  with: true,
  you: true,
  your: true,
  are: true,
  was: true,
  were: true,
  have: true,
  has: true,
  had: true,
  but: true,
  not: true,
  can: true,
  will: true,
  just: true,
  from: true,
  they: true,
  them: true,
  then: true,
  than: true,
  there: true,
  here: true,
  what: true,
  when: true,
  where: true,
  which: true,
  who: true,
  how: true,
  why: true,
  our: true,
  out: true,
  all: true,
  any: true,
  one: true,
  two: true,
  get: true,
  got: true,
  see: true,
  saw: true,
  now: true,
  about: true,
  into: true,
  over: true,
  also: true,
  like: true,
  well: true,
  yes: true,
  okay: true,
  ok: true,
  right: true,
  think: true,
  going: true,
  want: true,
  need: true,
  make: true,
  made: true,
  know: true,
  because: true,
  would: true,
  could: true,
  should: true,
  their: true,
  its: true,
  "it's": true,
  "i'm": true,
  "that's": true,
  "we're": true,
  "let's": true,
  really: true,
  very: true,
  much: true,
  more: true,
  most: true,
  some: true,
  such: true,
  que: true,
  los: true,
  las: true,
  por: true,
  para: true,
  con: true,
  una: true,
  uno: true,
  del: true,
  este: true,
  esta: true,
  esto: true,
  pero: true,
  como: true,
  mas: true,
  sus: true,
  les: true,
  nous: true,
  vous: true,
  avec: true,
  pour: true,
  dans: true,
  sur: true,
  pas: true,
  und: true,
  der: true,
  die: true,
  das: true,
  mit: true,
  für: true,
  auf: true,
  ist: true,
  sind: true,
  nicht: true,
  auch: true,
  wir: true,
}

export function topWords(
  segments: TranscriptSegment[],
  limit = 12
): { word: string; count: number }[] {
  const counts = new Map<string, number>()
  for (const segment of segments) {
    for (const word of words(segment.text)) {
      if (word.length < 3 || STOP_WORDS[word]) {
        continue
      }
      counts.set(word, (counts.get(word) ?? 0) + 1)
    }
  }
  return [...counts.entries()]
    .map(([word, count]) => ({ word, count }))
    .sort((a, b) => b.count - a.count || a.word.localeCompare(b.word))
    .slice(0, limit)
}

export interface FlowNode {
  id: string
  label: string
  kind: "action" | "decision"
  owner: string | null
  quote: string | null
}

export interface FlowEdge {
  from: string
  to: string
}

/**
 * Decisions feed the actions that follow them. An action that appears before any
 * decision stays unconnected instead of inventing a parent.
 */
export function flowGraph(items: MeetingItem[]): {
  nodes: FlowNode[]
  edges: FlowEdge[]
} {
  const nodes: FlowNode[] = []
  const edges: FlowEdge[] = []
  let lastDecision: string | null = null

  items.forEach((item, index) => {
    const id = `${item.kind}-${index}`
    nodes.push({
      id,
      label: item.text,
      kind: item.kind,
      owner: item.owner,
      quote: item.quote,
    })
    if (item.kind === "decision") {
      lastDecision = id
    } else if (lastDecision) {
      edges.push({ from: lastDecision, to: id })
    }
  })

  return { nodes, edges }
}

/** Index of the transcript segment that contains `ms`, or the closest earlier one. */
export function segmentAt(segments: TranscriptSegment[], ms: number): number {
  if (segments.length === 0) {
    return -1
  }
  let found = 0
  for (let i = 0; i < segments.length; i += 1) {
    if (segments[i].startMs > ms) {
      break
    }
    found = i
  }
  return found
}

function words(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? []).filter(Boolean)
}

function countWords(text: string): number {
  return words(text).length
}
