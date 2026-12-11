import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"

import { ShortcutsDialog } from "@/components/shortcuts-dialog"

describe("ShortcutsDialog", () => {
  it("lists the general and recording keys", () => {
    render(<ShortcutsDialog open onOpenChange={() => {}} />)

    expect(screen.getByText("Command palette")).toBeInTheDocument()
    expect(screen.getByText("Go to Settings")).toBeInTheDocument()
    expect(screen.getByText("Stop recording")).toBeInTheDocument()
    expect(screen.getByText("Focus search")).toBeInTheDocument()
    expect(screen.getAllByText("⌘").length).toBeGreaterThan(0)
  })

  it("closes through the close button", async () => {
    const onOpenChange = vi.fn()
    render(<ShortcutsDialog open onOpenChange={onOpenChange} />)

    await userEvent.click(screen.getByRole("button", { name: "Close" }))
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })
})
