import { render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import { App } from "@/App"

describe("App", () => {
  it("explains that a plain browser needs the desktop app", () => {
    render(<App />)

    expect(
      screen.getByRole("heading", { name: "This screen needs the desktop app" })
    ).toBeInTheDocument()
    expect(screen.getByText("bun tauri dev")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Meetings" })).toBeNull()
  })
})
