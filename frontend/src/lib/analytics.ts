import type { MeetingItem, TranscriptSegment } from "./types"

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
