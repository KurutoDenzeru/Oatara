/**
 * True inside the Wails webview, false in a plain browser or jsdom.
 *
 * The Wails runtime installs `window._wails` before the app scripts run.
 */
export function isDesktopShell(): boolean {
  return typeof window !== "undefined" && "_wails" in window
}
