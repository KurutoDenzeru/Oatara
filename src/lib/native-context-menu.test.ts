import { beforeEach, describe, expect, it, vi } from "vitest"

import { api } from "@/lib/api"
import {
  nativeMenusSupported,
  popupContextMenu,
} from "@/lib/native-context-menu"

type Handler = (event: { payload: string }) => void
const handlers = new Map<string, Handler>()

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn((channel: string, handler: Handler) => {
    handlers.set(channel, handler)
    return Promise.resolve(() => {})
  }),
}))

vi.mock("@/lib/api", () => ({
  api: { popupContextMenu: vi.fn() },
}))

const invoke = vi.mocked(api.popupContextMenu)

type ShellWindow = Window & { __TAURI_INTERNALS__?: object }
// The flag isDesktopShell checks for; jsdom's Window type lacks it.
const shell = window as ShellWindow

function setShell(userAgent: string, tauri: boolean) {
  Object.defineProperty(window.navigator, "userAgent", {
    value: userAgent,
    configurable: true,
  })
  if (tauri) {
    shell.__TAURI_INTERNALS__ = {}
  } else {
    delete shell.__TAURI_INTERNALS__
  }
}

describe("nativeMenusSupported", () => {
  it("is off in a plain browser", () => {
    setShell("Mozilla/5.0 (Macintosh)", false)
    expect(nativeMenusSupported()).toBe(false)
  })

  it("is on for the macOS shell", () => {
    setShell("Mozilla/5.0 (Macintosh; Intel Mac OS X)", true)
    expect(nativeMenusSupported()).toBe(true)
  })

  it("is on for the Windows shell", () => {
    setShell("Mozilla/5.0 (Windows NT 10.0; Win64; x64)", true)
    expect(nativeMenusSupported()).toBe(true)
  })

  it("is off for the Linux shell", () => {
    setShell("Mozilla/5.0 (X11; Linux x86_64)", true)
    expect(nativeMenusSupported()).toBe(false)
  })
})

describe("popupContextMenu", () => {
  beforeEach(() => {
    invoke.mockReset()
    handlers.clear()
  })

  it("resolves the picked id when the native menu reports one", async () => {
    invoke.mockImplementation(async (request: string) => {
      handlers.get("ctxmenu-picked")?.({ payload: `${request}|delete` })
    })
    await expect(
      popupContextMenu([{ id: "delete", label: "Delete" }])
    ).resolves.toBe("delete")
  })

  it("resolves null when the menu closes without a pick", async () => {
    invoke.mockResolvedValue(undefined)
    await expect(
      popupContextMenu([{ id: "rename", label: "Rename" }])
    ).resolves.toBeNull()
  })

  it("resolves null when the menu fails to open", async () => {
    invoke.mockRejectedValue(new Error("no gtk window"))
    await expect(
      popupContextMenu([{ id: "rename", label: "Rename" }])
    ).resolves.toBeNull()
  })

  it("ignores picks for requests that already settled", async () => {
    invoke.mockResolvedValue(undefined)
    await expect(
      popupContextMenu([{ id: "rename", label: "Rename" }])
    ).resolves.toBeNull()
    // A late event for the same request must not throw or re-resolve.
    handlers.get("ctxmenu-picked")?.({ payload: "ctx-1|delete" })
  })
})
