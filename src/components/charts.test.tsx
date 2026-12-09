import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"

import {
  PaceChart,
  TalkTimeChart,
  TimelineStrip,
  WordsChart,
} from "@/components/charts"
import type { TalkSlice } from "@/lib/analytics"

const SLICES: TalkSlice[] = [
  { speaker: "Speaker 1", ms: 90_000, percent: 0.75, turns: 2 },
  { speaker: "Speaker 2", ms: 30_000, percent: 0.25, turns: 1 },
]

const SEGMENTS = [
  {
    index: 0,
    startMs: 0,
    endMs: 30_000,
    speaker: "Speaker 1",
    text: "First part.",
  },
  {
    index: 1,
    startMs: 30_000,
    endMs: 60_000,
    speaker: "Speaker 2",
    text: "Second part.",
  },
]

describe("TalkTimeChart", () => {
  it("renders a chart surface when there is speech", () => {
    const { container } = render(<TalkTimeChart slices={SLICES} />)
    expect(screen.queryByText("No speech detected.")).toBeNull()
    expect(container.querySelector("[data-slot='chart']")).not.toBeNull()
  })

  it("shows the empty state without speech", () => {
    render(<TalkTimeChart slices={[]} />)
    expect(screen.getByText("No speech detected.")).toBeInTheDocument()
  })
})

describe("WordsChart", () => {
  it("renders a chart surface when there are words", () => {
    const { container } = render(
      <WordsChart
        words={[
          { word: "beta", count: 3 },
          { word: "legal", count: 2 },
        ]}
      />
    )
    expect(screen.queryByText("No speech detected.")).toBeNull()
    expect(container.querySelector("[data-slot='chart']")).not.toBeNull()
  })

  it("shows the empty state without words", () => {
    render(<WordsChart words={[]} />)
    expect(screen.getByText("No speech detected.")).toBeInTheDocument()
  })
})

describe("PaceChart", () => {
  it("renders a series without crashing", () => {
    const { container } = render(
      <PaceChart
        series={[
          { minute: 0, wpm: 120 },
          { minute: 1, wpm: 90 },
        ]}
      />
    )
    expect(container.querySelector("[data-slot='chart']")).not.toBeNull()
  })
})

describe("TimelineStrip", () => {
  it("calls back with the segment of the clicked block", async () => {
    const onSelect = vi.fn()
    render(
      <TimelineStrip
        segments={SEGMENTS}
        durationMs={60_000}
        onSelect={onSelect}
      />
    )

    await userEvent.click(screen.getByRole("button", { name: "Second part." }))
    expect(onSelect).toHaveBeenCalledWith(1)
  })

  it("scales blocks against the full meeting length", () => {
    render(
      <TimelineStrip
        segments={SEGMENTS}
        durationMs={120_000}
        onSelect={vi.fn()}
      />
    )
    const block = screen.getByRole("button", { name: "First part." })
    expect(block.style.getPropertyValue("--region-size")).toBe("25%")
  })

  it("shows the empty state without segments", () => {
    render(<TimelineStrip segments={[]} durationMs={0} onSelect={vi.fn()} />)
    expect(screen.getByText("No speech detected.")).toBeInTheDocument()
  })
})
