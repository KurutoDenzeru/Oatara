import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { RecordView } from "@/components/record-view"
import type { RecordingController } from "@/hooks/use-recording"
import type { MeetingDetail, Settings } from "@/lib/types"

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
    screenRecordingStatus: vi.fn(async () => ({ active: false })),
    startScreenRecording: vi.fn(async () => ({ active: true })),
    stopScreenRecording: vi.fn(async () => ({ active: false })),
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
  aiModel: "gpt-4o-mini",
  customProviders: [
    {
      id: "default",
      name: "Custom provider",
      baseUrl: "https://api.openai.com/v1",
      apiKey: "",
      shape: "openai",
    },
  ],
  activeCustomProviderId: "default",
  dictationMode: "system",
  templates: [],
  thinkingEffort: "medium",
  recordMic: true,
  recordSystem: true,
  micDevice: null,
  autoRecord: false,
  consentSeen: false,
  onboarded: true,
  liveTranscript: true,
  accent: "ink",
  fontSize: "default",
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
    webdavPath: "oatara",
    s3Endpoint: "https://s3.amazonaws.com",
    s3Region: "us-east-1",
    s3Bucket: "",
    s3AccessKey: "",
    s3Secret: "",
    s3Prefix: "oatara",
    s3PathStyle: false,
    githubOwner: "",
    githubRepo: "",
    githubBranch: "main",
    githubToken: "",
    githubPath: "oatara/backups",
    lastBackupAt: null,
    lastBackupDetail: null,
    schedule: "manual",
  },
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
    diarizationStatus: "",
    platformSpeakers: [],
    segments: [],
    chapters: [],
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
      paused: false,
    },
    busy: false,
    error: null,
    start: vi.fn(async () => true),
    stop: vi.fn(async () => null),
    setPaused: vi.fn(async () => {}),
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
  const onSettings = vi.fn(async (next: Settings) => next)
  const onOpenMeeting = vi.fn()
  const onOpenModels = vi.fn()
  const onOpenAi = vi.fn()
  const onMeetings = vi.fn()
  render(
    <RecordView
      settings={{ ...SETTINGS, ...options.settings }}
      recording={recording}
      onSettings={onSettings}
      onOpenMeeting={onOpenMeeting}
      onOpenModels={onOpenModels}
      onOpenAi={onOpenAi}
      onMeetings={onMeetings}
    />
  )
  return {
    recording,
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

  it("defaults to Automatic when the forced family is not installed", async () => {
    setup({ settings: { forceFamily: "parakeet" } })
    await userEvent.click(
      await screen.findByRole("button", { name: /Models/i })
    )
    const select = await screen.findByRole("combobox", {
      name: "Speech model",
    })
    expect(select).toHaveTextContent(/Automatic/)
    expect(select).toHaveTextContent(/Whisper small/)
  })

  it("shows the installed market model name", async () => {
    mocks.models.mockResolvedValue([
      {
        id: "parakeet-tdt_ctc-110m",
        family: "parakeet",
        label: "NVIDIA Parakeet v3",
        installedLabel: "Parakeet TDT-CTC 110M",
        license: "other",
        installed: true,
        sizeBytes: 100,
        diskBytes: 100,
        languages: [],
      },
    ])
    setup()
    await userEvent.click(
      await screen.findByRole("button", { name: /Models/i })
    )
    const select = await screen.findByRole("combobox", {
      name: "Speech model",
    })
    expect(select).toHaveTextContent(/Parakeet TDT-CTC 110M/)
    await userEvent.click(select)
    expect(
      await screen.findByRole("option", { name: "Parakeet TDT-CTC 110M" })
    ).toBeInTheDocument()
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
      settings: { aiModel: "", enabledAgents: [], customProviders: [] },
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

  it("opens the live meeting when a recording is active", async () => {
    const { onOpenMeeting } = setup({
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
          paused: false,
        },
      },
    })

    await waitFor(() => expect(onOpenMeeting).toHaveBeenCalledWith("m1"))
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
