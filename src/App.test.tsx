import { render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import { App } from "@/App"

describe("App", () => {
  it("explains that a plain browser needs the desktop app", () => {
    // setup.ts installs a no-op Tauri bridge; a real browser has none.
    const scope = window as unknown as { __TAURI_INTERNALS__?: unknown }
    const bridge = scope.__TAURI_INTERNALS__
    delete scope.__TAURI_INTERNALS__

    try {
      render(<App />)

      expect(
        screen.getByRole("heading", {
          name: "This screen needs the desktop app",
        })
      ).toBeInTheDocument()
      expect(screen.getByText("bun tauri dev")).toBeInTheDocument()
      expect(screen.queryByRole("button", { name: "Meetings" })).toBeNull()
    } finally {
      scope.__TAURI_INTERNALS__ = bridge
    }
  })
})
