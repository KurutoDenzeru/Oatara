import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { DictationPill } from "@/components/dictation-pill"
import type { DictationEvent, DictationStatus } from "@/lib/types"

const mockState = vi.hoisted(() => ({
  current: {
    status: null as DictationStatus | null,
    active: false,
    mode: "system" as "in_app" | "system" | null,
    partial: "",
    level: 0,
    error: null as string | null,
    warning: null as string | null,
    lastEvent: null as DictationEvent | null,
    refresh: async () => {},
    start: async () => {},
    stop: async () => ({
      text: "",
      mode: "system",
      inserted: false,
      clipboardOnly: false,
    }),
    cancel: async () => {},
  },
}))

vi.mock("@/hooks/use-dictation", () => ({
  useDictationState: () => mockState.current,
}))

function resetState() {
  mockState.current = {
    status: null,
    active: false,
    mode: "system",
    partial: "",
    level: 0,
    error: null,
    warning: null,
    lastEvent: null,
    refresh: async () => {},
    start: async () => {},
    stop: async () => ({
      text: "",
      mode: "system",
      inserted: false,
      clipboardOnly: false,
    }),
    cancel: async () => {},
  }
}

describe("DictationPill", () => {
  beforeEach(resetState)

  it("shows a capture warning while the microphone starts", () => {
    mockState.current = {
      ...mockState.current,
      active: true,
      warning: "Microphone is still starting.",
      lastEvent: { state: "listening", mode: "system" },
    }
    render(<DictationPill />)
    expect(
      screen.getByText("Microphone is still starting.")
    ).toBeInTheDocument()
  })

  it("offers stop and cancel controls while listening", async () => {
    const stop = vi.fn(async () => ({
      text: "",
      mode: "system",
      inserted: false,
      clipboardOnly: false,
    }))
    const cancel = vi.fn(async () => {})
    mockState.current = {
      ...mockState.current,
      active: true,
      stop,
      cancel,
    }
    render(<DictationPill />)
    fireEvent.click(screen.getByRole("button", { name: "Stop dictation" }))
    await waitFor(() => expect(stop).toHaveBeenCalled())
    fireEvent.click(screen.getByRole("button", { name: "Cancel dictation" }))
    await waitFor(() => expect(cancel).toHaveBeenCalled())
  })

  it("says when a failed dictation recording was saved", () => {
    mockState.current = {
      ...mockState.current,
      lastEvent: {
        state: "error",
        mode: "system",
        error: "Model failed",
        recovered: true,
      },
    }
    render(<DictationPill />)
    expect(
      screen.getByText("Model failed. Recording saved in Settings.")
    ).toBeInTheDocument()
  })
})
