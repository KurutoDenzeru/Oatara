import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { RecordView } from "@/components/record-view"
import type { RecordingController } from "@/hooks/use-recording"
import { formatTimestamp } from "@/lib/format"
import type { MeetingDetail, Settings, StopResult } from "@/lib/types"

const mocks = vi.hoisted(() => ({
  permissions: vi.fn(),
  detectMeeting: vi.fn(),
  openScreenRecordingSettings: vi.fn(),
  getMeeting: vi.fn(),
  setMeetingNotes: vi.fn(),
  liveSegment: vi.fn(),
  calendarStatus: vi.fn(),
  upcomingEvents: vi.fn(),
  listMeetings: vi.fn(),
  platform: vi.fn(),
  updateCalendarEvent: vi.fn(),
  deleteCalendarEvent: vi.fn(),
  models: vi.fn(),
}))

vi.mock("@/lib/api", () => ({
  api: {
    folders: vi.fn(async () => []),
    permissions: mocks.permissions,
    detectMeeting: mocks.detectMeeting,
    openScreenRecordingSettings: mocks.openScreenRecordingSettings,
    getMeeting: mocks.getMeeting,
    setMeetingNotes: mocks.setMeetingNotes,
    calendarStatus: mocks.calendarStatus,
    upcomingEvents: mocks.upcomingEvents,
    createCalendarEvent: vi.fn(async () => ({})),
    updateCalendarEvent: mocks.updateCalendarEvent,
    deleteCalendarEvent: mocks.deleteCalendarEvent,
    listMeetings: mocks.listMeetings,
    platform: mocks.platform,
    stats: vi.fn(async () => ({
      meetings: 2,
      totalMs: 120000,
      words: 40,
      actions: 1,
      decisions: 1,
      languages: ["en"],
    })),
    microphones: vi.fn(async () => ["MacBook Pro Microphone"]),
    models: mocks.models,
    languages: vi.fn(async () => [
      {
        code: "en",
        label: "English",
        nativeLabel: "English",
        family: "whisper",
        quality: "high",
      },
    ]),
    aiModelsFor: vi.fn(async () => [
      { id: "gpt-4o-mini", name: "gpt-4o-mini" },
    ]),
  },
  events: {
    transcriptionProgress: vi.fn(async () => () => {}),
    modelProgress: vi.fn(async () => () => {}),
    liveSegment: mocks.liveSegment,
  },
}))

const SETTINGS: Settings = {
  uiLanguage: "en",
  meetingLanguage: "en",
  forceFamily: null,
  ollamaUrl: "http://127.0.0.1:11434",
  ollamaModel: "llama3.2",
  aiProvider: "openai",
  aiBaseUrl: "https://api.openai.com/v1",
  aiApiKey: "",
  aiModel: "gpt-4o-mini",
  lmStudioUrl: "http://127.0.0.1:1234/v1",
  aiAcpCommand: "omp acp",
  thinkingEffort: "medium",
  recordMic: true,
  recordSystem: true,
  micDevice: null,
  consentSeen: false,
  onboarded: true,
  liveTranscript: true,
  windowStyle: "glass",
  accent: "ink",
  fontSize: "default",
  chatWidth: "narrow",
  dyslexicFont: false,
  highContrast: false,
  reduceMotion: false,
  backup: {
    destination: "folder",
    folder: "",
    includeAudio: false,
    webdavUrl: "",
    webdavUsername: "",
    webdavPassword: "",
    webdavPath: "muesli",
    s3Endpoint: "https://s3.amazonaws.com",
    s3Region: "us-east-1",
    s3Bucket: "",
    s3AccessKey: "",
    s3Secret: "",
    s3Prefix: "muesli",
    s3PathStyle: false,
    githubOwner: "",
    githubRepo: "",
    githubBranch: "main",
    githubToken: "",
    githubPath: "muesli/backups",
    lastBackupAt: null,
    lastBackupDetail: null,
  },
  recipes: [],
  calendarEnabled: true,
  calendarIds: null,
}

function meeting(id: string): MeetingDetail {
  return {
    id,
    folderId: null,
    title: "Weekly sync",
    startedAt: "2026-03-04T09:30:00Z",
    endedAt: "2026-03-04T10:00:00Z",
    durationMs: 1_800_000,
    language: "en",
    model: null,
    status: "recorded",
    summary: null,
    enhancedSummary: null,
    error: null,
    app: null,
    userNotes: "",
    speakers: {},
    audioPresent: true,
    canRecover: false,
    segments: [],
    items: [],
  }
}

function controller(
  overrides: Partial<RecordingController> = {}
): RecordingController {
  return {
    status: {
      active: false,
      meetingId: null,
      elapsedMs: 0,
      micLevel: 0,
      systemLevel: 0,
      micStarted: false,
      micOn: false,
      systemStarted: false,
      systemOn: false,
    },
    busy: false,
    error: null,
    start: vi.fn(async () => true),
    stop: vi.fn(async () => null),
    clearError: vi.fn(),
    ...overrides,
  }
}

function setup(
  options: {
    settings?: Partial<Settings>
    recording?: Partial<RecordingController>
  } = {}
) {
  const recording = controller(options.recording)
  const onSaved = vi.fn()
  const onSettings = vi.fn(async (next: Settings) => next)
  const onOpenMeeting = vi.fn()
  const onOpenModels = vi.fn()
  const onOpenAi = vi.fn()
  const onMeetings = vi.fn()
  render(
    <RecordView
      settings={{ ...SETTINGS, ...options.settings }}
      recording={recording}
      onSaved={onSaved}
      onSettings={onSettings}
      onOpenMeeting={onOpenMeeting}
      onOpenModels={onOpenModels}
      onOpenAi={onOpenAi}
      onMeetings={onMeetings}
    />
  )
  return {
    recording,
    onSaved,
    onSettings,
    onOpenMeeting,
    onOpenModels,
    onOpenAi,
    onMeetings,
  }
}

describe("RecordView", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.permissions.mockResolvedValue({
      screenRecording: true,
      microphoneDevice: true,
    })
    mocks.detectMeeting.mockResolvedValue(null)
    mocks.openScreenRecordingSettings.mockResolvedValue({
      screenRecording: true,
      microphoneDevice: true,
    })
    mocks.calendarStatus.mockResolvedValue({ state: "notDetermined" })
    mocks.upcomingEvents.mockResolvedValue([])
    mocks.platform.mockResolvedValue("macos")
    mocks.getMeeting.mockResolvedValue(meeting("m1"))
    mocks.listMeetings.mockResolvedValue([])
    mocks.setMeetingNotes.mockResolvedValue(undefined)
    mocks.liveSegment.mockResolvedValue(() => {})
    mocks.models.mockResolvedValue([
      {
        id: "whisper-small",
        family: "whisper",
        label: "Whisper small",
        license: "MIT (OpenAI Whisper)",
        installed: true,
        sizeBytes: 500_000_000,
        diskBytes: 500_000_000,
        languages: [],
      },
    ])
  })

  it("shows the current speech and AI notes models", async () => {
    const { onSettings } = setup()
    await userEvent.click(
      await screen.findByRole("button", { name: /Models/i })
    )
    expect(
      await screen.findByRole("combobox", { name: "Speech model" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "AI notes model" })
    ).toBeInTheDocument()

    await userEvent.click(
      screen.getByRole("combobox", { name: "Speech model" })
    )
    await userEvent.click(
      await screen.findByRole("option", { name: "Whisper small" })
    )
    expect(onSettings).toHaveBeenCalledWith(
      expect.objectContaining({ forceFamily: "whisper" })
    )
  })

  it("prompts a download when no speech model is installed", async () => {
    mocks.models.mockResolvedValue([])
    const { onOpenModels } = setup()
    await userEvent.click(
      await screen.findByRole("button", { name: /Models/i })
    )
    expect(
      await screen.findByText("No speech model installed yet.")
    ).toBeInTheDocument()
    await userEvent.click(
      screen.getByRole("button", { name: "Download a model" })
    )
    expect(onOpenModels).toHaveBeenCalled()
  })

  it("prompts AI setup when nothing is enabled", async () => {
    const { onOpenAi } = setup({
      settings: { aiModel: "", enabledAgents: [], aiApiKey: "" },
    })
    await userEvent.click(
      await screen.findByRole("button", { name: /Models/i })
    )
    expect(
      await screen.findByText("No AI model enabled yet.")
    ).toBeInTheDocument()
    await userEvent.click(screen.getByRole("button", { name: "Set up AI" }))
    expect(onOpenAi).toHaveBeenCalled()
  })
  it("requires at least one audio source", async () => {
    setup()
    const switches = await screen.findAllByRole("switch")
    await userEvent.click(switches[0])
    await userEvent.click(switches[1])

    expect(
      screen.getByRole("button", { name: /start recording/i })
    ).toBeDisabled()
    expect(
      screen.getByText("Turn on the microphone or system audio.")
    ).toBeInTheDocument()
  })

  it("asks for consent before the first recording", async () => {
    const { recording, onSettings } = setup()

    await userEvent.click(
      screen.getByRole("button", { name: /start recording/i })
    )
    const dialog = await screen.findByRole("alertdialog")
    expect(dialog).toHaveTextContent("Before you record")

    await userEvent.click(
      screen.getByRole("button", { name: /i have consent/i })
    )

    expect(onSettings).toHaveBeenCalledWith(
      expect.objectContaining({ consentSeen: true })
    )
    expect(recording.start).toHaveBeenCalledTimes(1)
  })

  it("starts with the typed title and detected app", async () => {
    mocks.detectMeeting.mockResolvedValue({
      app: "Zoom",
      window: "Zoom Meeting",
    })
    const { recording } = setup({ settings: { consentSeen: true } })

    expect(
      await screen.findByText("Meeting detected in Zoom")
    ).toBeInTheDocument()
    await userEvent.type(
      screen.getByLabelText("Meeting title"),
      "Design review"
    )
    await userEvent.click(
      screen.getByRole("button", { name: /start recording/i })
    )

    expect(recording.start).toHaveBeenCalledWith({
      title: "Design review",
      mic: true,
      system: true,
      app: "Zoom",
    })
  })

  it("shows the elapsed time and saves on stop", async () => {
    const result: StopResult = { meeting: meeting("m1"), warnings: [] }
    const { onSaved } = setup({
      recording: {
        status: {
          active: true,
          meetingId: "m1",
          elapsedMs: 65_000,
          micLevel: 0.1,
          systemLevel: 0.2,
          micStarted: true,
          micOn: true,
          systemStarted: true,
          systemOn: true,
        },
        stop: vi.fn(async () => result),
      },
    })

    expect(screen.getByText(formatTimestamp(65_000))).toBeInTheDocument()
    await userEvent.click(
      screen.getByRole("button", { name: /stop and save/i })
    )
    expect(onSaved).toHaveBeenCalledWith("m1")
  })

  it("opens a recent note from the home list", async () => {
    mocks.listMeetings.mockResolvedValue([
      {
        id: "m9",
        title: "Beta scope",
        startedAt: new Date().toISOString(),
        durationMs: 1_860_000,
        language: "en",
        status: "ready",
        hasSummary: true,
        segmentCount: 4,
        preview: "Ship it",
        app: null,
      },
    ])
    const { onOpenMeeting } = setup()

    expect(await screen.findByText("Beta scope")).toBeInTheDocument()
    await userEvent.click(screen.getByText("Beta scope"))
    expect(onOpenMeeting).toHaveBeenCalledWith("m9")
  })

  it("edits an upcoming event in place", async () => {
    mocks.calendarStatus.mockResolvedValue({ state: "granted" })
    mocks.upcomingEvents.mockResolvedValue([
      {
        id: "evt-1",
        title: "Design review",
        startsAtMs: Date.now() + 600_000,
        endsAtMs: Date.now() + 1_200_000,
        allDay: false,
        calendar: "Work",
        attendees: [],
      },
    ])
    mocks.updateCalendarEvent.mockResolvedValue({})
    setup({ settings: { consentSeen: true, calendarEnabled: true } })
    const menu = await screen.findByRole("button", {
      name: /options for design review/i,
    })
    await userEvent.click(menu)
    await userEvent.click(
      await screen.findByRole("menuitem", { name: /edit event/i })
    )
    const title = await screen.findByLabelText(/^title$/i)
    await userEvent.clear(title)
    await userEvent.type(title, "Design review v2")
    await userEvent.click(screen.getByRole("button", { name: /^save$/i }))
    await waitFor(() =>
      expect(mocks.updateCalendarEvent).toHaveBeenCalledWith(
        "evt-1",
        expect.objectContaining({ title: "Design review v2" })
      )
    )
  })

  it("hides the menu on an event the calendar will not edit", async () => {
    mocks.calendarStatus.mockResolvedValue({ state: "granted" })
    mocks.upcomingEvents.mockResolvedValue([
      {
        id: "readonly:123-Holiday",
        title: "Holiday",
        startsAtMs: Date.now() + 600_000,
        endsAtMs: Date.now() + 1_200_000,
        allDay: true,
        calendar: "Subscribed",
        attendees: [],
      },
    ])
    setup({ settings: { consentSeen: true, calendarEnabled: true } })
    expect(await screen.findByText("Holiday")).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: /options for holiday/i })
    ).toBeNull()
  })

  it("keeps system audio available on Windows", async () => {
    mocks.platform.mockResolvedValue("windows")
    setup({ settings: { consentSeen: true } })
    const toggle = await screen.findByRole("switch", { name: /system audio/i })
    await waitFor(() => expect(toggle).toBeEnabled())
    // No Screen Recording gate on Windows, so no banner.
    expect(screen.queryByText(/permissions needed/i)).toBeNull()
  })

  it("keeps system audio available on Linux", async () => {
    mocks.platform.mockResolvedValue("linux")
    setup({ settings: { consentSeen: true } })
    const toggle = await screen.findByRole("switch", { name: /system audio/i })
    await waitFor(() => expect(toggle).toBeEnabled())
  })

  it("falls back to the microphone when the platform is unknown", async () => {
    mocks.platform.mockResolvedValue("freebsd")
    mocks.permissions.mockResolvedValue({
      screenRecording: false,
      microphoneDevice: true,
    })
    const { recording } = setup({ settings: { consentSeen: true } })
    const toggle = await screen.findByRole("switch", { name: /system audio/i })
    await waitFor(() => expect(toggle).toBeDisabled())
    expect(toggle).not.toBeChecked()
    // Without a backend there is nothing to grant, so no banner and no block.
    expect(screen.queryByText(/permissions needed/i)).toBeNull()
    const start = await screen.findByRole("button", {
      name: /start recording/i,
    })
    await userEvent.click(start)
    // The payload must not ask for a backend that does not exist.
    await waitFor(() =>
      expect(recording.start).toHaveBeenCalledWith(
        expect.objectContaining({ mic: true, system: false })
      )
    )
  })

  it("keeps the Screen Recording banner on macOS until it is granted", async () => {
    mocks.platform.mockResolvedValue("macos")
    mocks.permissions.mockResolvedValue({
      screenRecording: false,
      microphoneDevice: true,
    })
    setup({ settings: { consentSeen: true } })
    expect(await screen.findByText(/permissions needed/i)).toBeInTheDocument()
  })

  it("hides the calendar when the integration is off", async () => {
    mocks.calendarStatus.mockResolvedValue({ state: "granted" })
    mocks.upcomingEvents.mockResolvedValue([
      {
        id: "e1",
        title: "Design review",
        startsAtMs: Date.now() + 600_000,
        endsAtMs: Date.now() + 1_200_000,
        allDay: false,
        calendar: "Work",
        attendees: [],
      },
    ])
    setup({ settings: { calendarEnabled: false } })

    expect(
      await screen.findByRole("button", { name: /start recording/i })
    ).toBeInTheDocument()
    expect(screen.queryByText("Design review")).toBeNull()
  })

  it("starts a recording from a calendar event", async () => {
    mocks.calendarStatus.mockResolvedValue({ state: "granted" })
    mocks.upcomingEvents.mockResolvedValue([
      {
        id: "e1",
        title: "Design review",
        startsAtMs: Date.now() + 600_000,
        endsAtMs: Date.now() + 1_200_000,
        allDay: false,
        calendar: "Work",
        attendees: [],
      },
    ])
    const { recording } = setup({ settings: { consentSeen: true } })

    expect(await screen.findByText("Design review")).toBeInTheDocument()
    await userEvent.click(screen.getByRole("button", { name: "Record" }))

    await waitFor(() =>
      expect(recording.start).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Design review" })
      )
    )
  })

  it("drops the calendar title when consent is cancelled", async () => {
    mocks.calendarStatus.mockResolvedValue({ state: "granted" })
    mocks.upcomingEvents.mockResolvedValue([
      {
        id: "e1",
        title: "Design review",
        startsAtMs: Date.now() + 600_000,
        endsAtMs: Date.now() + 1_200_000,
        allDay: false,
        calendar: "Work",
        attendees: [],
      },
    ])
    const { recording } = setup()

    await screen.findByText("Design review")
    await userEvent.click(screen.getAllByRole("button", { name: "Record" })[0])
    await userEvent.click(await screen.findByRole("button", { name: "Cancel" }))

    await userEvent.click(
      screen.getByRole("button", { name: /start recording/i })
    )
    await userEvent.click(
      await screen.findByRole("button", { name: "I have consent, continue" })
    )

    await waitFor(() =>
      expect(recording.start).toHaveBeenCalledWith(
        expect.objectContaining({ title: null })
      )
    )
    expect(recording.start).not.toHaveBeenCalledWith(
      expect.objectContaining({ title: "Design review" })
    )
  })

  it("streams live segments and saves typed notes", async () => {
    const captured: { emit?: (payload: unknown) => void } = {}
    mocks.liveSegment.mockImplementation(async (handler) => {
      captured.emit = handler
      return () => {}
    })

    setup({
      recording: {
        status: {
          active: true,
          meetingId: "m1",
          elapsedMs: 12_000,
          micLevel: 0.1,
          systemLevel: 0.2,
          micStarted: true,
          micOn: true,
          systemStarted: true,
          systemOn: true,
        },
        stop: vi.fn(async () => null),
      },
    })

    await waitFor(() => expect(captured.emit).toBeDefined())
    captured.emit?.({
      meetingId: "m1",
      startMs: 8_000,
      endMs: 16_000,
      text: "We keep the flowcharts in the beta.",
    })
    expect(await screen.findByText(/flowcharts/)).toBeInTheDocument()

    const notes = screen.getByRole("textbox", { name: /Jot down/i })
    await userEvent.type(notes, "Ask legal about the license.")
    await waitFor(
      () =>
        expect(mocks.setMeetingNotes).toHaveBeenCalledWith(
          "m1",
          "Ask legal about the license."
        ),
      { timeout: 2000 }
    )
  })

  it("keeps the user on the page when a source failed", async () => {
    const result: StopResult = {
      meeting: meeting("m2"),
      warnings: ["Screen Recording permission is required for system audio"],
    }
    const { onSaved } = setup({
      recording: {
        status: {
          active: true,
          meetingId: "m2",
          elapsedMs: 5_000,
          micLevel: 0.1,
          systemLevel: 0,
          micStarted: false,
          micOn: false,
          systemStarted: false,
          systemOn: false,
        },
        stop: vi.fn(async () => result),
      },
    })

    await userEvent.click(
      screen.getByRole("button", { name: /stop and save/i })
    )

    expect(onSaved).not.toHaveBeenCalled()
    expect(
      screen.getByText(
        "Screen Recording permission is required for system audio"
      )
    ).toBeInTheDocument()
    await userEvent.click(screen.getByRole("button", { name: "Open" }))
    expect(onSaved).toHaveBeenCalledWith("m2")
  })

  it("explains a missing Screen Recording permission", async () => {
    mocks.permissions.mockResolvedValue({
      screenRecording: false,
      microphoneDevice: true,
    })
    setup()

    expect(
      await screen.findByText(/Screen Recording is off/)
    ).toBeInTheDocument()
    await userEvent.click(
      screen.getByRole("button", { name: /open system settings/i })
    )
    expect(mocks.openScreenRecordingSettings).toHaveBeenCalled()
    // The fresh status arrives granted, so the banner goes away.
    await waitFor(() =>
      expect(screen.queryByText(/Screen Recording is off/)).toBeNull()
    )
  })
})
