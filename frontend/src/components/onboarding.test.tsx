import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { Onboarding } from "@/components/onboarding"
import type { FamilyStatus, Language, Settings } from "@/lib/types"

const mocks = vi.hoisted(() => ({
  models: vi.fn(),
  detectAgents: vi.fn(),
  permissions: vi.fn(),
  calendarStatus: vi.fn(),
  microphones: vi.fn(),
  modelProgress: vi.fn(),
  modelDone: vi.fn(),
  asrMarket: vi.fn(async () => []),
  testAsr: vi.fn(),
  testAi: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  refreshAsrMarket: vi.fn(async () => []),
  downloadedMarketModels: vi.fn(async () => []),
  downloadMarketModel: vi.fn(async () => []),
  removeMarketModel: vi.fn(async () => []),
}))

vi.mock("@/lib/api", () => ({
  api: {
    folders: vi.fn(async () => []),
    models: mocks.models,
    detectAgents: mocks.detectAgents,
    permissions: mocks.permissions,
    microphones: mocks.microphones,
    asrMarket: mocks.asrMarket,
    asrRecommendation: vi.fn(async () => null),
    asrRecommendations: vi.fn(async () => []),
    asrModelDetails: vi.fn(async () => null),
    refreshAsrMarket: mocks.refreshAsrMarket,
    downloadedMarketModels: mocks.downloadedMarketModels,
    downloadMarketModel: mocks.downloadMarketModel,
    removeMarketModel: mocks.removeMarketModel,
    openUrl: vi.fn(async () => {}),
    calendarStatus: mocks.calendarStatus,
    requestCalendarAccess: vi.fn(async () => ({ state: "granted" })),
    openCalendarSettings: vi.fn(async () => {}),
    testAi: mocks.testAi,
    testAsr: mocks.testAsr,
  },
  events: {
    modelProgress: mocks.modelProgress,
    modelDone: mocks.modelDone,
  },
}))

vi.mock("sonner", () => ({
  toast: {
    success: mocks.toastSuccess,
    error: mocks.toastError,
    loading: vi.fn(() => 1),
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
  activeAgentId: "",
  thinkingEffort: "medium",
  templates: [],
  recordMic: true,
  recordSystem: true,
  micDevice: null,
  autoRecord: false,
  consentSeen: false,
  onboarded: false,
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

class FakeRecorder {
  mimeType = "audio/webm"
  private listeners = new Map<string, () => void>()
  addEventListener(type: string, listener: () => void) {
    this.listeners.set(type, listener)
  }
  start() {}
  stop() {
    this.listeners.get("stop")?.()
  }
}

class FakeAudioContext {
  async decodeAudioData() {
    return {
      sampleRate: 16000,
      getChannelData: () => new Float32Array(1600),
    }
  }
  async close() {}
}

function setup() {
  const onDone = vi.fn(async () => {})
  render(
    <Onboarding settings={SETTINGS} languages={LANGUAGES} onDone={onDone} />
  )
  return { onDone }
}

async function advance(step: number) {
  for (let index = 0; index < step; index += 1) {
    const cont = screen.getByRole("button", { name: "Continue" })
    if ((cont as HTMLButtonElement).disabled) {
      await userEvent.click(screen.getByRole("button", { name: "Test" }))
      await waitFor(
        () =>
          expect(
            screen.getByRole("button", { name: "Continue" })
          ).toBeEnabled(),
        { timeout: 8000 }
      )
    }
    await userEvent.click(cont)
  }
}

describe("Onboarding", () => {
  beforeEach(() => {
    mocks.detectAgents.mockResolvedValue([true, true])
    mocks.models.mockResolvedValue([
      {
        id: "parakeet",
        family: "parakeet",
        label: "Parakeet v3",
        license: "CC-BY-4.0",
        installed: true,
        sizeBytes: 645 * 1024 * 1024,
        diskBytes: 620 * 1024 * 1024,
        languages: ["English"],
        engine: "ONNX",
      },
    ] satisfies FamilyStatus[])
    mocks.permissions.mockResolvedValue({
      screenRecording: true,
      microphoneDevice: true,
    })
    mocks.calendarStatus.mockResolvedValue({ state: "granted" })
    mocks.microphones.mockResolvedValue(["MacBook Pro Mic"])
    mocks.modelProgress.mockResolvedValue(() => {})
    mocks.modelDone.mockResolvedValue(() => {})
    vi.stubGlobal("MediaRecorder", FakeRecorder)
    vi.stubGlobal("AudioContext", FakeAudioContext)
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: async () => ({
          getTracks: () => [{ stop: () => {} }],
        }),
      },
    })
    mocks.testAsr.mockResolvedValue("hello launch")
    mocks.testAi.mockResolvedValue("OK")
  })

  it("starts on the welcome step and advances", async () => {
    setup()
    expect(screen.getByText("Meetings, written down.")).toBeInTheDocument()

    await advance(1)
    expect(screen.getAllByText("Audio access").length).toBeGreaterThan(0)
  })

  it("keeps finish disabled until consent is given", async () => {
    const { onDone } = setup()
    await advance(5)

    const finish = screen.getByRole("button", {
      name: "Start using Oatara",
    })
    expect(finish).toBeDisabled()

    await userEvent.click(
      screen.getByRole("checkbox", {
        name: "I will ask everyone in the meeting before I record them.",
      })
    )
    expect(finish).toBeEnabled()

    await userEvent.click(finish)
    expect(onDone).toHaveBeenCalledWith(
      expect.objectContaining({ onboarded: true, consentSeen: true })
    )
  }, 15000)

  it("finishes setup after confirming the skip dialog", async () => {
    const { onDone } = setup()
    await userEvent.click(screen.getByRole("button", { name: "Skip setup" }))
    expect(onDone).not.toHaveBeenCalled()
    const dialog = await screen.findByRole("alertdialog")
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Skip setup" })
    )
    expect(onDone).toHaveBeenCalledWith(
      expect.objectContaining({ onboarded: true })
    )
  })

  it("keeps Continue disabled until an ASR model is installed", async () => {
    mocks.models.mockResolvedValue([
      {
        id: "parakeet",
        family: "parakeet",
        label: "Parakeet v3",
        license: "CC-BY-4.0",
        installed: false,
        sizeBytes: 645 * 1024 * 1024,
        diskBytes: 0,
        languages: ["English"],
        engine: "ONNX",
      },
    ] satisfies FamilyStatus[])
    setup()
    await advance(2)
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
  }, 15000)

  it("continues after an ASR model is installed and an AI provider exists", async () => {
    setup()
    await advance(2)
    expect(screen.queryByRole("button", { name: "Test" })).toBeNull()
    expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled()

    await userEvent.click(screen.getByRole("button", { name: "Continue" }))
    expect(screen.queryByRole("button", { name: "Test" })).toBeNull()
    expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled()
  }, 15000)

  it("refreshes calendar access after returning from System Settings", async () => {
    let state = "denied"
    mocks.calendarStatus.mockImplementation(async () => ({ state }))
    setup()
    await advance(4)
    expect(
      await screen.findByRole("button", { name: "Open System Settings" })
    ).toBeInTheDocument()
    state = "granted"
    window.dispatchEvent(new Event("focus"))
    expect(await screen.findByText("Calendar connected")).toBeInTheDocument()
  }, 15000)
})
