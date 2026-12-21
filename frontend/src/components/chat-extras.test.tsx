import { describe, expect, it } from "vitest"

import {
  filterMeetingMentions,
  insertMeetingMention,
  meetingMentionIds,
  mentionQuery,
  stripMeetingMentions,
} from "@/components/chat-extras"
import type { MeetingListItem } from "@/lib/types"

const meetings: MeetingListItem[] = [
  {
    id: "m1",
    title: "Weekly sync",
    startedAt: "2026-12-18T10:00:00Z",
    durationMs: 60000,
    language: "en",
    status: "ready",
    hasSummary: true,
    segmentCount: 2,
    preview: "",
    snippet: "",
    app: null,
  },
  {
    id: "m2",
    title: "Design review",
    startedAt: "2026-12-18T11:00:00Z",
    durationMs: 60000,
    language: "en",
    status: "ready",
    hasSummary: true,
    segmentCount: 2,
    preview: "",
    snippet: "",
    app: null,
  },
]

describe("meeting mentions", () => {
  it("finds and filters trailing @ mentions", () => {
    expect(mentionQuery("summarize @week")).toBe("week")
    expect(mentionQuery("email@example.com")).toBeNull()
    expect(mentionQuery("@[Weekly sync](m1)")).toBeNull()
    expect(
      filterMeetingMentions("summarize @week", meetings).map((m) => m.id)
    ).toEqual(["m1"])
  })

  it("inserts, extracts, and strips meeting mentions", () => {
    const next = insertMeetingMention("summarize @week", meetings[0])
    expect(next).toBe("summarize @[Weekly sync](m1) ")
    expect(meetingMentionIds(`${next} and @[Design review](m2)`)).toEqual([
      "m1",
      "m2",
    ])
    expect(stripMeetingMentions(`${next}please`)).toBe(
      "summarize Weekly sync please"
    )
  })
})
