import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { AnalyticsTab } from "@/components/settings-analytics"
import { TooltipProvider } from "@/components/ui/tooltip"
import type { MeetingListItem } from "@/lib/types"

const mocks = vi.hoisted(() => ({
  stats: vi.fn(),
  listMeetings: vi.fn(),
}))

vi.mock("@/lib/api", () => ({
  api: {
    stats: mocks.stats,
    listMeetings: mocks.listMeetings,
  },
}))

function meeting(
  id: string,
  daysAgo: number,
  durationMs: number,
  app: string | null
): MeetingListItem {
  return {
    id,
    title: `Meeting ${id}`,
    startedAt: new Date(Date.now() - daysAgo * 86_400_000).toISOString(),
    durationMs,
    language: "en",
    status: "ready",
    hasSummary: true,
    segmentCount: 10,
    preview: "",
    snippet: "",
    app,
  }
}

describe("AnalyticsTab", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:mock")
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {})
    const slot = document.createElement("div")
    slot.id = "titlebar-end"
    document.body.appendChild(slot)
    mocks.stats.mockResolvedValue({
      meetings: 3,
      totalMs: 5_400_000,
      words: 12_345,
      actions: 7,
      decisions: 2,
      languages: ["en"],
    })
    mocks.listMeetings.mockResolvedValue([
      meeting("m1", 1, 1_800_000, "Zoom"),
      meeting("m2", 3, 900_000, "Google Meet"),
      meeting("m3", 40, 2_700_000, null),
    ])
    Object.assign(navigator, {
      clipboard: { writeText: vi.fn(async () => {}) },
    })
  })

  it("shows period cards and platform breakdown", async () => {
    render(
      <TooltipProvider>
        <AnalyticsTab />
      </TooltipProvider>
    )

    expect(
      await screen.findByText("Your meetings, Crunched.")
    ).toBeInTheDocument()
    expect(screen.getByText("Words transcribed")).toBeInTheDocument()
    expect(screen.getByText("12,345")).toBeInTheDocument()
    expect(screen.getByText("Action items")).toBeInTheDocument()
    expect(screen.getAllByText("Zoom").length).toBeGreaterThan(0)
    expect(screen.getByText("Google Meet")).toBeInTheDocument()
    expect(screen.getByText("Meetings per week")).toBeInTheDocument()
    expect(screen.getAllByText("By weekday").length).toBeGreaterThan(0)
    expect(await screen.findByText("Oatara Crunched")).toBeInTheDocument()
    await userEvent.click(screen.getByRole("button", { name: "90d" }))
    await waitFor(async () =>
      expect(
        (await screen.findAllByText("Last 90 days")).length
      ).toBeGreaterThan(0)
    )
    expect(screen.getByText("New recording")).toBeInTheDocument()
    expect(mocks.listMeetings).toHaveBeenCalled()
    await userEvent.click(screen.getByRole("button", { name: "Share" }))
    expect(
      (await screen.findAllByText("Oatara Crunched")).length
    ).toBeGreaterThan(0)
    expect(
      screen.getByRole("button", { name: "Copy image" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Download image" })
    ).toBeInTheDocument()
  })
})
