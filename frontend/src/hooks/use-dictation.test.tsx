import { act, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useState } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { VoiceButton } from "@/components/chat-extras"
import { RichNoteEditor } from "@/components/rich-note-editor"
import { TooltipProvider } from "@/components/ui/tooltip"
import { useDictationController } from "@/hooks/use-dictation"
import type { DictationEvent } from "@/lib/types"

const mocks = vi.hoisted(() => ({
  handlers: new Map<
    string,
    Set<(event: { payload: DictationEvent }) => void>
  >(),
  writeText: vi.fn(async () => {}),
  stopDictation: vi.fn(async () => ({
    text: "",
    mode: "in_app",
    language: "en",
    family: "parakeet",
  })),
  startDictation: vi.fn(async () => ({
    active: true,
    mode: "in_app",
    shortcut: "CmdOrCtrl+Shift+Space",
    systemEnabled: false,
  })),
  cancelDictation: vi.fn(async () => ({
    active: false,
    mode: "in_app",
    shortcut: "CmdOrCtrl+Shift+Space",
    systemEnabled: false,
  })),
  dictationStatus: vi.fn(async () => ({
    active: false,
    mode: "in_app",
    shortcut: "CmdOrCtrl+Shift+Space",
    systemEnabled: false,
  })),
}))

vi.mock("@/lib/api", () => ({
  api: {
    dictationStatus: mocks.dictationStatus,
    startDictation: mocks.startDictation,
    stopDictation: mocks.stopDictation,
    cancelDictation: mocks.cancelDictation,
  },
  events: {
    dictationEvent: async () => () => {},
  },
}))

vi.mock("@/lib/events", () => ({
  listen: async (
    eventName: string,
    handler: (event: { payload: DictationEvent }) => void
  ) => {
    const set = mocks.handlers.get(eventName) ?? new Set()
    set.add(handler)
    mocks.handlers.set(eventName, set)
    return () => {
      set.delete(handler)
    }
  },
}))

function emit(payload: DictationEvent) {
  act(() => {
    for (const handler of mocks.handlers.get("dictation:event") ?? []) {
      handler({ payload })
    }
  })
}

function Harness() {
  const [value, setValue] = useState("")
  useDictationController(null, "darwin")
  return (
    <TooltipProvider>
      <div
        contentEditable
        suppressContentEditableWarning
        aria-label="Note body"
      />
      <form>
        <input
          aria-label="Ask anything"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          placeholder="Ask anything"
        />
        <VoiceButton />
      </form>
    </TooltipProvider>
  )
}

function DualHarness() {
  useDictationController(null, "darwin")
  return (
    <TooltipProvider>
      <form>
        <input aria-label="First" />
        <VoiceButton />
      </form>
      <form>
        <input aria-label="Second" />
        <VoiceButton />
      </form>
    </TooltipProvider>
  )
}

function NotesHarness() {
  const [value, setValue] = useState("")
  useDictationController(null, "darwin")
  return (
    <RichNoteEditor
      value={value}
      onChange={setValue}
      placeholder="Write anything."
    />
  )
}

describe("useDictationController streaming", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.handlers.clear()
    document.body.innerHTML = ""
    Object.defineProperty(window.navigator, "clipboard", {
      value: { writeText: mocks.writeText },
      configurable: true,
    })
  })

  it("streams partials into the focused field and settles on final", async () => {
    render(<Harness />)
    await act(async () => {})

    const input = document.querySelector<HTMLInputElement>("input")!
    input.focus()

    emit({
      state: "partial",
      mode: "in_app",
      text: "hello there",
    })
    expect(input.value).toBe("hello there")

    emit({
      state: "partial",
      mode: "in_app",
      text: "hello there friend",
    })
    expect(input.value).toBe("hello there friend")

    emit({
      state: "final",
      mode: "in_app",
      text: "Hello there, friend.",
    })
    expect(input.value).toBe("Hello there, friend.")
  })

  it("appends around existing text", async () => {
    render(<Harness />)
    await act(async () => {})

    const input = document.querySelector<HTMLInputElement>("input")!
    input.value = "Say: "
    input.setSelectionRange(5, 5)
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )?.set
    setter?.call(input, "Say: ")
    input.dispatchEvent(new Event("input", { bubbles: true }))
    input.focus()
    input.setSelectionRange(5, 5)

    emit({
      state: "partial",
      mode: "in_app",
      text: "yes",
    })
    expect(input.value).toBe("Say: yes")

    emit({
      state: "final",
      mode: "in_app",
      text: "Yes.",
    })
    expect(input.value).toBe("Say: Yes.")
  })

  it("keeps the focused input as the target when the mic button is clicked", async () => {
    render(<Harness />)
    await act(async () => {})

    const input = screen.getByLabelText("Ask anything") as HTMLInputElement
    input.focus()
    expect(document.activeElement).toBe(input)

    await userEvent.click(
      screen.getByRole("button", { name: /dictation|voice/i })
    )
    expect(mocks.startDictation).toHaveBeenCalledWith("in_app")

    emit({ state: "starting", mode: "in_app" })
    emit({ state: "partial", mode: "in_app", text: "hello there" })
    expect(input.value).toBe("hello there")

    emit({ state: "final", mode: "in_app", text: "Hello there." })
    expect(input.value).toBe("Hello there.")
    expect(mocks.writeText).not.toHaveBeenCalled()
  })

  it("keeps the snapshotted target when focus is lost mid-session", async () => {
    render(<Harness />)
    await act(async () => {})

    const input = screen.getByLabelText("Ask anything") as HTMLInputElement
    input.focus()
    await userEvent.click(
      screen.getByRole("button", { name: /dictation|voice/i })
    )

    emit({ state: "starting", mode: "in_app" })
    input.blur()
    expect(document.activeElement).not.toBe(input)

    emit({ state: "partial", mode: "in_app", text: "hello there" })
    emit({ state: "final", mode: "in_app", text: "Hello there." })
    expect(input.value).toBe("Hello there.")
    expect(mocks.writeText).not.toHaveBeenCalled()
  })

  it("replaces live partials in a contenteditable instead of appending", async () => {
    render(<Harness />)
    await act(async () => {})

    const note = screen.getByLabelText("Note body") as HTMLElement
    note.focus()
    emit({ state: "starting", mode: "in_app" })
    emit({ state: "partial", mode: "in_app", text: "Wait, who was it" })
    emit({
      state: "partial",
      mode: "in_app",
      text: "Wait, who was the third jumper?",
    })
    emit({
      state: "final",
      mode: "in_app",
      text: "Wait, who was the third jumper?",
    })
    expect(note.textContent).toBe("Wait, who was the third jumper?")
    expect(mocks.writeText).not.toHaveBeenCalled()
  })

  it("targets the Ask input even when a note body has focus", async () => {
    render(<Harness />)
    await act(async () => {})

    const note = screen.getByLabelText("Note body") as HTMLElement
    const input = screen.getByLabelText("Ask anything") as HTMLInputElement
    note.focus()
    expect(document.activeElement).toBe(note)

    await userEvent.click(
      screen.getByRole("button", { name: /dictation|voice/i })
    )
    expect(document.activeElement).toBe(input)

    emit({ state: "starting", mode: "in_app" })
    emit({ state: "partial", mode: "in_app", text: "hello there" })
    emit({ state: "final", mode: "in_app", text: "Hello there." })
    expect(input.value).toBe("Hello there.")
    expect(note.textContent).toBe("")
    expect(mocks.writeText).not.toHaveBeenCalled()
  })

  it("shows the stop control only on the mic that started the session", async () => {
    render(<DualHarness />)
    await act(async () => {})

    const buttons = screen.getAllByRole("button", { name: "Voice input" })
    await userEvent.click(buttons[0])
    emit({ state: "starting", mode: "in_app" })

    const stop = screen.getByRole("button", { name: "Stop dictation" })
    expect(stop).toBe(buttons[0])
    const other = screen.getByRole("button", { name: "Voice input" })
    expect(other).toBe(buttons[1])
    expect(other).toBeDisabled()

    emit({ state: "stopped", mode: "in_app" })
    for (const button of screen.getAllByRole("button", {
      name: "Voice input",
    })) {
      expect(button).toBeEnabled()
    }
    expect(
      screen.queryByRole("button", { name: "Stop dictation" })
    ).not.toBeInTheDocument()
  })

  it("dictates into the note body from the Notes toolbar mic", async () => {
    render(<NotesHarness />)
    await act(async () => {})

    const mic = screen.getByRole("button", { name: "Voice input" })
    const editor = screen.getByLabelText("Write anything.")
    await userEvent.click(mic)
    expect(document.activeElement).toBe(editor)

    emit({ state: "starting", mode: "in_app" })
    emit({ state: "partial", mode: "in_app", text: "Wait, who was it" })
    emit({
      state: "partial",
      mode: "in_app",
      text: "Wait, who was the third jumper?",
    })
    emit({
      state: "final",
      mode: "in_app",
      text: "Wait, who was the third jumper?",
    })
    expect(editor.textContent).toBe("Wait, who was the third jumper?")
    expect(mocks.writeText).not.toHaveBeenCalled()
  })
})
