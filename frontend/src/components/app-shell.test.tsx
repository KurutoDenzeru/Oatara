import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"

import { AppShell, type AppShellProps } from "@/components/app-shell"

function props(overrides: Partial<AppShellProps> = {}): AppShellProps {
  return {
    view: { name: "meetings" },
    onNavigate: vi.fn(),
    collapsed: false,
    onToggleSidebar: vi.fn(),
    onPalette: vi.fn(),
    recordingActive: false,
    material: false,
    children: <p>content</p>,
    ...overrides,
  }
}

describe("AppShell", () => {
  it("shows navigation and the page content", () => {
    render(<AppShell {...props()} />)

    expect(screen.getByRole("button", { name: /Meetings/ })).toBeInTheDocument()
    expect(screen.getByText("content")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Meetings" })).toHaveClass(
      "bg-sidebar-accent"
    )
    const newRecording = screen.getByRole("button", { name: /New recording/ })
    expect(newRecording.parentElement?.className).not.toContain("hidden")
  })

  it("navigates when a section is clicked", async () => {
    const onNavigate = vi.fn()
    render(<AppShell {...props({ view: { name: "record" }, onNavigate })} />)

    await userEvent.click(screen.getByRole("button", { name: "Settings" }))
    expect(onNavigate).toHaveBeenCalledWith({ name: "settings" })
  })

  it("asks the app to toggle the sidebar", async () => {
    const onToggleSidebar = vi.fn()
    render(<AppShell {...props({ onToggleSidebar })} />)

    await userEvent.click(
      screen.getByRole("button", { name: "Collapse sidebar" })
    )
    expect(onToggleSidebar).toHaveBeenCalled()
  })

  it("keeps the toggle in the sidebar", () => {
    render(<AppShell {...props()} />)

    const toggle = screen.getByRole("button", { name: "Collapse sidebar" })
    expect(toggle.closest("aside")).not.toBeNull()
    expect(toggle.closest("header")).toBeNull()
  })

  it("keeps nav names while collapsed", () => {
    render(<AppShell {...props({ collapsed: true })} />)

    expect(screen.queryByText("Private, on-device meeting notes")).toBeNull()
    expect(screen.getByRole("button", { name: "Meetings" })).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Expand sidebar" })
    ).toBeInTheDocument()
  })

  it("swaps the app nav for settings tabs in settings", () => {
    render(
      <AppShell
        {...props({
          view: { name: "settings" },
          backView: { name: "record" },
          canGoBack: true,
        })}
      />
    )

    const pill = screen.getByRole("button", { name: "Back" })
    expect(pill).toBeDefined()
    expect(pill.closest("aside")).toBeNull()
    const sidebarHome = screen
      .getAllByRole("button", { name: "Home" })
      .find((el) => el.closest("aside"))
    expect(sidebarHome?.className).toContain("hidden")
    const newRecording = screen.getByRole("button", { name: /New recording/ })
    expect(newRecording.parentElement?.className).toContain("hidden")
    expect(screen.queryByRole("button", { name: "Settings" })).toBeNull()
    expect(screen.getByRole("button", { name: "General" })).toBeInTheDocument()
    expect(screen.getByText("Workspace")).toBeInTheDocument()
    expect(screen.getByText("Intelligence")).toBeInTheDocument()
    expect(screen.getByText("Data")).toBeInTheDocument()
    expect(screen.getByText("App")).toBeInTheDocument()
  })

  it("hides the new recording button on a meeting page", () => {
    render(<AppShell {...props({ view: { name: "meeting", id: "m1" } })} />)

    const newRecording = screen.getByRole("button", { name: /New recording/ })
    expect(newRecording.parentElement?.className).toContain("hidden")
  })

  it("returns home from the collapsed brand mark", async () => {
    const onNavigate = vi.fn()
    render(<AppShell {...props({ collapsed: true, onNavigate })} />)

    await userEvent.click(screen.getByRole("button", { name: "Oatara Home" }))
    expect(onNavigate).toHaveBeenCalledWith({ name: "record" })
  })

  it("shows a tooltip on the collapsed rail", async () => {
    render(<AppShell {...props({ collapsed: true })} />)

    await userEvent.hover(screen.getByRole("button", { name: "Home" }))
    const tooltip = await screen.findByRole("tooltip")
    expect(tooltip).toHaveTextContent("Home · ⌘1")
  })

  it("opens the command palette", async () => {
    const onPalette = vi.fn()
    render(<AppShell {...props({ onPalette })} />)

    await userEvent.click(screen.getByRole("button", { name: "Search" }))
    expect(onPalette).toHaveBeenCalled()
  })

  it("keeps the macOS drag bar and inset sidebar", () => {
    render(
      <AppShell {...props({ platform: "macos", view: { name: "chat" } })} />
    )

    expect(document.querySelector("[data-wails-drag-region]")).not.toBeNull()
    expect(document.getElementById("titlebar-end")?.closest("main")).toBeNull()
    expect(document.querySelector("aside")?.className).toContain("-mt-11")
  })

  it("moves the page toolbar into the main pane on Windows", () => {
    render(
      <AppShell {...props({ platform: "windows", view: { name: "chat" } })} />
    )

    expect(document.querySelector("[data-wails-drag-region]")).toBeNull()
    expect(
      document.getElementById("titlebar-end")?.closest("main")
    ).not.toBeNull()
    expect(document.querySelector("aside")?.className).not.toContain("-mt-11")
  })

  it("skips the page toolbar on the Linux record view", () => {
    render(
      <AppShell {...props({ platform: "linux", view: { name: "record" } })} />
    )

    expect(document.querySelector("[data-wails-drag-region]")).toBeNull()
    expect(document.getElementById("titlebar-end")).toBeNull()
  })
})
