import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { MeetingsView } from "@/components/meetings-view"
import type { Language, MeetingListItem } from "@/lib/types"

const mocks = vi.hoisted(() => ({
  listMeetings: vi.fn(),
  stats: vi.fn(),
  deleteMeeting: vi.fn(),
}))

vi.mock("@/lib/api", () => ({
  api: {
    folders: vi.fn(async () => []),
    listMeetings: mocks.listMeetings,
    stats: mocks.stats,
    deleteMeeting: mocks.deleteMeeting,
  },
  events: {
    transcriptionProgress: vi.fn(async () => () => {}),
    modelProgress: vi.fn(async () => () => {}),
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
    code: "es",
    label: "Spanish",
    nativeLabel: "Espanol",
    family: "parakeet",
    quality: "high",
  },
]

const MEETINGS: MeetingListItem[] = [
  {
    id: "m1",
    title: "Design review",
    startedAt: "2026-03-04T09:30:00Z",
    durationMs: 1_800_000,
    language: "en",
    status: "ready",
    hasSummary: true,
    segmentCount: 12,
    preview: "We should ship the beta.",
    snippet: "",
    app: "Zoom",
  },
  {
    id: "m2",
    title: "Budget chat",
    startedAt: "2026-03-05T09:30:00Z",
    durationMs: 600_000,
    language: "es",
    status: "recorded",
    hasSummary: false,
    segmentCount: 0,
    preview: "",
    snippet: "",
    app: null,
  },
]

function setup() {
  const onOpen = vi.fn()
  const onRecord = vi.fn()
  render(
    <MeetingsView languages={LANGUAGES} onOpen={onOpen} onRecord={onRecord} />
  )
  return { onOpen, onRecord }
}

describe("MeetingsView", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.listMeetings.mockResolvedValue(MEETINGS)
    mocks.stats.mockResolvedValue({
      meetings: 2,
      totalMs: 2_400_000,
      words: 980,
      actions: 3,
      decisions: 1,
      languages: ["en", "es"],
    })
    mocks.deleteMeeting.mockResolvedValue(undefined)
  })

  it("lists meetings with language and status", async () => {
    setup()
    expect(await screen.findByText("Design review")).toBeInTheDocument()
    expect(screen.getByText("Budget chat")).toBeInTheDocument()
    expect(screen.getByText("Spanish")).toBeInTheDocument()
    expect(screen.getAllByText("Ready").length).toBeGreaterThan(0)
    expect(screen.getByText("Recorded")).toBeInTheDocument()
    expect(screen.queryByText(/2 meetings/)).not.toBeInTheDocument()
  })

  it("opens a meeting when the row is clicked", async () => {
    const { onOpen } = setup()
    await userEvent.click(await screen.findByText("Design review"))
    expect(onOpen).toHaveBeenCalledWith("m1")
  })

  it("shows one folder's meetings", async () => {
    mocks.listMeetings.mockResolvedValue(MEETINGS)
    render(
      <MeetingsView
        languages={[]}
        onOpen={() => {}}
        onRecord={() => {}}
        folderId="f1"
      />
    )

    await waitFor(() =>
      expect(mocks.listMeetings).toHaveBeenCalledWith("", "f1")
    )
  })

  it("searches titles and transcripts", async () => {
    setup()
    await screen.findByText("Design review")
    await userEvent.click(
      screen.getByRole("button", { name: "Search titles and transcripts" })
    )
    await userEvent.type(screen.getByRole("textbox"), "budget")
    await waitFor(
      () =>
        expect(mocks.listMeetings).toHaveBeenLastCalledWith(
          "budget",
          undefined
        ),
      {
        timeout: 1500,
      }
    )
  })

  it("deletes a meeting after confirmation", async () => {
    setup()
    await screen.findByText("Design review")

    const row = screen.getByText("Design review").closest("[role='listitem']")
    expect(row).not.toBeNull()
    await userEvent.click(
      within(row as HTMLElement).getByRole("button", { name: "More actions" })
    )
    await userEvent.click(
      await screen.findByRole("menuitem", { name: "Delete" })
    )

    const dialog = await screen.findByRole("alertdialog")
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Delete" })
    )

    await waitFor(() => expect(mocks.deleteMeeting).toHaveBeenCalledWith("m1"))
    expect(mocks.listMeetings).toHaveBeenCalledTimes(2)
  })

  it("shows the empty state when nothing matches", async () => {
    mocks.listMeetings.mockResolvedValue([])
    setup()
    expect(await screen.findByText("No meetings yet")).toBeInTheDocument()
  })
})
