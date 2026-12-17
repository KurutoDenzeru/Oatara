/** Platform-aware display label for the primary shortcut modifier. */
export function primaryModifier(): string {
  const platform = typeof navigator === "undefined" ? "" : navigator.platform
  const mac = platform === "" || /mac|iphone|ipad/i.test(platform)
  return mac ? "⌘" : "Ctrl"
}

/** Platform-aware shortcut label, for example `⌘N` or `Ctrl+N`. */
export function displayShortcut(key: string): string {
  const mod = primaryModifier()
  return mod === "⌘" ? `${mod}${key}` : `${mod}+${key}`
}

/** Display keys for a stored accelerator string, platform-aware. */
export function shortcutKeys(shortcut: string): string[] {
  const mac =
    typeof navigator !== "undefined" &&
    /mac|iphone|ipad/i.test(navigator.platform)
  return shortcut
    .split("+")
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const key = part.toLowerCase()
      if (key === "cmdorctrl" || key === "cmd" || key === "command") {
        return mac ? "⌘" : "Ctrl"
      }
      if (key === "ctrl" || key === "control") {
        return mac ? "⌃" : "Ctrl"
      }
      if (key === "shift") {
        return mac ? "⇧" : "Shift"
      }
      if (key === "alt" || key === "option") {
        return mac ? "⌥" : "Alt"
      }
      if (key === "escape" || key === "esc") {
        return "Esc"
      }
      if (key === "space") {
        return "Space"
      }
      return part.length === 1 ? part.toUpperCase() : part
    })
}
