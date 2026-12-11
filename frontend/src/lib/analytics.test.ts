import { describe, expect, it } from "vitest"

import {
  flowGraph,
  paceSeries,
  segmentAt,
  talkTime,
  topWords,
} from "./analytics"
import type { MeetingItem, TranscriptSegment } from "./types"

function segment(
  index: number,
  startMs: number,
  endMs: number,
  speaker: string,
  text: string
): TranscriptSegment {
  return { index, startMs, endMs, speaker, text }
}

const SEGMENTS: TranscriptSegment[] = [
  segment(0, 0, 30_000, "Speaker 1", "We should ship the beta on Friday."),
  segment(
    1,
    30_000,
    60_000,
    "Speaker 2",
    "The beta needs a legal review first."
  ),
  segment(
    2,
    60_000,
    120_000,
    "Speaker 1",
    "Legal review, then the beta ships."
  ),
]

describe("talkTime", () => {
  it("totals speech per speaker", () => {
    const slices = talkTime(SEGMENTS)
    expect(slices).toHaveLength(2)
    expect(slices[0]).toMatchObject({
      speaker: "Speaker 1",
      ms: 90_000,
      turns: 2,
    })
    expect(slices[1]).toMatchObject({
      speaker: "Speaker 2",
      ms: 30_000,
      turns: 1,
    })
  })

  it("computes shares that add up to one", () => {
    const slices = talkTime(SEGMENTS)
    const total = slices.reduce((sum, slice) => sum + slice.percent, 0)
    expect(total).toBeCloseTo(1, 5)
    expect(slices[0].percent).toBeCloseTo(0.75, 5)
  })

  it("returns nothing for an empty transcript", () => {
    expect(talkTime([])).toEqual([])
  })
})

describe("paceSeries", () => {
  it("counts words in each minute bucket", () => {
    const series = paceSeries(SEGMENTS, 120_000)
    expect(series).toHaveLength(2)
    expect(series[0].wpm).toBe(14)
    expect(series[1].wpm).toBe(6)
  })

  it("spreads a long line across the minutes it covers", () => {
    // 120 words spoken evenly over two minutes is 60 wpm each minute, not a
    // 120 spike in one bucket.
    const words = Array.from({ length: 120 }, () => "word").join(" ")
    const series = paceSeries(
      [segment(0, 0, 120_000, "Speaker 1", words)],
      120_000
    )
    expect(series).toEqual([
      { minute: 0, wpm: 60 },
      { minute: 1, wpm: 60 },
    ])
  })

  it("always covers at least one minute", () => {
    expect(paceSeries([], 0)).toEqual([{ minute: 0, wpm: 0 }])
  })
})

describe("topWords", () => {
  it("counts frequent words and drops stop words", () => {
    const words = topWords(SEGMENTS)
    expect(words[0]).toEqual({ word: "beta", count: 3 })
    expect(words.map((entry) => entry.word)).toContain("legal")
    expect(words.map((entry) => entry.word)).not.toContain("the")
  })

  it("respects the limit", () => {
    expect(topWords(SEGMENTS, 1)).toHaveLength(1)
  })
})

describe("flowGraph", () => {
  const items: MeetingItem[] = [
    {
      id: 1,
      kind: "action",
      text: "Send the spec",
      owner: "Ana",
      quote: "I will send it",
      done: false,
    },
    {
      id: 2,
      kind: "decision",
      text: "Ship on Friday",
      owner: null,
      quote: "Let's ship Friday",
      done: false,
    },
    {
      id: 3,
      kind: "action",
      text: "Book the room",
      owner: null,
      quote: null,
      done: false,
    },
  ]

  it("links actions to the decision before them", () => {
    const { nodes, edges } = flowGraph(items)
    expect(nodes).toHaveLength(3)
    expect(nodes[1]).toMatchObject({
      kind: "decision",
      label: "Ship on Friday",
    })
    // The first action has no preceding decision, the second follows one.
    expect(edges).toEqual([{ from: "decision-1", to: "action-2" }])
  })

  it("keeps quotes and owners", () => {
    const { nodes } = flowGraph(items)
    expect(nodes[0]).toMatchObject({ owner: "Ana", quote: "I will send it" })
  })

  it("returns an empty graph without items", () => {
    expect(flowGraph([])).toEqual({ nodes: [], edges: [] })
  })
})

describe("segmentAt", () => {
  it("finds the segment containing the time", () => {
    expect(segmentAt(SEGMENTS, 0)).toBe(0)
    expect(segmentAt(SEGMENTS, 45_000)).toBe(1)
    expect(segmentAt(SEGMENTS, 200_000)).toBe(2)
  })

  it("returns -1 for an empty transcript", () => {
    expect(segmentAt([], 1000)).toBe(-1)
  })
})
