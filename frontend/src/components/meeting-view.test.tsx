import { act, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { MeetingView } from "@/components/meeting-view"
import { expectNoA11yViolations } from "@/test/a11y"
import { TooltipProvider } from "@/components/ui/tooltip"
import { Toaster } from "sonner"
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
  liveSegment: vi.fn(),
  setSpeakers: vi.fn(),
  templates: vi.fn(),
  chat: vi.fn(),
  meetingAudio: vi.fn(),
  meetingMarkdown: vi.fn(),
  models: vi.fn(),
  microphones: vi.fn(),
  getSettings: vi.fn(),
  saveSettings: vi.fn(),
  switchMic: vi.fn(),
  listMeetingImages: vi.fn(),
  captureMeetingImage: vi.fn(),
  deleteMeetingImage: vi.fn(),
  diarizeMeeting: vi.fn(),
  enrollSpeaker: vi.fn(),
}))

vi.mock("@/lib/api", () => ({
  api: {
    folders: vi.fn(async () => []),
    models: mocks.models,
    microphones: mocks.microphones,
    getSettings: mocks.getSettings,
    saveSettings: mocks.saveSettings,
    switchMic: mocks.switchMic,
    getMeeting: mocks.getMeeting,
    transcribe: mocks.transcribe,
    summarize: mocks.summarize,
    exportMeeting: mocks.exportMeeting,
    renameMeeting: mocks.renameMeeting,
    setItemDone: mocks.setItemDone,
    recoverMeeting: mocks.recoverMeeting,
    setSpeakers: mocks.setSpeakers,
    templates: mocks.templates,
    chat: mocks.chat,
    meetingAudio: mocks.meetingAudio,
    meetingMarkdown: mocks.meetingMarkdown,
    listMeetingImages: mocks.listMeetingImages,
    captureMeetingImage: mocks.captureMeetingImage,
    deleteMeetingImage: mocks.deleteMeetingImage,
    diarizeMeeting: mocks.diarizeMeeting,
    enrollSpeaker: mocks.enrollSpeaker,
  },
  events: {
    transcriptionProgress: mocks.transcriptionProgress,
    transcriptionDone: mocks.transcriptionDone,
    summaryDone: vi.fn(async () => () => {}),
    summaryDelta: vi.fn(async () => () => {}),
    modelProgress: vi.fn(async () => () => {}),
    liveSegment: mocks.liveSegment,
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
    diarizationStatus: "",
    platformSpeakers: [],
    speakers: {},
    audioPresent: true,
    canRecover: false,
    chapters: [],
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
  mocks.microphones.mockResolvedValue([])
  mocks.getSettings.mockResolvedValue({})
  mocks.saveSettings.mockResolvedValue(undefined)
  mocks.switchMic.mockResolvedValue(undefined)
  mocks.getMeeting.mockResolvedValue(meeting)
  mocks.transcribe.mockResolvedValue(meeting)
  mocks.summarize.mockResolvedValue(meeting)
  mocks.exportMeeting.mockResolvedValue("/tmp/q3-planning.md")
  mocks.renameMeeting.mockResolvedValue(meeting)
  mocks.setItemDone.mockResolvedValue(meeting)
  mocks.recoverMeeting.mockResolvedValue(meeting)
  mocks.setSpeakers.mockResolvedValue(meeting)
  mocks.templates.mockResolvedValue([
    { id: "standard", name: "Standard notes", instructions: "", builtin: true },
    {
      id: "actions",
      name: "Commitments and next steps",
      instructions: "Focus on commitments.",
      builtin: true,
    },
  ])
  mocks.chat.mockResolvedValue({
    answer: "You agreed to ship on Friday.",
    sources: [{ meetingId: "m1", title: "Q3 planning sync", startMs: null }],
  })
  render(
    <TooltipProvider>
      <main>
        <MeetingView meetingId="m1" languages={LANGUAGES} onBack={vi.fn()} />
      </main>
      <Toaster />
    </TooltipProvider>
  )
}

describe("MeetingView", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.meetingAudio.mockResolvedValue(null)
    mocks.meetingMarkdown.mockResolvedValue("# Q3 planning sync")
    mocks.transcriptionProgress.mockResolvedValue(() => {})
    mocks.transcriptionDone.mockResolvedValue(() => {})
    mocks.liveSegment.mockResolvedValue(() => {})
    mocks.listMeetingImages.mockResolvedValue([])
    mocks.deleteMeetingImage.mockResolvedValue(undefined)
    mocks.getSettings.mockResolvedValue({ captureSharedScreens: false })
  })

  it("shows a skeleton before the enhanced notes", async () => {
    setup(detail({ enhancedSummary: "## Key points\n- Shipped the beta." }))
    await screen.findByText("Zoom")
    expect(
      await screen.findByRole("status", { name: "Loading" })
    ).toBeInTheDocument()
    expect(await screen.findByText("Shipped the beta.")).toBeInTheDocument()
  })

  it("shows the transcript line behind an action item", async () => {
    setup()
    await screen.findByText("Zoom")
    await userEvent.click(screen.getAllByRole("button", { name: "Source" })[0])
    expect(await screen.findByText("I will write it")).toBeInTheDocument()
  })

  it("shows the summary and items", async () => {
    setup()
    await screen.findByText("Zoom")
    // The language picker names the language.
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
    await screen.findByText("Zoom")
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
    await screen.findByText("Transcribe")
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
        engine: "GGML",
      },
    ])
    await screen.findByText("Transcribe")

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
    await screen.findByText("Zoom")
    // One label per action, even when a note already exists.
    await userEvent.click(screen.getByRole("button", { name: "Write notes" }))
    await waitFor(() =>
      expect(mocks.summarize).toHaveBeenCalledWith("m1", undefined)
    )
  })

  it("reports the exported file path", async () => {
    setup()
    await screen.findByText("Zoom")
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
    await screen.findByText("Zoom")
    await userEvent.click(screen.getByRole("button", { name: "Write notes" }))
    expect(await screen.findByText("Cannot reach Ollama")).toBeInTheDocument()
  })

  it("renders no per-meeting insight charts", async () => {
    setup()
    await screen.findByText("Zoom")

    expect(screen.queryByText("Talk time")).toBeNull()
    expect(screen.queryByText("Speaking pace")).toBeNull()
    expect(screen.queryByText("Timeline")).toBeNull()
    expect(screen.queryByText("Insights")).toBeNull()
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
    await screen.findByText("Zoom")
    await userEvent.click(screen.getByRole("button", { name: /transcript/i }))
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
    await screen.findByText("Zoom")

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
    await screen.findByText("Zoom")
    await userEvent.click(screen.getByRole("button", { name: /transcript/i }))
    await userEvent.click(
      screen.getByRole("button", { name: "Search transcript" })
    )
    await userEvent.type(
      screen.getByRole("textbox", { name: "Search transcript" }),
      "legal"
    )
    expect(await screen.findByText("Matches: 1")).toBeInTheDocument()
  })

  it("reloads when a background transcription settles", async () => {
    let handler: ((payload: { meetingId: string }) => void) | null = null
    mocks.transcriptionDone.mockImplementation(async (fn) => {
      handler = fn
      return () => {}
    })
    setup()
    await screen.findByText("Zoom")
    const calls = mocks.getMeeting.mock.calls.length

    act(() => handler?.({ meetingId: "m1" }))

    await waitFor(() =>
      expect(mocks.getMeeting.mock.calls.length).toBeGreaterThan(calls)
    )
  })

  it("shows live segments while recording", async () => {
    let handler:
      | ((payload: {
          meetingId: string
          startMs: number
          endMs: number
          text: string
        }) => void)
      | null = null
    mocks.liveSegment.mockImplementation(async (fn) => {
      handler = fn
      return () => {}
    })
    setup(detail({ status: "recording", segments: [] }))
    await screen.findAllByText(/Listening for speech/)

    act(() =>
      handler?.({
        meetingId: "m1",
        startMs: 0,
        endMs: 4_000,
        text: "live words from the room",
      })
    )

    expect(await screen.findByText("room")).toBeInTheDocument()
  })

  it("has no detectable accessibility violations", async () => {
    setup()
    await screen.findByText("Zoom")
    await expectNoA11yViolations()
  })
})
