import { fireEvent, render, screen } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/lib/api", () => ({
  api: {
    linkPreview: vi.fn(),
    saveNoteAsset: vi.fn(),
    transformText: vi.fn(),
  },
}))

import { RichNoteEditor } from "@/components/rich-note-editor"

beforeEach(() => {
  Object.defineProperty(Range.prototype, "getBoundingClientRect", {
    configurable: true,
    value: () => ({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: 0,
      bottom: 0,
      width: 0,
      height: 0,
      toJSON: () => ({}),
    }),
  })
})

function selectEditorText(editor: HTMLElement) {
  const range = document.createRange()
  range.selectNodeContents(editor)
  const selection = window.getSelection()
  selection?.removeAllRanges()
  selection?.addRange(range)
}

describe("RichNoteEditor selection actions", () => {
  it("opens its AI menu for a selection by default", () => {
    render(
      <RichNoteEditor
        value="Hello world"
        onChange={vi.fn()}
        showToolbar={false}
      />
    )
    const editor = screen.getByRole("textbox")
    selectEditorText(editor)
    fireEvent.mouseUp(editor)
    expect(screen.getByRole("menu", { name: "AI actions" })).toBeInTheDocument()
  })

  it("stays quiet when another surface owns the selection popover", () => {
    render(
      <RichNoteEditor
        value="Hello world"
        onChange={vi.fn()}
        showToolbar={false}
        enableAiActions={false}
      />
    )
    const editor = screen.getByRole("textbox")
    selectEditorText(editor)
    fireEvent.mouseUp(editor)
    expect(screen.queryByRole("menu")).toBeNull()
  })
})
