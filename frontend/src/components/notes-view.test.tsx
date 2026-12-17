import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { Toaster } from "sonner"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { NotesView } from "@/components/notes-view"
import { expectNoA11yViolations } from "@/test/a11y"
import type { Note } from "@/lib/types"

const mocks = vi.hoisted(() => ({
  listNotes: vi.fn(),
  searchNotes: vi.fn(),
  templates: vi.fn(),
  saveNote: vi.fn(),
  trashNote: vi.fn(),
  restoreNote: vi.fn(),
}))

vi.mock("@/lib/api", () => ({
  api: {
    listNotes: mocks.listNotes,
    searchNotes: mocks.searchNotes,
    templates: mocks.templates,
    saveNote: mocks.saveNote,
    trashNote: mocks.trashNote,
    restoreNote: mocks.restoreNote,
  },
}))

const NOTES: Note[] = [
  {
    id: "n1",
    title: "Design notes",
    body: "Body one",
    createdAt: "2026-03-04T09:30:00Z",
    updatedAt: "2026-03-04T09:30:00Z",
    pinned: false,
    folderId: null,
  },
  {
    id: "n2",
    title: "Launch checklist",
    body: "Body two",
    createdAt: "2026-03-05T09:30:00Z",
    updatedAt: "2026-03-05T09:30:00Z",
    pinned: false,
    folderId: null,
  },
]

function setup() {
  render(
    <>
      <NotesView />
      <Toaster />
    </>
  )
}

describe("NotesView", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.listNotes.mockResolvedValue(NOTES)
    mocks.searchNotes.mockResolvedValue(NOTES)
    mocks.templates.mockResolvedValue([])
    mocks.saveNote.mockImplementation(async (note: Note) => note)
    mocks.trashNote.mockResolvedValue(undefined)
    mocks.restoreNote.mockResolvedValue(undefined)
  })

  it("confirms deletion from the context menu and offers undo", async () => {
    setup()
    fireEvent.contextMenu(await screen.findByText("Design notes"))
    await userEvent.click(
      await screen.findByRole("menuitem", { name: "Delete note" })
    )
    expect(mocks.trashNote).not.toHaveBeenCalled()
    await userEvent.click(
      await screen.findByRole("button", { name: "Delete note" })
    )

    await waitFor(() => expect(mocks.trashNote).toHaveBeenCalledWith("n1"))
    expect(await screen.findByText("Note moved to Trash")).toBeInTheDocument()
    await userEvent.click(await screen.findByRole("button", { name: "Undo" }))
    await waitFor(() => expect(mocks.restoreNote).toHaveBeenCalledWith("n1"))
  })

  it("selects notes with checkboxes and deletes them together", async () => {
    setup()
    await screen.findByText("Design notes")

    await userEvent.click(
      screen.getByRole("checkbox", { name: "Design notes" })
    )
    expect(screen.getByText("1 selected")).toBeInTheDocument()
    await userEvent.click(screen.getByRole("button", { name: "Delete" }))
    await userEvent.click(
      await screen.findByRole("button", { name: "Delete note" })
    )

    await waitFor(() => expect(mocks.trashNote).toHaveBeenCalledWith("n1"))
    expect(await screen.findByText("Note moved to Trash")).toBeInTheDocument()
  })

  it("selects every note from the selection toast", async () => {
    setup()
    await screen.findByText("Design notes")

    await userEvent.click(
      screen.getByRole("checkbox", { name: "Design notes" })
    )
    await userEvent.click(screen.getByRole("button", { name: "Select all" }))
    expect(await screen.findByText("2 selected")).toBeInTheDocument()
  })

  it("pins a note from its context menu", async () => {
    setup()
    fireEvent.contextMenu(await screen.findByText("Design notes"))
    await userEvent.click(await screen.findByRole("menuitem", { name: "Pin" }))

    await waitFor(() =>
      expect(mocks.saveNote).toHaveBeenCalledWith(
        expect.objectContaining({ id: "n1", pinned: true })
      )
    )
  })

  it("shows a tooltip on the pin action in the selection toast", async () => {
    setup()
    await screen.findByText("Design notes")
    await userEvent.click(
      screen.getByRole("checkbox", { name: "Design notes" })
    )
    const pin = await screen.findByRole("button", { name: "Pin" })
    pin.focus()
    expect(
      await screen.findByRole("tooltip", undefined, { timeout: 3000 })
    ).toHaveTextContent("Pin")
    await userEvent.click(pin)

    await waitFor(() =>
      expect(mocks.saveNote).toHaveBeenCalledWith(
        expect.objectContaining({ id: "n1", pinned: true })
      )
    )
  })

  it("has no detectable accessibility violations", async () => {
    setup()
    await screen.findByText("Design notes")
    await expectNoA11yViolations()
  })
})
