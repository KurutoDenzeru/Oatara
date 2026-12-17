import { fireEvent, render, screen } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/lib/api", () => ({
  api: {
    linkPreview: vi.fn(),
    openUrl: vi.fn(async () => {}),
    saveNoteAsset: vi.fn(),
    transformText: vi.fn(),
  },
}))

import { RichNoteEditor } from "@/components/rich-note-editor"
import { api } from "@/lib/api"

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
  it("keeps its AI menu closed for a selection", () => {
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
    expect(screen.queryByRole("menu")).toBeNull()
  })

  it("opens its AI menu from the toolbar button", () => {
    render(<RichNoteEditor value="Hello world" onChange={vi.fn()} />)
    const editor = screen.getByRole("textbox")
    selectEditorText(editor)
    fireEvent.click(screen.getByRole("button", { name: "AI actions" }))
    expect(screen.getByRole("menu", { name: "AI actions" })).toBeInTheDocument()
  })

  it("stays quiet when AI actions are disabled", () => {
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

  it("shows a pointer cursor over links while the primary modifier is held", () => {
    render(
      <RichNoteEditor
        value="[Oatara](https://example.com)"
        onChange={vi.fn()}
        showToolbar={false}
      />
    )
    const editor = screen.getByRole("textbox")
    fireEvent.keyDown(window, { key: "Meta", metaKey: true })
    expect(editor).toHaveClass("link-modifier-active")
    fireEvent.keyUp(window, { key: "Meta" })
    expect(editor).not.toHaveClass("link-modifier-active")
  })

  it("edits an existing link address from the toolbar", () => {
    const onChange = vi.fn()
    render(
      <RichNoteEditor
        value="[Oatara](https://example.com)"
        onChange={onChange}
      />
    )
    const link = screen.getByRole("link", { name: "Oatara" })
    const range = document.createRange()
    range.selectNodeContents(link)
    const selection = window.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)
    const prompt = vi
      .spyOn(window, "prompt")
      .mockReturnValue("https://openai.com")
    fireEvent.click(screen.getByRole("button", { name: "Link" }))
    expect(prompt).toHaveBeenCalledWith("Link address", "https://example.com")
    expect(onChange).toHaveBeenCalledWith("[Oatara](https://openai.com)")
    prompt.mockRestore()
  })

  it("opens a link only with the primary modifier", () => {
    render(
      <RichNoteEditor
        value="[Oatara](https://example.com)"
        onChange={vi.fn()}
        showToolbar={false}
      />
    )
    const link = screen.getByRole("link", { name: "Oatara" })
    fireEvent.click(link)
    expect(api.openUrl).not.toHaveBeenCalled()
    fireEvent.click(link, { metaKey: true })
    expect(api.openUrl).toHaveBeenCalledWith("https://example.com")
  })
})
