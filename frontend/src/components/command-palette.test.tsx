import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { CommandPalette } from "@/components/command-palette"

const mocks = vi.hoisted(() => ({
  listMeetings: vi.fn(),
}))

vi.mock("@/lib/api", () => ({
  api: {
    folders: vi.fn(async () => []),
    listMeetings: mocks.listMeetings,
  },
  events: {
    transcriptionProgress: vi.fn(async () => () => {}),
    modelProgress: vi.fn(async () => () => {}),
  },
}))

function setup(recordingActive = false) {
  const onNavigate = vi.fn()
  const onStopRecording = vi.fn()
  const onToggleSidebar = vi.fn()
  const onShortcuts = vi.fn()
  const onSetup = vi.fn()
  const onOpenChange = vi.fn()

  render(
    <CommandPalette
      open
      onOpenChange={onOpenChange}
      onNavigate={onNavigate}
      recordingActive={recordingActive}
      onStopRecording={onStopRecording}
      onToggleSidebar={onToggleSidebar}
      onShortcuts={onShortcuts}
      onSetup={onSetup}
    />
  )

  return {
    onNavigate,
    onStopRecording,
    onToggleSidebar,
    onShortcuts,
    onSetup,
    onOpenChange,
  }
}

describe("CommandPalette", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.listMeetings.mockResolvedValue([
      {
        id: "m1",
        title: "Design review",
        startedAt: "2026-03-04T09:30:00Z",
        durationMs: 1_800_000,
        language: "en",
        status: "ready",
        hasSummary: true,
        segmentCount: 4,
        preview: "Ship it",
        app: null,
      },
    ])
  })

  it("lists navigation and action groups", async () => {
    setup()
    expect(await screen.findByText("Go")).toBeInTheDocument()
    expect(screen.getByText("Actions")).toBeInTheDocument()
    expect(screen.getByText("Command palette")).toBeInTheDocument()
    expect(screen.getByText("Toggle sidebar")).toBeInTheDocument()
  })

  it("navigates to a section", async () => {
    const { onNavigate } = setup()
    await userEvent.click(await screen.findByText("Meetings"))
    expect(onNavigate).toHaveBeenCalledWith({ name: "meetings" })
  })

  it("opens a recent meeting", async () => {
    const { onNavigate } = setup()
    const row = await screen.findByText("Design review")
    await userEvent.click(row)
    expect(onNavigate).toHaveBeenCalledWith({ name: "meeting", id: "m1" })
  })

  it("hides stop while idle and shows it while recording", async () => {
    setup(false)
    expect(screen.queryByText("Stop recording")).toBeNull()

    const { onStopRecording } = setup(true)
    await userEvent.click(await screen.findByText("Stop recording"))
    expect(onStopRecording).toHaveBeenCalled()
  })

  it("opens the shortcuts dialog", async () => {
    const { onShortcuts } = setup()
    await userEvent.click(await screen.findByText("Keyboard shortcuts"))
    expect(onShortcuts).toHaveBeenCalled()
  })

  it("filters by the typed query", async () => {
    setup()
    await screen.findByText("Design review")

    await userEvent.type(
      screen.getByPlaceholderText("Search or run a command…"),
      "zzz"
    )
    await waitFor(() =>
      expect(screen.getByText("Nothing matches.")).toBeInTheDocument()
    )
  })
})
