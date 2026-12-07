import { listen } from "@tauri-apps/api/event"

import { api, type ContextMenuEntry } from "./api"
import { isDesktopShell } from "./runtime"

/**
 * Right click on macOS and Windows opens a real NSMenu or Win32 menu built in
 * Rust. The pick arrives on `ctxmenu-picked` as "request|id"; the invoke
 * resolves when the menu closes, so a dismissal resolves null.
 *
 * Linux keeps the DOM menu: the GTK popup path exists but is untested here.
 */
const pending = new Map<string, (id: string | null) => void>()
let sequence = 0
let listening: Promise<() => void> | null = null

function ensureListener(): Promise<() => void> {
  listening ??= listen<string>("ctxmenu-picked", (event) => {
    const cut = event.payload.indexOf("|")
    if (cut < 0) {
      return
    }
    const request = event.payload.slice(0, cut)
    const resolve = pending.get(request)
    if (resolve) {
      pending.delete(request)
      resolve(event.payload.slice(cut + 1))
    }
  })
  return listening
}

/** True when the shell can show native menus instead of the DOM ones. */
export function nativeMenusSupported(): boolean {
  if (!isDesktopShell()) {
    return false
  }
  return /Macintosh|Windows/.test(navigator.userAgent)
}

/**
 * Open the native menu and resolve with the picked entry id, or null when the
 * menu closed without a pick or failed to open.
 */
export async function popupContextMenu(
  entries: ContextMenuEntry[]
): Promise<string | null> {
  const request = `ctx-${++sequence}`
  await ensureListener()
  const picked = new Promise<string | null>((resolve) => {
    pending.set(request, resolve)
  })
  try {
    await api.popupContextMenu(request, entries)
  } catch {
    // The menu never opened; fall through and resolve null below.
  }
  // The pick event can still be in flight when the invoke resolves, so give
  // it one turn before declaring the menu dismissed.
  await new Promise<void>((resolve) => setTimeout(resolve, 0))
  const settle = pending.get(request)
  if (settle) {
    pending.delete(request)
    settle(null)
  }
  return picked
}
