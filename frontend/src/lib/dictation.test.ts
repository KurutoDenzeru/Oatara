import { describe, expect, it } from "vitest"

import {
  insertTextAtTarget,
  isEditableTarget,
  shortcutMatches,
} from "@/lib/dictation"

function keyEvent(
  key: string,
  modifiers: Partial<KeyboardEventInit> = {}
): KeyboardEvent {
  return new KeyboardEvent("keydown", { key, ...modifiers })
}

describe("shortcutMatches", () => {
  it("matches CmdOrCtrl on mac and Windows", () => {
    const space = keyEvent(" ", { metaKey: true, shiftKey: true })
    expect(shortcutMatches("CmdOrCtrl+Shift+Space", space, "darwin")).toBe(true)
    expect(shortcutMatches("CmdOrCtrl+Shift+Space", space, "windows")).toBe(
      false
    )

    const ctrlSpace = keyEvent(" ", { ctrlKey: true, shiftKey: true })
    expect(shortcutMatches("CmdOrCtrl+Shift+Space", ctrlSpace, "windows")).toBe(
      true
    )
    expect(shortcutMatches("CmdOrCtrl+Shift+Space", ctrlSpace, "darwin")).toBe(
      false
    )
  })

  it("requires the exact modifier set and key alias", () => {
    expect(
      shortcutMatches(
        "CmdOrCtrl+Shift+Space",
        keyEvent(" ", { metaKey: true, shiftKey: true, altKey: true }),
        "darwin"
      )
    ).toBe(false)
    expect(
      shortcutMatches(
        "CmdOrCtrl+Shift+Space",
        keyEvent(" ", { metaKey: true }),
        "darwin"
      )
    ).toBe(false)
    expect(
      shortcutMatches(
        "Option+Enter",
        keyEvent("Enter", { altKey: true }),
        "darwin"
      )
    ).toBe(true)
    expect(
      shortcutMatches(
        "CmdOrCtrl+Esc",
        keyEvent("Escape", { metaKey: true }),
        "darwin"
      )
    ).toBe(true)
  })
})

describe("editable target helpers", () => {
  it("accepts enabled inputs and rejects disabled or read-only ones", () => {
    const input = document.createElement("input")
    expect(isEditableTarget(input)).toBe(true)
    input.disabled = true
    expect(isEditableTarget(input)).toBe(false)

    const area = document.createElement("textarea")
    area.readOnly = true
    expect(isEditableTarget(area)).toBe(false)
    expect(isEditableTarget(document.createElement("div"))).toBe(false)
    expect(isEditableTarget(null)).toBe(false)
  })

  it("replaces the selected range and emits input", () => {
    const input = document.createElement("input")
    input.value = "hi world"
    input.setSelectionRange(0, 2)
    let fired = 0
    input.addEventListener("input", () => {
      fired++
    })
    expect(insertTextAtTarget(input, "hello")).toBe(true)
    expect(input.value).toBe("hello world")
    expect(input.selectionStart).toBe(5)
    expect(input.selectionEnd).toBe(5)
    expect(fired).toBe(1)
  })

  it("inserts at the caret in a textarea", () => {
    const area = document.createElement("textarea")
    area.value = "hello"
    area.setSelectionRange(5, 5)
    expect(insertTextAtTarget(area, " there")).toBe(true)
    expect(area.value).toBe("hello there")
    expect(area.selectionStart).toBe(11)
  })
})
