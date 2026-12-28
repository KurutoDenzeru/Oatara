import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"

import { TranscriptView } from "@/components/transcript-view"

const SEGMENTS = [
  {
    index: 0,
    startMs: 0,
    endMs: 4_000,
    speaker: "Speaker 1",
    text: "Empezamos con el diseno.",
  },
  {
    index: 1,
    startMs: 4_000,
    endMs: 9_000,
    speaker: "Speaker 2",
    text: "Hay que enviar el spec.",
  },
]

describe("TranscriptView", () => {
  it("shows timestamps, speakers, and text", () => {
    render(
      <TranscriptView segments={SEGMENTS} selected={0} onSelect={vi.fn()} />
    )
    expect(screen.getByText("0:00")).toBeInTheDocument()
    expect(screen.getByText("0:04")).toBeInTheDocument()
    expect(screen.getByText("Speaker 2")).toBeInTheDocument()
    expect(screen.getByText("Hay que enviar el spec.")).toBeInTheDocument()
  })

  it("reports the clicked segment", async () => {
    const onSelect = vi.fn()
    render(
      <TranscriptView segments={SEGMENTS} selected={0} onSelect={onSelect} />
    )
    await userEvent.click(
      screen.getByRole("button", { name: /Hay que enviar el spec\./ })
    )
    expect(onSelect).toHaveBeenCalledWith(1)
  })

  it("highlights the selected segment", () => {
    render(
      <TranscriptView segments={SEGMENTS} selected={1} onSelect={vi.fn()} />
    )
    const selected = screen.getByRole("button", {
      name: /Hay que enviar el spec\./,
    })
    expect(selected).toHaveClass("bg-primary/15")
  })

  it("shows the empty state", () => {
    render(<TranscriptView segments={[]} selected={0} onSelect={vi.fn()} />)
    expect(screen.getByText("No transcript yet.")).toBeInTheDocument()
  })

  it("marks every search hit", () => {
    render(
      <TranscriptView
        segments={SEGMENTS}
        selected={0}
        onSelect={vi.fn()}
        query="spec"
      />
    )
    expect(screen.getByText("spec").tagName).toBe("MARK")
  })

  it("highlights the active segment during playback", () => {
    render(
      <TranscriptView
        segments={SEGMENTS}
        selected={1}
        activeIndex={0}
        onSelect={vi.fn()}
      />
    )
    expect(
      screen.getByText("Empezamos con el diseno.").closest("button")
    ).toHaveClass("bg-primary/15")
  })

  it("streams the last live segment word by word", () => {
    render(
      <TranscriptView
        segments={SEGMENTS}
        selected={0}
        live
        onSelect={vi.fn()}
      />
    )
    expect(screen.getByText("spec.")).toHaveClass("animate-stream")
  })
})
