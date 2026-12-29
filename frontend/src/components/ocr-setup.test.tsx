import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { OcrSetup } from "@/components/ocr-setup"
import type { OcrModelStatus } from "@/lib/types"

const mocks = vi.hoisted(() => ({
  ocrCatalog: vi.fn(),
  refreshOcrCatalog: vi.fn(),
  downloadOcrModel: vi.fn(async () => {}),
  pauseOcrDownload: vi.fn(async () => {}),
  cancelOcrDownload: vi.fn(async () => {}),
  removeOcrModel: vi.fn(async () => {}),
  ocrProgress: vi.fn(async () => () => {}),
}))

vi.mock("@/lib/api", () => ({
  api: {
    ocrCatalog: mocks.ocrCatalog,
    refreshOcrCatalog: mocks.refreshOcrCatalog,
    downloadOcrModel: mocks.downloadOcrModel,
    pauseOcrDownload: mocks.pauseOcrDownload,
    cancelOcrDownload: mocks.cancelOcrDownload,
    removeOcrModel: mocks.removeOcrModel,
    ocrProgress: mocks.ocrProgress,
  },
}))

function model(overrides: Partial<OcrModelStatus>): OcrModelStatus {
  return {
    generation: "v6",
    tier: "small",
    label: "PP-OCRv6 small",
    totalBytes: 31_000_000,
    recommended: false,
    installed: false,
    downloading: false,
    paused: false,
    done: 0,
    total: 0,
    ...overrides,
  }
}

describe("OcrSetup", () => {
  beforeEach(() => {
    mocks.ocrCatalog.mockResolvedValue([
      model({ tier: "tiny", label: "PP-OCRv6 tiny", totalBytes: 6_200_000 }),
      model({ recommended: true }),
      model({
        tier: "medium",
        label: "PP-OCRv6 medium",
        totalBytes: 138_000_000,
      }),
    ])
  })

  it("shows the latest generation and downloads the selected model", async () => {
    const user = userEvent.setup()
    render(<OcrSetup />)
    await screen.findByText(/PP-OCR V6 models/i)
    expect(screen.getByText("Recommended")).toBeInTheDocument()
    expect(screen.getByText("Not set up")).toBeInTheDocument()
    await user.click(
      screen.getByRole("button", { name: /Download OCR models/i })
    )
    await waitFor(() =>
      expect(mocks.downloadOcrModel).toHaveBeenCalledWith("v6", "small")
    )
  })

  it("cancels a running OCR download", async () => {
    mocks.ocrCatalog.mockResolvedValue([
      model({ recommended: true, downloading: true, done: 10, total: 31 }),
    ])
    const user = userEvent.setup()
    render(<OcrSetup />)
    await screen.findByText(/PP-OCR V6 models/i)
    await user.click(screen.getByRole("button", { name: "Cancel download" }))
    await waitFor(() =>
      expect(mocks.cancelOcrDownload).toHaveBeenCalledWith("v6:small")
    )
  })

  it("removes an installed model", async () => {
    mocks.ocrCatalog.mockResolvedValue([
      model({ recommended: true, installed: true }),
    ])
    const user = userEvent.setup()
    render(<OcrSetup />)
    await screen.findByText("Ready")
    await user.click(
      screen.getByRole("button", { name: "Remove PP-OCRv6 small" })
    )
    expect(screen.getByText("Remove PP-OCRv6 small?")).toBeInTheDocument()
    expect(mocks.removeOcrModel).not.toHaveBeenCalled()
    await user.click(screen.getByRole("button", { name: "Remove" }))
    await waitFor(() =>
      expect(mocks.removeOcrModel).toHaveBeenCalledWith("v6", "small")
    )
  })
})
