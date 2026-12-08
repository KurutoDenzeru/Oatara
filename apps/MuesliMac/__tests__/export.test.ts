import {
  humanDuration,
  meetingMarkdown,
  noteMarkdown,
  timestamp,
} from "../src/native/export"
import type { MeetingDetail, Note } from "../src/native/store"

const detail: MeetingDetail = {
  id: "m1",
  title: "Design review",
  started_at: "2026-01-10T10:00:00Z",
  ended_at: "2026-01-10T10:30:00Z",
  duration_ms: 1_865_000,
  language: "es",
  model: "whisper-small",
  status: "ready",
  summary: "The team reviewed the design.",
  error: null,
  dir: "/tmp/m1",
  app: "Zoom",
  user_notes: "Ask legal about the license.",
  speakers: JSON.stringify({ "Speaker 1": "Ana" }),
  enhanced_summary: null,
  folder_id: null,
  segments: [
    { idx: 0, start_ms: 0, end_ms: 4000, speaker: "Speaker 1", text: "Hello." },
    {
      idx: 1,
      start_ms: 65_000,
      end_ms: 70_000,
      speaker: "Speaker 2",
      text: "Hi.",
    },
  ],
  items: [
    {
      id: 1,
      kind: "action",
      text: "Send the notes",
      owner: "Ana",
      quote: "",
      done: 0,
    },
    {
      id: 2,
      kind: "decision",
      text: "Use the dark theme",
      owner: "",
      quote: "",
      done: 0,
    },
  ],
}

describe("timestamp", () => {
  it("writes minutes and seconds", () => {
    expect(timestamp(0)).toBe("0:00")
    expect(timestamp(65_000)).toBe("1:05")
  })

  it("writes hours when the meeting is long", () => {
    expect(timestamp(3_725_000)).toBe("1:02:05")
  })
})

describe("humanDuration", () => {
  it("writes minutes under an hour", () => {
    expect(humanDuration(1_865_000)).toBe("31 min")
  })

  it("writes hours and minutes over an hour", () => {
    expect(humanDuration(7_200_000)).toBe("2 h 0 min")
  })
})

describe("meetingMarkdown", () => {
  it("holds the title, the summary, and the transcript", () => {
    const markdown = meetingMarkdown(detail)
    expect(markdown).toContain("# Design review")
    expect(markdown).toContain("The team reviewed the design.")
    expect(markdown).toContain("## Transcript")
  })

  it("uses the name the user gave a speaker", () => {
    expect(meetingMarkdown(detail)).toContain("Ana")
  })

  it("lists the action items and the decisions", () => {
    const markdown = meetingMarkdown(detail)
    expect(markdown).toContain("- [ ] Send the notes - Ana")
    expect(markdown).toContain("- Use the dark theme")
  })

  it("says when there is no summary yet", () => {
    const markdown = meetingMarkdown({ ...detail, summary: null })
    expect(markdown).toContain("_Not generated yet._")
  })
})

describe("noteMarkdown", () => {
  const note: Note = {
    id: "n1",
    title: "",
    body: "A thought.",
    created_at: "2026-01-10T10:00:00Z",
    updated_at: "2026-01-10T10:00:00Z",
    pinned: 0,
    folder_id: null,
  }

  it("names an untitled note", () => {
    expect(noteMarkdown(note)).toContain("# Quick note")
  })

  it("keeps the body", () => {
    expect(noteMarkdown(note)).toContain("A thought.")
  })
})
