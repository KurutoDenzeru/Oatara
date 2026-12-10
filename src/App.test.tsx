import { render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import { App } from "@/App"

describe("App", () => {
  it("explains that a plain browser needs the desktop app", () => {
    // setup.ts installs a no-op Wails marker; a real browser has none.
    const scope = window as unknown as { _wails?: unknown }
    const bridge = scope._wails
    delete scope._wails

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
      scope._wails = bridge
    }
  })
})
