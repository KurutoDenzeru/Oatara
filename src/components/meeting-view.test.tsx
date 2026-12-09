import { act, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { MeetingView } from "@/components/meeting-view"
import type { FamilyStatus, Language, MeetingDetail } from "@/lib/types"

const mocks = vi.hoisted(() => ({
  getMeeting: vi.fn(),
  transcribe: vi.fn(),
  summarize: vi.fn(),
  exportMeeting: vi.fn(),
  renameMeeting: vi.fn(),
  setItemDone: vi.fn(),
  recoverMeeting: vi.fn(),
  transcriptionProgress: vi.fn(),
  transcriptionDone: vi.fn(),
  recipes: vi.fn(),
  setSpeakers: vi.fn(),
  chat: vi.fn(),
  meetingAudio: vi.fn(),
  meetingMarkdown: vi.fn(),
  models: vi.fn(),
}))

vi.mock("@tauri-apps/api/core", () => ({
  convertFileSrc: (path: string) => `asset://${path}`,
}))

vi.mock("@/lib/api", () => ({
  api: {
    folders: vi.fn(async () => []),
    models: mocks.models,
    getMeeting: mocks.getMeeting,
    transcribe: mocks.transcribe,
    summarize: mocks.summarize,
    exportMeeting: mocks.exportMeeting,
    renameMeeting: mocks.renameMeeting,
    setItemDone: mocks.setItemDone,
    recoverMeeting: mocks.recoverMeeting,
    recipes: mocks.recipes,
    setSpeakers: mocks.setSpeakers,
    chat: mocks.chat,
    meetingAudio: mocks.meetingAudio,
    meetingMarkdown: mocks.meetingMarkdown,
  },
  events: {
    transcriptionProgress: mocks.transcriptionProgress,
    transcriptionDone: mocks.transcriptionDone,
    summaryDone: vi.fn(async () => () => {}),
    summaryDelta: vi.fn(async () => () => {}),
    modelProgress: vi.fn(async () => () => {}),
  },
}))

const LANGUAGES: Language[] = [
  {
    code: "en",
    label: "English",
    nativeLabel: "English",
    family: "parakeet",
    quality: "high",
  },
]

function detail(overrides: Partial<MeetingDetail> = {}): MeetingDetail {
  return {
    id: "m1",
    folderId: null,
    title: "Q3 planning sync",
    startedAt: "2026-03-04T09:30:00Z",
    endedAt: "2026-03-04T10:16:00Z",
    durationMs: 2_760_000,
    language: "en",
    model: "nemo-parakeet-tdt-0.6b-v3-int8",
    status: "ready",
    enhancedSummary: null,
    summary: "The team reviewed the beta scope.",
    error: null,
    app: "Zoom",
    userNotes: "",
    speakers: {},
    audioPresent: true,
    canRecover: false,
    segments: [
      {
        index: 0,
        startMs: 0,
        endMs: 20_000,
        speaker: "Speaker 1",
        text: "Let's start with scope.",
      },
      {
        index: 1,
        startMs: 20_000,
        endMs: 60_000,
        speaker: "Speaker 2",
        text: "Legal needs a review.",
      },
    ],
    items: [
      {
        id: 1,
        kind: "action",
        text: "Write the migration note",
        owner: "Speaker 2",
        quote: "I will write it",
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
    ],
    ...overrides,
  }
}

function setup(meeting = detail(), models: FamilyStatus[] = []) {
  mocks.models.mockResolvedValue(models)
  mocks.getMeeting.mockResolvedValue(meeting)
  mocks.transcribe.mockResolvedValue(meeting)
  mocks.summarize.mockResolvedValue(meeting)
  mocks.exportMeeting.mockResolvedValue("/tmp/q3-planning.md")
  mocks.renameMeeting.mockResolvedValue(meeting)
  mocks.setItemDone.mockResolvedValue(meeting)
  mocks.recoverMeeting.mockResolvedValue(meeting)
  mocks.recipes.mockResolvedValue([
    { id: "standard", name: "Standard notes", instructions: "", builtin: true },
    {
      id: "actions",
      name: "Commitments and next steps",
      instructions: "Focus on commitments.",
      builtin: true,
    },
  ])
  mocks.setSpeakers.mockResolvedValue(meeting)
  mocks.chat.mockResolvedValue({
    answer: "You agreed to ship on Friday.",
    sources: [{ meetingId: "m1", title: "Q3 planning sync", startMs: null }],
  })
  render(<MeetingView meetingId="m1" languages={LANGUAGES} onBack={vi.fn()} />)
}

describe("MeetingView", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.meetingAudio.mockResolvedValue(null)
    mocks.meetingMarkdown.mockResolvedValue("# Q3 planning sync")
    mocks.transcriptionProgress.mockResolvedValue(() => {})
    mocks.transcriptionDone.mockResolvedValue(() => {})
  })

  it("shows the transcript line behind an action item", async () => {
    setup()
    await screen.findByText("Q3 planning sync")
    await userEvent.click(screen.getAllByRole("button", { name: "Source" })[0])
    expect(await screen.findByText("I will write it")).toBeInTheDocument()
  })

  it("shows the meeting header, summary, and items", async () => {
    setup()
    expect(await screen.findByText("Q3 planning sync")).toBeInTheDocument()
    // The language picker and the metadata both name the language.
    expect(screen.getAllByText("English").length).toBeGreaterThan(0)
    expect(document.body.textContent).toContain(
      "The team reviewed the beta scope."
    )
    expect(
      screen.getAllByText("Write the migration note").length
    ).toBeGreaterThan(0)
    expect(screen.getAllByText("Ship on Friday").length).toBeGreaterThan(0)
  })

  it("transcribes on demand", async () => {
    setup()
    await screen.findByText("Q3 planning sync")
    await userEvent.click(screen.getByRole("button", { name: "More actions" }))
    await userEvent.click(
      await screen.findByRole("menuitem", { name: "Transcribe again" })
    )
    await waitFor(() =>
      expect(mocks.transcribe).toHaveBeenCalledWith("m1", undefined, null)
    )
  })

  it("offers transcribe, not notes, until a transcript exists", async () => {
    setup(detail({ segments: [], status: "recorded", summary: null }))
    await screen.findByText("Q3 planning sync")
    expect(screen.queryByRole("button", { name: "Write notes" })).toBeNull()
    expect(screen.getAllByRole("button", { name: "Transcribe" })).toHaveLength(
      1
    )
  })

  it("transcribes with a picked speech model", async () => {
    setup(detail({ segments: [], status: "recorded", summary: null }), [
      {
        id: "whisper-small",
        family: "whisper",
        label: "Whisper small",
        license: "MIT",
        installed: true,
        sizeBytes: 500_000_000,
        diskBytes: 500_000_000,
        languages: [],
      },
    ])
    await screen.findByText("Q3 planning sync")

    await userEvent.click(
      screen.getByRole("button", { name: "Transcribe with model" })
    )
    await userEvent.click(
      await screen.findByRole("menuitem", { name: "Whisper small" })
    )
    await waitFor(() =>
      expect(mocks.transcribe).toHaveBeenCalledWith("m1", undefined, "whisper")
    )
  })

  it("writes notes when a transcript exists", async () => {
    setup()
    await screen.findByText("Q3 planning sync")
    // One label per action, even when a note already exists.
    await userEvent.click(screen.getByRole("button", { name: "Write notes" }))
    await waitFor(() =>
      expect(mocks.summarize).toHaveBeenCalledWith("m1", undefined)
    )
  })

  it("reports the exported file path", async () => {
    setup()
    await screen.findByText("Q3 planning sync")
    await userEvent.click(screen.getByRole("button", { name: "More actions" }))
    await userEvent.click(
      await screen.findByRole("menuitem", { name: "Export Markdown" })
    )
    expect(
      await screen.findByText(/Saved to \/tmp\/q3-planning\.md/)
    ).toBeInTheDocument()
  })

  it("shows an error when a command fails", async () => {
    setup()
    mocks.summarize.mockRejectedValueOnce("Cannot reach Ollama")
    await screen.findByText("Q3 planning sync")
    await userEvent.click(screen.getByRole("button", { name: "Write notes" }))
    expect(await screen.findByText("Cannot reach Ollama")).toBeInTheDocument()
  })

  it("jumps to the transcript when a timeline block is clicked", async () => {
    setup()
    await screen.findByText("Q3 planning sync")
    const block = await screen.findByRole("button", {
      name: "Legal needs a review.",
    })
    await userEvent.click(block)

    // The transcript pane is always visible now; the click selects its row.
    const pane = document.getElementById("meeting-pane")!
    const row = within(pane)
      .getByText("Legal needs a review.")
      .closest("button")
    expect(row?.className).toContain("bg-accent/40")
  })

  it("renames a meeting from the title", async () => {
    setup()
    const title = await screen.findByText("Q3 planning sync")
    mocks.renameMeeting.mockResolvedValue(detail({ title: "Beta scope" }))

    await userEvent.click(title)
    const input = await screen.findByRole("textbox", { name: "Meeting title" })
    await userEvent.clear(input)
    await userEvent.type(input, "Beta scope{Enter}")

    await waitFor(() =>
      expect(mocks.renameMeeting).toHaveBeenCalledWith("m1", "Beta scope")
    )
    expect(await screen.findByText("Beta scope")).toBeInTheDocument()
  })

  it("keeps the old title when a rename fails", async () => {
    setup()
    const title = await screen.findByText("Q3 planning sync")
    mocks.renameMeeting.mockRejectedValueOnce("A meeting needs a title")

    await userEvent.click(title)
    const input = await screen.findByRole("textbox", { name: "Meeting title" })
    await userEvent.clear(input)
    await userEvent.type(input, "Draft{Enter}")

    expect(
      await screen.findByText("A meeting needs a title")
    ).toBeInTheDocument()
    expect(screen.getByRole("textbox", { name: "Meeting title" })).toHaveValue(
      "Draft"
    )
  })

  it("cancels a rename with Escape", async () => {
    setup()
    const title = await screen.findByText("Q3 planning sync")

    await userEvent.click(title)
    await screen.findByRole("textbox", { name: "Meeting title" })
    await userEvent.keyboard("{Escape}")

    expect(screen.queryByRole("textbox", { name: "Meeting title" })).toBeNull()
    expect(screen.getByText("Q3 planning sync")).toBeInTheDocument()
    expect(mocks.renameMeeting).not.toHaveBeenCalled()
  })

  it("offers recovery when a recording never mixed", async () => {
    setup(
      detail({
        status: "failed",
        summary: null,
        segments: [],
        userNotes: "",
        speakers: {},
        audioPresent: false,
        canRecover: true,
        error: "The app closed before this step finished",
      })
    )

    expect(await screen.findByText("Audio needs recovery")).toBeInTheDocument()
    await userEvent.click(screen.getByRole("button", { name: "Recover audio" }))
    await waitFor(() => expect(mocks.recoverMeeting).toHaveBeenCalledWith("m1"))
  })

  it("renames speakers from the transcript", async () => {
    setup()
    await screen.findByText("Q3 planning sync")
    await userEvent.click(screen.getByRole("button", { name: "Speakers" }))

    const input = await screen.findByRole("textbox", { name: "Speaker 1" })
    await userEvent.clear(input)
    await userEvent.type(input, "Ana")
    await userEvent.click(screen.getByRole("button", { name: "Save names" }))

    await waitFor(() =>
      expect(mocks.setSpeakers).toHaveBeenCalledWith("m1", {
        "Speaker 1": "Ana",
      })
    )
  })

  it("checks an action item off", async () => {
    setup()
    await screen.findByText("Q3 planning sync")

    await userEvent.click(
      screen.getByRole("checkbox", { name: "Write the migration note" })
    )
    await waitFor(() =>
      expect(mocks.setItemDone).toHaveBeenCalledWith("m1", 1, true)
    )
  })

  it("shows the failure status for a failed meeting", async () => {
    setup(detail({ status: "failed", error: "Model not installed" }))
    expect(await screen.findByText("Model not installed")).toBeInTheDocument()
  })

  it("searches the transcript", async () => {
    setup()
    await screen.findByText("Q3 planning sync")
    await userEvent.type(screen.getByLabelText("Search transcript"), "legal")
    expect(await screen.findByText("Matches: 1")).toBeInTheDocument()
  })

  it("reloads when a background transcription settles", async () => {
    let handler: ((payload: { meetingId: string }) => void) | null = null
    mocks.transcriptionDone.mockImplementation(async (fn) => {
      handler = fn
      return () => {}
    })
    setup()
    await screen.findByText("Q3 planning sync")
    const calls = mocks.getMeeting.mock.calls.length

    act(() => handler?.({ meetingId: "m1" }))

    await waitFor(() =>
      expect(mocks.getMeeting.mock.calls.length).toBeGreaterThan(calls)
    )
  })
})
