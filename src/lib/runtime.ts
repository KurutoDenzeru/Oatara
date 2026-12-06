import { isTauri } from "@tauri-apps/api/core"

/**
 * True inside the Tauri webview, false in a plain browser or jsdom.
 *
 * The official check reads `window.isTauri`, which Tauri injects before the app
 * scripts run. The second check keeps older shells and the dev fixture working.
 */
export function isDesktopShell(): boolean {
  return isTauri() || "__TAURI_INTERNALS__" in window
}
