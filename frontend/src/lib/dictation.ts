/** Editable DOM targets that can receive dictated text. */
export function isEditableTarget(node: Element | null): node is HTMLElement {
  if (!(node instanceof HTMLElement)) {
    return false
  }
  if (node instanceof HTMLTextAreaElement || node instanceof HTMLInputElement) {
    return !node.disabled && !node.readOnly
  }
  if (node.isContentEditable === true) {
    return true
  }
  const editable = node.getAttribute("contenteditable")
  return editable !== null && editable.toLowerCase() !== "false"
}

/** Where live dictation text landed so later partials can replace it in place. */
export type DictationInsertion =
  | { kind: "value"; start: number; end: number }
  | { kind: "text"; node: Text }

/**
 * Insert text into a focused input, textarea, or contenteditable surface.
 * Returns the insertion token used to replace it with later partials, or null
 * when the target is not editable.
 */
export function insertTextAtTarget(
  target: HTMLElement,
  text: string
): DictationInsertion | null {
  if (!isEditableTarget(target)) {
    return null
  }
  if (
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLInputElement
  ) {
    const valueBefore = target.value
    const caretBefore =
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement
        ? target.selectionStart
        : null
    if (document.activeElement !== target) {
      target.focus()
    }
    const start =
      typeof caretBefore === "number" && target.value === valueBefore
        ? caretBefore
        : target.value.length
    const end =
      typeof target.selectionEnd === "number" ? target.selectionEnd : start
    const next = target.value.slice(0, start) + text + target.value.slice(end)
    const proto =
      target instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set
    if (setter) {
      setter.call(target, next)
    } else {
      target.value = next
    }
    target.dispatchEvent(new Event("input", { bubbles: true }))
    try {
      target.setSelectionRange(start + text.length, start + text.length)
    } catch {
      // Input types without selection support still keep the inserted value.
    }
    return { kind: "value", start, end: start + text.length }
  }

  target.focus()
  const selection = window.getSelection()
  let range: Range | null = null
  if (selection && selection.rangeCount > 0) {
    const active = selection.getRangeAt(0)
    if (target.contains(active.commonAncestorContainer)) {
      range = active
    }
  }
  if (!range) {
    range = document.createRange()
    range.selectNodeContents(target)
    range.collapse(false)
  }
  range.deleteContents()
  const node = document.createTextNode(text)
  range.insertNode(node)
  const caret = document.createRange()
  caret.setStartAfter(node)
  caret.collapse(true)
  selection?.removeAllRanges()
  selection?.addRange(caret)
  target.dispatchEvent(
    new InputEvent("input", {
      bubbles: true,
      inputType: "insertText",
      data: text,
    })
  )
  return { kind: "text", node }
}

/**
 * Replace a previously written dictation range with the newest partial (or
 * final) text. Used to stream live partials into the field and settle them
 * with the final transcript on stop. Returns the updated insertion, or null
 * when the range is stale.
 */
export function replaceRangeAtTarget(
  target: HTMLElement,
  insertion: DictationInsertion,
  text: string
): DictationInsertion | null {
  if (!isEditableTarget(target)) {
    return null
  }
  if (
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLInputElement
  ) {
    if (insertion.kind !== "value") {
      return null
    }
    const value = target.value
    const { start, end } = insertion
    if (start < 0 || end < start || end > value.length) {
      return null
    }
    const next = value.slice(0, start) + text + value.slice(end)
    const proto =
      target instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set
    if (setter) {
      setter.call(target, next)
    } else {
      target.value = next
    }
    target.dispatchEvent(new Event("input", { bubbles: true }))
    try {
      target.setSelectionRange(start + text.length, start + text.length)
    } catch {
      // Input types without selection support still keep the inserted value.
    }
    return { kind: "value", start, end: start + text.length }
  }
  if (insertion.kind !== "text" || !target.contains(insertion.node)) {
    return null
  }
  insertion.node.data = text
  const selection = window.getSelection()
  const caret = document.createRange()
  caret.setStartAfter(insertion.node)
  caret.collapse(true)
  selection?.removeAllRanges()
  selection?.addRange(caret)
  target.dispatchEvent(
    new InputEvent("input", {
      bubbles: true,
      inputType: "insertText",
      data: text,
    })
  )
  return insertion
}

/** Match one shortcut string such as CmdOrCtrl+Shift+Space against a key event. */
export function shortcutMatches(
  shortcut: string,
  event: KeyboardEvent,
  platform: string
): boolean {
  const tokens = shortcut
    .split("+")
    .map((token) => token.trim().toLowerCase())
    .filter(Boolean)
  if (tokens.length === 0) {
    return false
  }
  const mac = platform === "darwin"
  let needCmd = false
  let needCtrl = false
  let needAlt = false
  let needShift = false
  let key = ""
  for (const token of tokens) {
    if (token === "cmdorctrl" || token === "commandorcontrol") {
      if (mac) {
        needCmd = true
      } else {
        needCtrl = true
      }
    } else if (
      token === "cmd" ||
      token === "command" ||
      token === "meta" ||
      token === "super"
    ) {
      needCmd = true
    } else if (token === "ctrl" || token === "control") {
      needCtrl = true
    } else if (token === "alt" || token === "option" || token === "opt") {
      needAlt = true
    } else if (token === "shift") {
      needShift = true
    } else {
      key = token
    }
  }
  if (!key) {
    return false
  }
  const eventKey = event.key === " " ? "space" : event.key.toLowerCase()
  const normalizedKey =
    key === "esc" ? "escape" : key === "return" ? "enter" : key
  if (eventKey !== normalizedKey) {
    return false
  }
  return (
    event.metaKey === needCmd &&
    event.ctrlKey === needCtrl &&
    event.altKey === needAlt &&
    event.shiftKey === needShift
  )
}
