import { useEffect, useRef } from "react"

export interface Hotkey {
  /** Chords like `mod+k`, `mod+shift+r`, `j`, `arrowdown`, `enter`. */
  combo: string
  run: () => void
  /** Fire even when a text field has focus. */
  allowInInput?: boolean
}

const MODIFIER_KEYS = new Set(["meta", "control", "alt", "shift"])

function comboOf(event: KeyboardEvent): string {
  const parts: string[] = []
  if (event.metaKey || event.ctrlKey) {
    parts.push("mod")
  }
  if (event.altKey) {
    parts.push("alt")
  }
  if (event.shiftKey) {
    parts.push("shift")
  }
  const key = event.key.toLowerCase()
  if (!MODIFIER_KEYS.has(key)) {
    parts.push(key)
  }
  return parts.join("+")
}

function isTyping(event: KeyboardEvent): boolean {
  const target = event.target
  if (!(target instanceof HTMLElement)) {
    return false
  }
  return Boolean(
    target.closest(
      "input, textarea, select, [contenteditable='true'], [role='combobox']"
    )
  )
}

/** Global keyboard map. Inputs win unless the combo opts in. */
export function useHotkeys(hotkeys: Hotkey[], enabled = true) {
  const latest = useRef(hotkeys)

  useEffect(() => {
    latest.current = hotkeys
  })

  useEffect(() => {
    if (!enabled) {
      return undefined
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) {
        return
      }
      const combo = comboOf(event)
      if (!combo) {
        return
      }
      const typing = isTyping(event)
      const match = latest.current.find(
        (hotkey) => hotkey.combo === combo && (!typing || hotkey.allowInInput)
      )
      if (!match) {
        return
      }
      event.preventDefault()
      match.run()
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [enabled])
}
