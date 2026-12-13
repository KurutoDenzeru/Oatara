import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { Onboarding } from "@/components/onboarding"
import type { FamilyStatus, Language, Settings } from "@/lib/types"

const mocks = vi.hoisted(() => ({
  models: vi.fn(),
  detectAgents: vi.fn(),
  permissions: vi.fn(),
  microphones: vi.fn(),
  modelProgress: vi.fn(),
  modelDone: vi.fn(),
  asrMarket: vi.fn(async () => []),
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
    refreshAsrMarket: mocks.refreshAsrMarket,
    downloadedMarketModels: mocks.downloadedMarketModels,
    downloadMarketModel: mocks.downloadMarketModel,
    removeMarketModel: mocks.removeMarketModel,
    openUrl: vi.fn(async () => {}),
    calendarStatus: vi.fn(async () => ({ state: "granted" })),
    requestCalendarAccess: vi.fn(async () => ({ state: "granted" })),
    openCalendarSettings: vi.fn(async () => {}),
    testNotification: vi.fn(async () => {}),
    requestNotificationPermission: vi.fn(async () => {}),
    openNotificationSettings: vi.fn(async () => {}),
    notificationStatus: vi.fn(async () => 0),
  },
  events: {
    modelProgress: mocks.modelProgress,
    modelDone: mocks.modelDone,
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
  onboarded: false,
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
    schedule: "manual",
  },
  recipes: [],
  calendarEnabled: true,
  calendarIds: null,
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
    await userEvent.click(screen.getByRole("button", { name: "Continue" }))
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
    mocks.microphones.mockResolvedValue(["MacBook Pro Mic"])
    mocks.modelProgress.mockResolvedValue(() => {})
    mocks.modelDone.mockResolvedValue(() => {})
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
      name: "Start using Muesli",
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
  })

  it("finishes setup from the skip control", async () => {
    const { onDone } = setup()
    await userEvent.click(screen.getByRole("button", { name: "Skip setup" }))
    expect(onDone).toHaveBeenCalledWith(
      expect.objectContaining({ onboarded: true })
    )
  })
})
