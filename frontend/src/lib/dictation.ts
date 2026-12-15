/** Editable DOM targets that can receive dictated text. */
export function isEditableTarget(node: Element | null): node is HTMLElement {
  if (!(node instanceof HTMLElement)) {
    return false
  }
  if (node instanceof HTMLTextAreaElement || node instanceof HTMLInputElement) {
    return !node.disabled && !node.readOnly
  }
  return node.isContentEditable === true
}

/**
 * Insert text into a focused input, textarea, or contenteditable surface.
 * Returns false when the target is not editable.
 */
export function insertTextAtTarget(target: HTMLElement, text: string): boolean {
  if (!isEditableTarget(target)) {
    return false
  }
  if (
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLInputElement
  ) {
    target.focus()
    const start =
      typeof target.selectionStart === "number"
        ? target.selectionStart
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
    return true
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
    selection?.removeAllRanges()
    selection?.addRange(range)
  }
  try {
    if (document.execCommand("insertText", false, text)) {
      return true
    }
  } catch {
    // Fall through to the Range insertion below.
  }
  range.deleteContents()
  const node = document.createTextNode(text)
  range.insertNode(node)
  range.setStartAfter(node)
  range.collapse(true)
  selection?.removeAllRanges()
  selection?.addRange(range)
  target.dispatchEvent(
    new InputEvent("input", {
      bubbles: true,
      inputType: "insertText",
      data: text,
    })
  )
  return true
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
