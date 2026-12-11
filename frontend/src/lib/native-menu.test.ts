import { describe, expect, it, vi } from "vitest"

import {
  hasSelection,
  isEditableTarget,
  suppressWebviewMenu,
} from "@/lib/native-menu"

describe("native menu suppression", () => {
  it("treats text fields as editable", () => {
    const input = document.createElement("input")
    const area = document.createElement("textarea")
    const edit = document.createElement("div")
    edit.setAttribute("contenteditable", "true")
    document.body.append(input, area, edit)
    expect(isEditableTarget(input)).toBe(true)
    expect(isEditableTarget(area)).toBe(true)
    expect(isEditableTarget(edit)).toBe(true)
    input.remove()
    area.remove()
    edit.remove()
  })

  it("treats a button and a plain div as not editable", () => {
    const button = document.createElement("button")
    const div = document.createElement("div")
    expect(isEditableTarget(button)).toBe(false)
    expect(isEditableTarget(div)).toBe(false)
    expect(isEditableTarget(null)).toBe(false)
  })

  it("prevents the menu on chrome but keeps it in a text field", () => {
    const stop = suppressWebviewMenu()
    const div = document.createElement("div")
    const area = document.createElement("textarea")
    document.body.append(div, area)

    const chrome = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
    })
    div.dispatchEvent(chrome)
    expect(chrome.defaultPrevented).toBe(true)

    const text = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
    })
    area.dispatchEvent(text)
    expect(text.defaultPrevented).toBe(false)

    div.remove()
    area.remove()
    stop()
  })

  it("leaves the menu alone when text is selected", () => {
    const stop = suppressWebviewMenu()
    const div = document.createElement("div")
    document.body.append(div)
    const text = document.createTextNode("copy this quote")
    div.append(text)
    const range = document.createRange()
    range.selectNodeContents(text)
    const selection = window.getSelection()!
    selection.removeAllRanges()
    selection.addRange(range)
    expect(hasSelection()).toBe(true)

    const event = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
    })
    div.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(false)

    selection.removeAllRanges()
    const empty = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
    })
    div.dispatchEvent(empty)
    expect(empty.defaultPrevented).toBe(true)

    div.remove()
    stop()
  })

  it("detaches its listener", () => {
    const doc = document
    const spy = vi.spyOn(doc, "addEventListener")
    const stop = suppressWebviewMenu(doc)
    expect(spy).toHaveBeenCalledWith("contextmenu", expect.any(Function))
    stop()
    spy.mockRestore()
  })
})
