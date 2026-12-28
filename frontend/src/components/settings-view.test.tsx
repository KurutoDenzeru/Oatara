import { act, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { SettingsView } from "@/components/settings-view"
import { expectNoA11yViolations } from "@/test/a11y"
import { ThemeProvider } from "@/components/theme-provider"
import { TooltipProvider } from "@/components/ui/tooltip"
import type {
  AsrMarketModel,
  DictationHistoryItem,
  DictationRecovery,
  FamilyStatus,
  Language,
  Settings,
  SemanticProgress,
} from "@/lib/types"

const mocks = vi.hoisted(() => ({
  aiModelsFor: vi.fn(),
  models: vi.fn(),
  modelsRootPath: vi.fn(),
  installModel: vi.fn(),
  uninstallModel: vi.fn(),
  templates: vi.fn(async () => []),
  downloadedMarketModels: vi.fn(async (): Promise<string[]> => []),
  downloadMarketModel: vi.fn(async () => []),
  removeMarketModel: vi.fn(async () => []),
  asrMarket: vi.fn(async (): Promise<AsrMarketModel[]> => []),
  refreshAsrMarket: vi.fn(async (): Promise<AsrMarketModel[]> => []),
  calendarStatus: vi.fn(),
  requestCalendarAccess: vi.fn(),
  openCalendarSettings: vi.fn(),
  calendarCalendars: vi.fn(),
  openInternetAccounts: vi.fn(),
  semanticProgress: vi.fn(
    async (_handler: (payload: SemanticProgress) => void) => () => {}
  ),
  testAi: vi.fn(),
  backupFolders: vi.fn(),
  listCrashReports: vi.fn(async () => []),
  backupNow: vi.fn(),
  restoreBackup: vi.fn(),
  microphones: vi.fn(),
  dictationHistory: vi.fn(async (): Promise<DictationHistoryItem[]> => []),
  dictationRecoveries: vi.fn(async (): Promise<DictationRecovery[]> => []),
  retryDictationRecovery:
    vi.fn<(id: string) => Promise<DictationHistoryItem>>(),
  discardDictationRecovery: vi.fn(async () => {}),
  retranscribeDictation: vi.fn<(id: string) => Promise<DictationHistoryItem>>(),
  dictationTelemetry: vi.fn(async () => ({
    starts: 3,
    ready: 2,
    startupFailures: 1,
    sessions: 2,
    successes: 1,
    failures: 1,
    reconnects: 0,
    lastStartupMs: 250,
    lastOutcome: "ready",
  })),
}))

vi.mock("@/lib/api", () => ({
  api: {
    folders: vi.fn(async () => []),
    detectAgents: vi.fn(async () => []),
    aiModelsFor: mocks.aiModelsFor,
    models: mocks.models,
    modelsRootPath: mocks.modelsRootPath,
    installModel: mocks.installModel,
    downloadedMarketModels: mocks.downloadedMarketModels,
    downloadMarketModel: mocks.downloadMarketModel,
    removeMarketModel: mocks.removeMarketModel,
    uninstallModel: mocks.uninstallModel,
    templates: mocks.templates,
    saveTemplate: vi.fn(async () => []),
    deleteTemplate: vi.fn(async () => []),
    setTemplateFavorite: vi.fn(async () => []),
    asrMarket: mocks.asrMarket,
    asrRecommendation: vi.fn(async () => null),
    asrRecommendations: vi.fn(async () => []),
    asrModelDetails: vi.fn(async () => null),
    refreshAsrMarket: mocks.refreshAsrMarket,
    ocrCatalog: vi.fn(async () => []),
    refreshOcrCatalog: vi.fn(async () => []),
    downloadOcrModel: vi.fn(async () => {}),
    pauseOcrDownload: vi.fn(async () => {}),
    removeOcrModel: vi.fn(async () => {}),
    ocrProgress: vi.fn(async () => () => {}),
    calendarStatus: mocks.calendarStatus,
    requestCalendarAccess: mocks.requestCalendarAccess,
    openCalendarSettings: mocks.openCalendarSettings,
    calendarCalendars: mocks.calendarCalendars,
    openInternetAccounts: mocks.openInternetAccounts,
    indexSemantics: vi.fn(async () => {}),
    semanticProgress: vi.fn(async () => ({
      running: false,
      done: 0,
      total: 0,
      detail: "",
      downloadDone: 0,
      downloadTotal: 0,
    })),
    addICSCalendar: vi.fn(async () => []),
    removeICSCalendar: vi.fn(async () => []),
    icsFeedStatuses: vi.fn(async () => []),
    testAi: mocks.testAi,
    checkUpdate: vi.fn(async () => ({
      current: "0.1.0",
      latest: "0.1.0",
      url: "",
      newer: false,
    })),
    openUrl: vi.fn(async () => {}),
    backupFolders: mocks.backupFolders,
    listCrashReports: mocks.listCrashReports,
    backupNow: mocks.backupNow,
    restoreBackup: mocks.restoreBackup,
    microphones: mocks.microphones,
    dictationStatus: vi.fn(async () => ({
      active: false,
      ready: true,
      modelFamily: "parakeet",
      modelLabel: "NVIDIA Parakeet v3",
      shortcut: "CmdOrCtrl+Shift+Space",
      systemEnabled: true,
      permissions: {
        microphone: true,
        microphoneDevice: true,
        accessibility: true,
        accessibilitySupported: true,
        secureInput: false,
      },
    })),
    dictationHistory: mocks.dictationHistory,
    dictationRecoveries: mocks.dictationRecoveries,
    retryDictationRecovery: mocks.retryDictationRecovery,
    discardDictationRecovery: mocks.discardDictationRecovery,
    retranscribeDictation: mocks.retranscribeDictation,
    dictationTelemetry: mocks.dictationTelemetry,
    deleteDictationHistory: vi.fn(async () => {}),
    clearDictationHistory: vi.fn(async () => {}),
    requestAccessibilityAccess: vi.fn(async () => true),
    openAccessibilitySettings: vi.fn(async () => {}),
    appVersion: vi.fn(async () => "0.1.0"),
  },
  events: {
    transcriptionProgress: vi.fn(async () => () => {}),
    modelProgress: vi.fn(async () => () => {}),
    modelDone: vi.fn(async () => () => {}),
    semanticProgress: mocks.semanticProgress,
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
  {
    code: "hi",
    label: "Hindi",
    nativeLabel: "Hindi",
    family: "whisper",
    quality: "medium",
  },
]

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
  dictationMode: "system",
  activeAgentId: "",
  thinkingEffort: "medium",
  recordMic: true,
  recordSystem: true,
  micDevice: null,
  autoRecord: false,
  consentSeen: true,
  onboarded: true,
  liveTranscript: true,
  accent: "ink",
  fontSize: "default",
  dyslexicFont: false,
  highContrast: false,
  reduceMotion: false,
  templates: [],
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

function models(installed = false): FamilyStatus[] {
  return [
    {
      id: "whisper-small",
      family: "whisper",
      label: "Whisper small",
      license: "MIT (OpenAI Whisper)",
      installed,
      sizeBytes: 500 * 1024 * 1024,
      diskBytes: installed ? 480 * 1024 * 1024 : 0,
      languages: ["hi"],
      engine: "GGML",
    },
    {
      id: "nemo-parakeet-tdt-0.6b-v3-int8",
      family: "parakeet",
      label: "NVIDIA Parakeet v3",
      license: "CC-BY-4.0 (NVIDIA Parakeet)",
      installed: true,
      sizeBytes: 645 * 1024 * 1024,
      diskBytes: 620 * 1024 * 1024,
      languages: ["en"],
      engine: "ONNX",
    },
  ]
}

async function openTab(name: string | RegExp) {
  const label = typeof name === "string" ? name : ""
  window.dispatchEvent(
    new CustomEvent("oatara:settings-tab", { detail: label.toLowerCase() })
  )
  if (label) {
    await screen.findByRole("tabpanel")
  }
}

function setup() {
  const onSave = vi.fn(async (next: Settings) => next)
  render(
    <ThemeProvider>
      <TooltipProvider>
        <main>
          <SettingsView
            settings={SETTINGS}
            languages={LANGUAGES}
            platform="macos"
            onSave={onSave}
            onRestartSetup={vi.fn()}
          />
        </main>
      </TooltipProvider>
    </ThemeProvider>
  )
  return { onSave }
}

describe("SettingsView", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    window.localStorage.clear()
    mocks.dictationHistory.mockResolvedValue([])
    mocks.dictationRecoveries.mockResolvedValue([])
    mocks.retryDictationRecovery.mockReset()
    mocks.retranscribeDictation.mockReset()
    mocks.models.mockResolvedValue(models())
    mocks.modelsRootPath.mockResolvedValue(
      "/Users/me/Library/Application Support/oatara/models"
    )
    mocks.installModel.mockResolvedValue(models(true))
    mocks.microphones.mockResolvedValue([
      "MacBook Pro Microphone",
      "AirPods Pro",
    ])
    mocks.calendarStatus.mockResolvedValue({ state: "granted" })
    mocks.calendarCalendars.mockResolvedValue([
      { id: "c1", title: "Work", source: "Google", sourceType: "caldav" },
      { id: "c2", title: "Family", source: "iCloud", sourceType: "caldav" },
    ])
    mocks.requestCalendarAccess.mockResolvedValue({ state: "granted" })
    mocks.testAi.mockResolvedValue("OK")
    mocks.backupFolders.mockResolvedValue([
      {
        id: "icloud",
        label: "iCloud Drive",
        path: "/Users/me/iCloud/Oatara",
        available: true,
      },
      {
        id: "google-drive",
        label: "Google Drive",
        path: "/Users/me/Google Drive/Oatara",
        available: false,
      },
    ])
    mocks.backupNow.mockResolvedValue({
      destination: "folder",
      location: "/Users/me/iCloud/Oatara/backup.zip",
      bytes: 2048,
      createdAt: "2026-12-04T12:00:00Z",
    })
  })

  it("lists model families with their engine badge", async () => {
    setup()
    await openTab("Models")
    expect(
      (await screen.findAllByText("NVIDIA Parakeet v3")).length
    ).toBeGreaterThan(0)
    await userEvent.click(
      await screen.findByRole("button", { name: /NVIDIA Parakeet v3/ })
    )
    expect((await screen.findAllByText("ONNX")).length).toBeGreaterThan(0)
    await userEvent.click(screen.getByRole("button", { name: "Close" }))
    await userEvent.click(
      await screen.findByRole("button", { name: /Whisper small/ })
    )
    expect((await screen.findAllByText("GGML")).length).toBeGreaterThan(0)
  })

  it("chooses a dictation model independently from the speech model", async () => {
    mocks.models.mockResolvedValue(models(true))
    const { onSave } = setup()
    await openTab("Dictation")

    await userEvent.click(
      await screen.findByRole("switch", {
        name: /Use a different model for dictation/,
      })
    )
    await userEvent.click(
      await screen.findByRole("combobox", { name: "Dictation model" })
    )
    await userEvent.click(
      await screen.findByRole("option", { name: "Whisper small" })
    )

    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({ dictationFamily: "whisper" })
      )
    )
  })

  it("uses one dictionary for meetings and dictation", async () => {
    const { onSave } = setup()
    expect(await screen.findByText("Words")).toBeInTheDocument()
    await userEvent.click(screen.getByRole("button", { name: "Add term" }))
    await userEvent.type(screen.getByLabelText("Heard"), "oatara")
    await userEvent.type(screen.getByLabelText("Display"), "Oatara")
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({ jargon: ["oatara=Oatara"] })
      )
    )

    await openTab("Dictation")
    expect(screen.queryByLabelText("Personal dictionary")).toBeNull()
    expect(screen.queryByText("Permissions")).toBeNull()
    expect(screen.queryByRole("button", { name: /refresh status/i })).toBeNull()
    expect(await screen.findByText("Voice snippets")).toBeInTheDocument()
  })

  it("moves the semantic progress as events arrive", async () => {
    let fire: ((payload: SemanticProgress) => void) | null = null
    mocks.semanticProgress.mockImplementation(
      (handler: (payload: SemanticProgress) => void) => {
        fire = handler
        return Promise.resolve(() => {})
      }
    )
    setup()
    // The index row sits on the Models tab, not the landing tab.
    await openTab("Models")
    await screen.findByRole("button", { name: /build index/i })
    act(() => {
      fire?.({
        running: true,
        done: 2,
        total: 5,
        detail: "Embedding meetings",
        downloadDone: 0,
        downloadTotal: 0,
      })
    })
    expect(await screen.findByText("2 of 5 meetings")).toBeInTheDocument()
    act(() => {
      fire?.({
        running: false,
        done: 5,
        total: 5,
        detail: "Ready",
        downloadDone: 0,
        downloadTotal: 0,
        error: "Disk is full",
      })
    })
    expect(await screen.findByText("Disk is full")).toBeInTheDocument()
  })

  it("shows the model download bytes before the meeting counter moves", async () => {
    let fire: ((payload: SemanticProgress) => void) | null = null
    mocks.semanticProgress.mockImplementation(
      (handler: (payload: SemanticProgress) => void) => {
        fire = handler
        return Promise.resolve(() => {})
      }
    )
    setup()
    await openTab("Models")
    act(() => {
      fire?.({
        running: true,
        done: 0,
        total: 0,
        detail: "Downloading the embedding model",
        downloadDone: 5_000_000,
        downloadTotal: 10_000_000,
      })
    })
    // 50% of 10 MB reads on the row, so a silent pause is now impossible.
    expect(await screen.findByText(/downloading the model/i)).toHaveTextContent(
      "50%"
    )
  })

  it("toggles the calendar integration", async () => {
    const { onSave } = setup()
    await openTab("Calendar")

    const toggle = await screen.findByRole("switch", {
      name: /calendar integration/i,
    })
    await userEvent.click(toggle)
    expect(screen.getByText(/Home hides the calendar/)).toBeInTheDocument()

    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({ calendarEnabled: false })
      )
    )
  })

  it("selects which calendars feed the home list", async () => {
    const { onSave } = setup()
    await openTab("Calendar")

    await screen.findByText("Work")
    await userEvent.click(
      screen.getByRole("checkbox", { name: "Family iCloud" })
    )

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ calendarIds: ["c1"] })
    )
  })

  it("shows sizes and removes an installed model", async () => {
    mocks.uninstallModel.mockResolvedValue(
      models().map((model) =>
        model.family === "parakeet"
          ? { ...model, installed: false, diskBytes: 0 }
          : model
      )
    )
    setup()
    await openTab("Models")

    await userEvent.click(
      await screen.findByRole("button", { name: /NVIDIA Parakeet v3/ })
    )
    expect(await screen.findByText(/620 MB/)).toBeInTheDocument()

    await userEvent.click(
      screen.getAllByRole("button", { name: "Uninstall" })[0]
    )
    await userEvent.click(
      await screen.findByRole("button", { name: "Remove model" })
    )
    await waitFor(() =>
      expect(mocks.uninstallModel).toHaveBeenCalledWith("parakeet")
    )

    await userEvent.click(screen.getByRole("button", { name: "Close" }))

    await userEvent.click(
      await screen.findByRole("button", { name: /Whisper small/ })
    )
    expect((await screen.findAllByText(/500 MB/)).length).toBeGreaterThan(0)
  })

  it("confirms before it uninstalls downloaded market files", async () => {
    mocks.asrMarket.mockResolvedValue([
      {
        id: "acme/acme-voice-base",
        author: "acme",
        name: "acme-voice-base",
        downloads: 1200,
        likes: 12,
        lastModified: "2026-12-07T00:00:00.000Z",
        createdAt: null,
        trendingScore: null,
        sizeBytes: 250_000_000,
        license: "apache-2.0",
        library: null,
        url: "https://huggingface.co/acme/acme-voice-base",
        avatarUrl: "",
        runnable: false,
        languages: ["en"],
        engine: "ONNX",
      },
    ])
    mocks.downloadedMarketModels.mockResolvedValue(["acme/acme-voice-base"])
    setup()
    await openTab("Models")

    await userEvent.click(
      await screen.findByRole("button", { name: /Acme Voice Base/ })
    )
    await userEvent.click(
      await screen.findByRole("button", { name: "Uninstall" })
    )
    expect(mocks.removeMarketModel).not.toHaveBeenCalled()

    await userEvent.click(
      await screen.findByRole("button", { name: "Uninstall" })
    )
    await waitFor(() =>
      expect(mocks.removeMarketModel).toHaveBeenCalledWith(
        "acme/acme-voice-base"
      )
    )
  })

  it("installs a model and shows the new state", async () => {
    setup()
    await openTab("Models")
    await userEvent.click(
      await screen.findByRole("button", { name: /Whisper small/ })
    )
    await userEvent.click(
      await screen.findByRole("button", { name: /^Install/ })
    )

    expect(mocks.installModel).toHaveBeenCalledWith("whisper")
    await waitFor(async () =>
      expect(
        await screen.findByRole("button", { name: "Uninstall" })
      ).toBeInTheDocument()
    )
  })

  it("offers the input devices", async () => {
    setup()
    expect(await screen.findByText("Input device")).toBeInTheDocument()
    expect(screen.getByText("System default")).toBeInTheDocument()
  })

  it("adds a System One custom provider", async () => {
    setup()
    await openTab("Models")
    await userEvent.click(await screen.findByLabelText("API shape"))
    await userEvent.click(
      await screen.findByRole("option", { name: "System One" })
    )
    expect(
      await screen.findByDisplayValue("https://api.typesafe.ai/v1")
    ).toBeInTheDocument()
  })

  it("adds a built-in ACP agent from the provider picker", async () => {
    const { onSave } = setup()
    await openTab("Models")
    await userEvent.click(
      await screen.findByRole("button", { name: "Add provider" })
    )
    await userEvent.click(
      await screen.findByRole("button", { name: /OpenAI Codex over ACP/ })
    )
    expect(await screen.findByLabelText("Command")).toBeInTheDocument()
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({
          activeAgentId: "codex",
          enabledAgents: expect.arrayContaining(["codex"]),
        })
      )
    )
  })

  it("shows the selected API provider after selecting an ACP agent", async () => {
    setup()
    await openTab("Models")
    await userEvent.click(
      await screen.findByRole("button", { name: "Add provider" })
    )
    const piButtons = await screen.findAllByRole("button", {
      name: /Pi coding agent over ACP/,
    })
    await userEvent.click(piButtons[0])
    expect(await screen.findByLabelText("Command")).toBeInTheDocument()
    await userEvent.click(
      await screen.findByRole("button", { name: /Custom provider/ })
    )
    expect(await screen.findByLabelText("API base URL")).toBeInTheDocument()
    expect(screen.queryByLabelText("Command")).toBeNull()
  })

  it("configures a custom ACP command with environment variables", async () => {
    const { onSave } = setup()
    await openTab("Models")
    await userEvent.click(
      await screen.findByRole("button", { name: "Add provider" })
    )
    await userEvent.click(
      await screen.findByRole("button", { name: "Custom ACP command" })
    )
    const command = await screen.findByLabelText("Command")
    await userEvent.type(command, "npx -y my-acp")
    expect(
      screen.queryByRole("button", { name: "Add variable" })
    ).not.toBeInTheDocument()
    await userEvent.click(
      await screen.findByRole("button", { name: /Environment variables/ })
    )
    await userEvent.click(
      await screen.findByRole("button", { name: "Add variable" })
    )
    await userEvent.type(screen.getByLabelText("Variable name"), "MY_KEY")
    await userEvent.type(screen.getByLabelText("Variable value"), "secret")
    await userEvent.click(
      await screen.findByRole("switch", { name: "Active provider" })
    )
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({
          activeAgentId: "custom",
          acpAgents: expect.objectContaining({
            custom: expect.objectContaining({
              command: "npx -y my-acp",
              env: [{ key: "MY_KEY", value: "secret" }],
            }),
          }),
        })
      )
    )
  })

  it("tests a custom OpenAI-compatible provider", async () => {
    setup()
    await openTab("Models")
    const key = await screen.findByLabelText("API key")
    await userEvent.type(key, "sk-test")
    await userEvent.click(screen.getByRole("button", { name: "Test" }))

    expect(mocks.testAi).toHaveBeenCalledWith(
      expect.objectContaining({
        customProviders: [expect.objectContaining({ apiKey: "sk-test" })],
      })
    )
    expect(await screen.findByText(/Answered: OK/)).toBeInTheDocument()
  })
  it("applies appearance changes immediately", async () => {
    const { onSave } = setup()
    await openTab("Appearance")

    await userEvent.click(await screen.findByRole("button", { name: "Large" }))
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ fontSize: "large" })
    )

    await userEvent.click(screen.getByRole("button", { name: "Sage" }))
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ accent: "sage" })
    )

    await userEvent.click(
      screen.getByRole("switch", { name: /high contrast/i })
    )
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ highContrast: true })
    )
  })

  it("runs a manual backup", async () => {
    setup()
    await openTab("Backup")
    expect(await screen.findByText("iCloud Drive")).toBeInTheDocument()

    await userEvent.click(screen.getByRole("button", { name: "Back up now" }))

    expect(mocks.backupNow).toHaveBeenCalledWith(
      expect.objectContaining({
        backup: expect.objectContaining({ destination: "folder" }),
      })
    )
    expect(await screen.findByText(/Backup complete/)).toBeInTheDocument()
  })

  it("switches tabs from the sidebar event", async () => {
    setup()
    expect(await screen.findByRole("tabpanel")).toBeInTheDocument()

    await openTab("Models")
    expect(await screen.findByText("Whisper small")).toBeInTheDocument()
    expect(screen.getAllByRole("tabpanel")).toHaveLength(1)
  })

  it("saves edited settings", async () => {
    const { onSave } = setup()
    await openTab("Models")
    const url = await screen.findByLabelText("API base URL")
    await userEvent.clear(url)
    await userEvent.type(url, "http://localhost:11434")
    // The field saves itself after the typing pause.
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({
          customProviders: [
            expect.objectContaining({ baseUrl: "http://localhost:11434" }),
          ],
        })
      )
    )
  })

  it("chooses the model from the one popout in Settings", async () => {
    mocks.aiModelsFor.mockResolvedValue([
      { id: "qwen2.5:14b", name: "Qwen 2.5 14B" },
    ])
    const { onSave } = setup()
    await openTab("Models")

    // One model control: the same popout the Ask bar uses. There is no
    // second picker inside the provider form.
    expect(screen.queryByRole("button", { name: /^Model$/ })).toBeNull()
    await userEvent.click(
      await screen.findByRole("button", { name: "Active model" })
    )
    await userEvent.click(await screen.findByText("Qwen 2.5 14B"))

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ aiModel: "qwen2.5:14b" })
    )
  })

  it("retries and discards failed dictations", async () => {
    mocks.dictationRecoveries.mockResolvedValue([
      {
        id: "00000000-0000-4000-8000-000000000201",
        partialText: "first partial words",
        mode: "system",
        error: "Model failed",
        createdAt: "2026-12-18T10:00:00Z",
        durationMs: 5000,
      },
      {
        id: "00000000-0000-4000-8000-000000000202",
        partialText: "second partial words",
        mode: "in_app",
        error: "Decoder failed",
        createdAt: "2026-12-18T10:05:00Z",
        durationMs: 8000,
      },
    ])
    mocks.retryDictationRecovery.mockResolvedValue({
      id: "h1",
      text: "Recovered words",
      mode: "system",
      createdAt: "2026-12-18T10:06:00Z",
      durationMs: 5000,
      hasAudio: false,
    })
    setup()
    await openTab("Dictation")
    expect(await screen.findByText("first partial words")).toBeInTheDocument()
    expect(
      screen.getAllByLabelText("Failed dictation recording")[0]
    ).toHaveAttribute(
      "src",
      "/dictation-audio/00000000-0000-4000-8000-000000000201"
    )

    await userEvent.click(
      within(screen.getByText("first partial words").closest("li")!).getByRole(
        "button",
        { name: "Retry" }
      )
    )
    await waitFor(() =>
      expect(mocks.retryDictationRecovery).toHaveBeenCalledWith(
        "00000000-0000-4000-8000-000000000201"
      )
    )
    expect(await screen.findByText("Recovered words")).toBeInTheDocument()
    expect(screen.queryByText("first partial words")).toBeNull()

    const second = screen.getByText("second partial words").closest("li")!
    await userEvent.click(
      within(second).getByRole("button", { name: "Discard failed dictation" })
    )
    await waitFor(() =>
      expect(mocks.discardDictationRecovery).toHaveBeenCalledWith(
        "00000000-0000-4000-8000-000000000202"
      )
    )
    expect(screen.queryByText("second partial words")).toBeNull()
  })

  it("configures dictation cleanup, retention, and re-transcription", async () => {
    mocks.dictationHistory.mockResolvedValue([
      {
        id: "00000000-0000-4000-8000-000000000203",
        text: "Long dictation text",
        mode: "system",
        createdAt: "2026-12-18T10:00:00Z",
        durationMs: 125000,
        hasAudio: true,
      },
    ])
    mocks.retranscribeDictation.mockResolvedValue({
      id: "00000000-0000-4000-8000-000000000203",
      text: "Updated words",
      mode: "system",
      createdAt: "2026-12-18T10:00:00Z",
      durationMs: 125000,
      hasAudio: true,
    })
    const { onSave } = setup()
    await openTab("Dictation")

    expect(await screen.findByText("Long dictation text")).toBeInTheDocument()
    expect(screen.getByLabelText("Dictation recording")).toHaveAttribute(
      "src",
      "/dictation-audio/00000000-0000-4000-8000-000000000203"
    )
    await userEvent.click(
      await screen.findByRole("button", { name: "Transcribe again" })
    )
    await waitFor(() =>
      expect(mocks.retranscribeDictation).toHaveBeenCalledWith(
        "00000000-0000-4000-8000-000000000203"
      )
    )
    expect(await screen.findByText("Updated words")).toBeInTheDocument()

    await userEvent.click(
      screen.getByRole("switch", { name: /AI cleanup with app context/ })
    )
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({ dictationCleanup: true })
      )
    )
    await userEvent.click(
      screen.getByRole("switch", { name: /Lower other audio during dictation/ })
    )
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({ dictationDuckAudio: true })
      )
    )
    await userEvent.click(
      screen.getByRole("switch", { name: /Keep long dictation recordings/ })
    )
    expect(
      await screen.findByLabelText("Keep recordings of at least")
    ).toHaveValue(5)
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({ dictationKeepAudio: true })
      )
    )
  })

  it("configures dictation activation, output, and per-app formatting", async () => {
    const { onSave } = setup()
    await openTab("Dictation")

    await userEvent.click(
      await screen.findByRole("combobox", { name: "Activation" })
    )
    await userEvent.click(
      await screen.findByRole("option", { name: "Hold to talk" })
    )
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({ dictationActivation: "hold" })
      )
    )

    await userEvent.click(
      await screen.findByRole("combobox", { name: "Output" })
    )
    await userEvent.click(
      await screen.findByRole("option", { name: "Save as note" })
    )
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({ dictationOutput: "note" })
      )
    )

    await userEvent.click(
      await screen.findByRole("button", { name: "Add output step" })
    )
    await userEvent.type(
      await screen.findByLabelText("App name or bundle id"),
      "Slack"
    )
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({
          dictationAppFormats: [{ app: "Slack", style: "sentence" }],
        })
      )
    )
    expect(await screen.findByText(/Starts 3/)).toBeInTheDocument()
  })

  it("enables private chat in settings", async () => {
    const { onSave } = setup()
    await openTab("General")
    await userEvent.click(
      await screen.findByRole("switch", { name: "Private chat" })
    )
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({ chatPrivateMode: true })
      )
    )
  })

  it("has no detectable accessibility violations on key tabs", async () => {
    setup()
    await screen.findByRole("tabpanel")
    await expectNoA11yViolations()
    await openTab("Dictation")
    await screen.findByText("Voice snippets")
    await expectNoA11yViolations()
    await openTab("Appearance")
    await screen.findByText("High contrast")
    await expectNoA11yViolations()
  })
})
