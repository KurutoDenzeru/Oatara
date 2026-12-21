import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"

import { ShareMenu } from "@/components/share-menu"

const mocks = vi.hoisted(() => ({
  meetingMarkdown: vi.fn(),
  noteMarkdown: vi.fn(),
  exportMeetingPDF: vi.fn(),
  exportNotePDF: vi.fn(),
}))

vi.mock("@/lib/api", () => ({
  api: {
    folders: vi.fn(async () => []),
    meetingMarkdown: mocks.meetingMarkdown,
    noteMarkdown: mocks.noteMarkdown,
    exportMeetingPDF: mocks.exportMeetingPDF,
    exportNotePDF: mocks.exportNotePDF,
  },
}))

function stubClipboard() {
  const writeText = vi.fn(async () => {})
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText },
    configurable: true,
  })
  return writeText
}

describe("ShareMenu", () => {
  it("copies the meeting as Markdown", async () => {
    mocks.meetingMarkdown.mockResolvedValue("# Design review\n\nWe shipped.")
    const writeText = stubClipboard()

    render(<ShareMenu target={{ kind: "meeting", id: "m1" }} />)
    await userEvent.click(
      screen.getByRole("button", { name: "More share options" })
    )
    await userEvent.click(await screen.findByText("Copy as Markdown"))

    expect(mocks.meetingMarkdown).toHaveBeenCalledWith("m1")
    expect(writeText).toHaveBeenCalledWith("# Design review\n\nWe shipped.")
  })

  it("copies Markdown from the main button without opening the menu", async () => {
    mocks.meetingMarkdown.mockResolvedValue("# Design review\n\nWe shipped.")
    const writeText = stubClipboard()

    render(<ShareMenu target={{ kind: "meeting", id: "m1" }} />)
    await userEvent.click(screen.getByRole("button", { name: "Share" }))

    expect(writeText).toHaveBeenCalledWith("# Design review\n\nWe shipped.")
  })

  it("copies a note with the note command, not the meeting one", async () => {
    mocks.noteMarkdown.mockResolvedValue("# Pricing idea\n\nTie it to hours.")
    const writeText = stubClipboard()

    render(<ShareMenu target={{ kind: "note", id: "n1" }} />)
    await userEvent.click(
      screen.getByRole("button", { name: "More share options" })
    )
    await userEvent.click(await screen.findByText("Copy as Markdown"))

    expect(mocks.noteMarkdown).toHaveBeenCalledWith("n1")
    expect(mocks.meetingMarkdown).not.toHaveBeenCalled()
    expect(writeText).toHaveBeenCalledWith("# Pricing idea\n\nTie it to hours.")
  })

  it("exports PDF from the share menu", async () => {
    mocks.exportMeetingPDF.mockResolvedValue("/tmp/design.pdf")
    render(<ShareMenu target={{ kind: "meeting", id: "m1" }} />)
    await userEvent.click(
      screen.getByRole("button", { name: "More share options" })
    )
    await userEvent.click(await screen.findByText("Export PDF"))
    expect(mocks.exportMeetingPDF).toHaveBeenCalledWith("m1")
  })
})
