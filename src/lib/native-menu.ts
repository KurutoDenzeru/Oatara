/**
 * The webview paints its own context menu on right click: Reload, Inspect
 * Element, and a few WebKit items. The app draws its own menus, so the
 * leftover items only confuse. Text fields keep the native menu, because
 * paste, spelling, and Look Up live there.
 */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false
  }
  if (target.isContentEditable) {
    return true
  }
  return Boolean(target.closest('input, textarea, [contenteditable="true"]'))
}

/**
 * Swallow the webview's default context menu everywhere except editable text.
 * Returns a cleanup function.
 */
export function suppressWebviewMenu(root: Document = document): () => void {
  const handler = (event: Event) => {
    if (!isEditableTarget(event.target)) {
      event.preventDefault()
    }
  }
  root.addEventListener("contextmenu", handler)
  return () => root.removeEventListener("contextmenu", handler)
}
