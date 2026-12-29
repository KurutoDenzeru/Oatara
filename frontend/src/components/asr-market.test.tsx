import { act, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { AsrModelsList } from "@/components/asr-market"
import type {
  AsrMarketModel,
  AsrModelDetails,
  AsrRecommendation,
  Language,
} from "@/lib/types"

const mocks = vi.hoisted(() => ({
  asrMarket: vi.fn(),
  asrRecommendations: vi.fn(),
  asrModelDetails: vi.fn(async (): Promise<AsrModelDetails | null> => null),
  downloadedMarketModels: vi.fn(async (): Promise<string[]> => []),
  refreshAsrMarket: vi.fn(async () => []),
  cancelModelInstall: vi.fn(async () => {}),
}))

vi.mock("@/lib/api", () => ({
  api: {
    asrMarket: mocks.asrMarket,
    asrRecommendations: mocks.asrRecommendations,
    asrModelDetails: mocks.asrModelDetails,
    downloadedMarketModels: mocks.downloadedMarketModels,
    refreshAsrMarket: mocks.refreshAsrMarket,
    downloadMarketModel: vi.fn(async () => []),
    removeMarketModel: vi.fn(async () => []),
    pauseMarketDownload: vi.fn(async () => {}),
    resumeMarketDownload: vi.fn(async () => {}),
    cancelMarketDownload: vi.fn(async () => {}),
    pauseModelInstall: vi.fn(async () => {}),
    resumeModelInstall: vi.fn(async () => {}),
    cancelModelInstall: mocks.cancelModelInstall,
    openUrl: vi.fn(async () => {}),
  },
  events: {
    modelProgress: vi.fn(async () => () => {}),
    modelDone: vi.fn(async () => () => {}),
  },
}))

const HARDWARE = {
  os: "darwin",
  arch: "arm64",
  cpu: "Apple M3",
  cpuCores: 8,
  memoryTotalBytes: 16 * 1024 ** 3,
  memoryAvailableBytes: 8 * 1024 ** 3,
  gpu: "Apple M3",
  gpuAccelerated: true,
  accelerator: "Metal",
}

function marketModel(
  overrides: Partial<AsrMarketModel> & Pick<AsrMarketModel, "id" | "name">
): AsrMarketModel {
  return {
    author: overrides.id.split("/")[0],
    downloads: 1000,
    likes: 10,
    lastModified: "2026-12-01T00:00:00Z",
    createdAt: "2026-12-01T00:00:00Z",
    trendingScore: null,
    sizeBytes: 0,
    license: "apache-2.0",
    library: null,
    url: `https://huggingface.co/${overrides.id}`,
    avatarUrl: "",
    runnable: true,
    languages: ["en"],
    engine: "Transformers",
    ...overrides,
  }
}

const MODELS: AsrMarketModel[] = [
  marketModel({
    id: "nvidia/parakeet-unified-en-0.6b",
    name: "parakeet-unified-en-0.6b",
    engine: "NeMo",
    sizeBytes: 697 * 1024 * 1024,
    description: "Best all-around choice for English dictation",
    streaming: true,
    benchmarkAccuracy: { en: 3.99 },
    benchmarkSeconds: { cpu: 2.15, accelerated: 1.19 },
  }),
  marketModel({
    id: "CohereLabs/cohere-transcribe-2.0-nano",
    name: "cohere-transcribe-2.0-nano",
    sizeBytes: 503 * 1024 * 1024,
    description: "Fast, accurate dictation in 14 languages on any hardware",
    benchmarkAccuracy: { en: 4.05 },
    benchmarkSeconds: { cpu: 1.59, accelerated: 0.96 },
  }),
  marketModel({
    id: "Qwen/Qwen3-ASR-1.7B",
    name: "Qwen3-ASR-1.7B",
    sizeBytes: 2 * 1024 ** 3,
    description:
      "Top accuracy across languages. Best on Apple Silicon or a GPU",
    benchmarkAccuracy: { en: 3.23 },
    benchmarkSeconds: { cpu: 12.1, accelerated: 7.34 },
  }),
  marketModel({
    id: "acme/small-model",
    name: "small-model",
    sizeBytes: 40 * 1024 * 1024,
  }),
  marketModel({
    id: "acme/filler-model",
    name: "filler-model",
    sizeBytes: 100 * 1024 * 1024,
  }),
]

function recommendation(marketId: string, role: string): AsrRecommendation {
  return {
    kind: "market",
    marketId,
    title: marketId,
    wer: 0.04,
    speed: 30,
    benchmark: marketId,
    language: "en",
    hardware: HARDWARE,
    fits: true,
    role,
  }
}

const LANGUAGES: Language[] = [
  {
    code: "en",
    label: "English",
    nativeLabel: "English",
    family: "parakeet",
    quality: "high",
  },
]

describe("AsrModelsList", () => {
  beforeEach(() => {
    mocks.asrMarket.mockResolvedValue(MODELS)
    mocks.asrRecommendations.mockResolvedValue([
      recommendation("nvidia/parakeet-unified-en-0.6b", "recommended"),
      recommendation("CohereLabs/cohere-transcribe-2.0-nano", "fastest"),
      recommendation("Qwen/Qwen3-ASR-1.7B", "accurate"),
      recommendation("acme/small-model", "smallest"),
      recommendation("acme/filler-model", ""),
    ])
  })

  it("shows catalog descriptions, grades, sizes, and one badge per role", async () => {
    const user = userEvent.setup()
    render(
      <AsrModelsList
        families={[]}
        installing={null}
        onInstall={vi.fn()}
        language="en"
        languages={LANGUAGES}
      />
    )

    expect(
      await screen.findByText("Best all-around choice for English dictation")
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        "Fast, accurate dictation in 14 languages on any hardware"
      )
    ).toBeInTheDocument()
    expect(screen.getByText(/English: A- \(3\.99% error\)/)).toBeInTheDocument()
    expect(screen.getByText(/1\.19 s \/ 30 s/)).toBeInTheDocument()
    expect(screen.getByText(/697 MB/)).toBeInTheDocument()
    expect(screen.getAllByText("Recommended")).toHaveLength(1)
    expect(screen.getByText("Fastest")).toBeInTheDocument()
    expect(screen.getByText("Most accurate")).toBeInTheDocument()
    expect(screen.getByText("Smallest")).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: /All engines/ })
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Engine" }))
    expect(
      await screen.findByRole("button", { name: /All engines/ })
    ).toBeInTheDocument()
    await user.hover(screen.getByRole("button", { name: "Transformers" }))
    expect(
      await screen.findByText(
        /PyTorch Transformers models. Broad coverage with high memory use/
      )
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Engine info" }))
    expect(
      await screen.findByText(/Apple Silicon GPU models through mlx-audio/)
    ).toBeInTheDocument()
    expect(screen.getAllByLabelText("macOS").length).toBeGreaterThan(0)
    expect(screen.getAllByTitle("Windows").length).toBeGreaterThan(0)
    expect(screen.queryByText("OpenVINO")).not.toBeInTheDocument()
    expect(screen.queryByText("Export")).not.toBeInTheDocument()
    expect(screen.queryByText("Remote API")).not.toBeInTheDocument()
    expect(screen.queryByText("Diarization")).not.toBeInTheDocument()
  })

  it("switches the market source to ModelScope", async () => {
    const user = userEvent.setup()
    render(
      <AsrModelsList
        families={[]}
        installing={null}
        onInstall={vi.fn()}
        language="en"
        languages={LANGUAGES}
      />
    )
    expect(
      await screen.findByRole("tab", { name: "Hugging Face" })
    ).toBeInTheDocument()
    await user.click(screen.getByRole("tab", { name: "ModelScope" }))
    await waitFor(() => {
      expect(
        mocks.asrMarket.mock.calls.some(([source]) => source === "modelscope")
      ).toBe(true)
    })
  })

  it("keeps source tabs and filters visible while search is open", async () => {
    const user = userEvent.setup()
    render(
      <AsrModelsList
        families={[]}
        installing={null}
        onInstall={vi.fn()}
        language="en"
        languages={LANGUAGES}
      />
    )
    expect(
      await screen.findByRole("tab", { name: "ModelScope" })
    ).toBeInTheDocument()
    const search = screen.getByRole("button", { name: "Filter models" })
    await user.click(search)
    await waitFor(() => {
      expect(search).toHaveAttribute("aria-expanded", "true")
    })
    expect(screen.getByRole("tab", { name: "ModelScope" })).toBeInTheDocument()
    expect(
      screen.getByRole("combobox", { name: "Languages" })
    ).toBeInTheDocument()
    await user.keyboard("{Escape}")
    await waitFor(() => {
      expect(search).toHaveAttribute("aria-expanded", "false")
    })
  })

  it("shows a skeleton while switching market sources", async () => {
    const user = userEvent.setup()
    let resolveModels!: (value: AsrMarketModel[]) => void
    const pending = new Promise<AsrMarketModel[]>((resolve) => {
      resolveModels = resolve
    })
    mocks.asrMarket.mockImplementation((source) =>
      source === "modelscope" ? pending : Promise.resolve(MODELS)
    )
    render(
      <AsrModelsList
        families={[]}
        installing={null}
        onInstall={vi.fn()}
        language="en"
        languages={LANGUAGES}
      />
    )
    await screen.findByRole("tab", { name: "ModelScope" })
    await user.click(screen.getByRole("tab", { name: "ModelScope" }))
    await waitFor(() => {
      expect(document.querySelector('[aria-busy="true"]')).toBeInTheDocument()
    })
    await act(async () => {
      resolveModels(MODELS)
    })
    await waitFor(() => {
      expect(
        document.querySelector('[aria-busy="true"]')
      ).not.toBeInTheDocument()
    })
  })

  it("shows source tabs when the header is hidden", async () => {
    render(
      <AsrModelsList
        families={[]}
        installing={null}
        onInstall={vi.fn()}
        language="en"
        languages={LANGUAGES}
        hideHeader
      />
    )
    expect(
      await screen.findByRole("tab", { name: "ModelScope" })
    ).toBeInTheDocument()
  })

  it("dismisses search on an outside click", async () => {
    const user = userEvent.setup()
    render(
      <AsrModelsList
        families={[]}
        installing={null}
        onInstall={vi.fn()}
        language="en"
        languages={LANGUAGES}
      />
    )
    await screen.findByRole("tab", { name: "ModelScope" })
    const search = screen.getByRole("button", { name: "Filter models" })
    await user.click(search)
    await waitFor(() => {
      expect(search).toHaveAttribute("aria-expanded", "true")
    })
    await user.click(document.body)
    await waitFor(() => {
      expect(search).toHaveAttribute("aria-expanded", "false")
    })
  })

  it("hides engines that the current OS does not support", async () => {
    const user = userEvent.setup()
    mocks.asrMarket.mockResolvedValue([
      marketModel({
        id: "mlx-community/mlx-voice",
        name: "mlx-voice",
        engine: "MLX",
        description: "MLX test model",
        sizeBytes: 100 * 1024 * 1024,
      }),
    ])
    mocks.asrRecommendations.mockResolvedValue([
      {
        ...recommendation("mlx-community/mlx-voice", "recommended"),
        hardware: {
          ...HARDWARE,
          os: "windows",
          arch: "amd64",
          gpuAccelerated: false,
        },
      },
    ])
    render(
      <AsrModelsList
        families={[]}
        installing={null}
        onInstall={vi.fn()}
        language="en"
        languages={LANGUAGES}
      />
    )

    expect(
      await screen.findByText("No ASR models match the filter.")
    ).toBeInTheDocument()
    expect(screen.queryByText("MLX test model")).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Engine" }))
    expect(
      screen.queryByRole("button", { name: /MLX/ })
    ).not.toBeInTheDocument()
  })

  it("shows a dialog skeleton, header stats, and a collapsed model card", async () => {
    const user = userEvent.setup()
    const details: AsrModelDetails = {
      id: "nvidia/parakeet-unified-en-0.6b",
      author: "nvidia",
      name: "parakeet-unified-en-0.6b",
      pipelineTag: "automatic-speech-recognition",
      library: "nemo",
      license: "other",
      tags: [],
      languages: ["en"],
      downloads: 10,
      likes: 1,
      createdAt: null,
      lastModified: null,
      files: [],
      readme: "# Parakeet Unified\n\nREADME body text.",
    }
    let resolveDetails!: (value: AsrModelDetails) => void
    const pendingDetails = new Promise<AsrModelDetails>((resolve) => {
      resolveDetails = resolve
    })
    mocks.asrModelDetails.mockReturnValueOnce(pendingDetails)
    render(
      <AsrModelsList
        families={[]}
        installing={null}
        onInstall={vi.fn()}
        language="en"
        languages={LANGUAGES}
      />
    )

    await user.click(
      await screen.findByText("Best all-around choice for English dictation")
    )
    await waitFor(() => expect(mocks.asrModelDetails).toHaveBeenCalled())
    expect(screen.queryByText("Model card")).not.toBeInTheDocument()
    await act(async () => {
      resolveDetails(details)
    })
    expect(await screen.findByText("Model card")).toBeInTheDocument()
    expect(
      screen.queryByText(/automatic-speech-recognition/)
    ).not.toBeInTheDocument()
    expect(screen.getByText(/10 downloads/)).toBeInTheDocument()
    expect(screen.getByText(/1 likes/)).toBeInTheDocument()
    expect(screen.queryByText(/README body text/)).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: /Model card/ }))
    expect(await screen.findByText(/README body text/)).toBeInTheDocument()
  })

  it("shows percent and file size while installing a local model", async () => {
    const user = userEvent.setup()
    mocks.asrMarket.mockResolvedValueOnce([])
    mocks.asrRecommendations.mockResolvedValueOnce([])
    const family = {
      id: "cohere-transcribe-2.0-nano-int8",
      family: "cohere_nano" as const,
      label: "Cohere Transcribe 2.0 Nano",
      license: "Apache-2.0",
      installed: false,
      sizeBytes: 939 * 1024 * 1024,
      diskBytes: 0,
      languages: ["en"],
      engine: "ONNX" as const,
    }
    render(
      <AsrModelsList
        families={[family]}
        installing={{
          family: family.id,
          done: 470 * 1024 * 1024,
          total: 939 * 1024 * 1024,
          speedBps: 0,
        }}
        onInstall={vi.fn()}
        language="en"
        languages={LANGUAGES}
      />
    )

    await user.click(await screen.findByText("Cohere Transcribe 2.0 Nano"))
    expect(
      await screen.findByText(/50% · 470 MB \/ 939 MB/)
    ).toBeInTheDocument()
  })

  it("shows processing after the local download completes", async () => {
    const user = userEvent.setup()
    mocks.asrMarket.mockResolvedValueOnce([])
    mocks.asrRecommendations.mockResolvedValueOnce([])
    const family = {
      id: "cohere-transcribe-2.0-nano-int8",
      family: "cohere_nano" as const,
      label: "Cohere Transcribe 2.0 Nano",
      license: "Apache-2.0",
      installed: false,
      sizeBytes: 939 * 1024 * 1024,
      diskBytes: 0,
      languages: ["en"],
      engine: "ONNX" as const,
    }
    render(
      <AsrModelsList
        families={[family]}
        installing={{
          family: family.id,
          done: 939 * 1024 * 1024,
          total: 939 * 1024 * 1024,
          speedBps: 0,
          phase: "extract",
        }}
        onInstall={vi.fn()}
        language="en"
        languages={LANGUAGES}
      />
    )

    await user.click(await screen.findByText("Cohere Transcribe 2.0 Nano"))
    expect(await screen.findByText("Processing model…")).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Pause install" })
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Cancel download" }))
    await waitFor(() =>
      expect(mocks.cancelModelInstall).toHaveBeenCalledWith("cohere_nano")
    )
  })

  it("uses the expandable search button and drops download and like sorts", async () => {
    const user = userEvent.setup()
    render(
      <AsrModelsList
        families={[]}
        installing={null}
        onInstall={vi.fn()}
        language="en"
        languages={LANGUAGES}
      />
    )

    await screen.findByText("Best all-around choice for English dictation")
    await user.click(screen.getByRole("button", { name: "Best Match" }))
    expect(
      screen.getByRole("menuitemradio", { name: "Smallest" })
    ).toBeInTheDocument()
    expect(screen.queryByText("Most Downloads")).not.toBeInTheDocument()
    expect(screen.queryByText("Most Likes")).not.toBeInTheDocument()
    await user.keyboard("{Escape}")

    const search = screen.getByRole("button", { name: "Filter models" })
    expect(search).toBeInTheDocument()
    await user.click(search)
    const input = await screen.findByRole("textbox", {
      name: "Filter models",
    })
    await user.type(input, "cohere")
    await waitFor(() =>
      expect(
        screen.queryByText("Best all-around choice for English dictation")
      ).not.toBeInTheDocument()
    )
    expect(
      screen.getByText(
        "Fast, accurate dictation in 14 languages on any hardware"
      )
    ).toBeInTheDocument()
  })
})
