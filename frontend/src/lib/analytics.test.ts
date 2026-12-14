import { describe, expect, it } from "vitest"

import { flowGraph, segmentAt } from "./analytics"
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
