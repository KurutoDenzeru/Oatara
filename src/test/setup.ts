import "@testing-library/jest-dom/vitest"
import { cleanup } from "@testing-library/react"
import { afterEach } from "vitest"

import "@/i18n"

afterEach(() => {
  cleanup()
})

// Recharts and the theme provider both read matchMedia during render.
if (!window.matchMedia) {
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia
}

if (!globalThis.ResizeObserver) {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
}

if (!Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = () => {}
}

// Radix Select uses pointer capture; jsdom does not implement it.
if (!Element.prototype.hasPointerCapture) {
  Element.prototype.hasPointerCapture = () => false
  Element.prototype.setPointerCapture = () => {}
  Element.prototype.releasePointerCapture = () => {}
}

// jsdom has no Tauri bridge. Components that listen for events or reach the
// window get a no-op transport; a test that needs real behavior mocks it.
if (!("__TAURI_INTERNALS__" in window)) {
  Object.assign(window, {
    __TAURI_INTERNALS__: {
      invoke: async () => null,
      transformCallback: () => 0,
      convertFileSrc: (path: string) => path,
      metadata: {
        currentWindow: { label: "main" },
        currentWebview: { label: "main" },
      },
    },
    __TAURI_EVENT_PLUGIN_INTERNALS__: {
      registerListener: () => {},
      unregisterListener: () => {},
    },
  })
}
