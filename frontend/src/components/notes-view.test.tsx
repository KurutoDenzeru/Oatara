import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { NotesView } from "@/components/notes-view"
import { TooltipProvider } from "@/components/ui/tooltip"
import type { Note } from "@/lib/types"

const mocks = vi.hoisted(() => ({
  listNotes: vi.fn(),
  saveNote: vi.fn(),
  deleteNote: vi.fn(),
  pinNote: vi.fn(),
}))

vi.mock("@/lib/api", () => ({
  api: {
    folders: vi.fn(async () => []),
    listNotes: mocks.listNotes,
    saveNote: mocks.saveNote,
    deleteNote: mocks.deleteNote,
    pinNote: mocks.pinNote,
    renameNote: vi.fn(async () => undefined),
    setNoteFolder: vi.fn(async () => undefined),
    noteMarkdown: vi.fn(async () => "# Note"),
  },
}))

const NOTE: Note = {
  id: "n1",
  title: "Pricing idea",
  body: "Tie the pro plan to meeting hours.",
  createdAt: "2026-12-01T10:00:00Z",
  updatedAt: "2026-12-01T10:00:00Z",
  pinned: false,
  folderId: null,
}

const renderView = () =>
  render(
    <TooltipProvider>
      <NotesView />
    </TooltipProvider>
  )

describe("NotesView", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.listNotes.mockResolvedValue([NOTE])
    mocks.saveNote.mockImplementation(async (note: Note) => note)
    mocks.deleteNote.mockResolvedValue(undefined)
    mocks.pinNote.mockResolvedValue(undefined)
  })

  it("shows the first note in the editor", async () => {
    renderView()
    expect(await screen.findByDisplayValue("Pricing idea")).toBeInTheDocument()
    expect(
      await screen.findByRole("textbox", { name: "Write anything." })
    ).toHaveTextContent("Tie the pro plan to meeting hours.")
  })

  it("saves edits when the title loses focus", async () => {
    renderView()
    const title = await screen.findByLabelText("Title")
    await userEvent.clear(title)
    await userEvent.type(title, "Pricing decision")
    await userEvent.tab()

    await waitFor(() =>
      expect(mocks.saveNote).toHaveBeenCalledWith(
        expect.objectContaining({ id: "n1", title: "Pricing decision" })
      )
    )
  })

  it("creates a blank note", async () => {
    renderView()
    await screen.findByDisplayValue("Pricing idea")
    await userEvent.click(screen.getByRole("button", { name: "New note" }))
    await waitFor(() => expect(screen.getByLabelText("Title")).toHaveValue(""))
  })

  it("lists notes in a dialog and pins one", async () => {
    renderView()
    await screen.findByDisplayValue("Pricing idea")
    await userEvent.click(screen.getByRole("button", { name: /Notes/ }))

    const row = await screen.findByRole("button", { name: "Pricing idea" })
    expect(row).toHaveAttribute("aria-current", "true")

    await userEvent.click(screen.getByRole("button", { name: "Pin" }))
    await waitFor(() => expect(mocks.pinNote).toHaveBeenCalledWith("n1", true))
  })

  it("deletes a note after confirmation", async () => {
    renderView()
    await userEvent.click(
      await screen.findByRole("button", { name: "Delete note" })
    )
    await userEvent.click(
      await screen.findByRole("button", { name: "Delete note", hidden: false })
    )
    await waitFor(() => expect(mocks.deleteNote).toHaveBeenCalledWith("n1"))
  })
})
