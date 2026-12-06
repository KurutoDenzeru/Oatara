import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"

import { AppShell, type AppShellProps } from "@/components/app-shell"
import type { RecordingStatus } from "@/lib/types"

const idle: RecordingStatus = {
  active: false,
  meetingId: null,
  elapsedMs: 0,
  micLevel: 0,
  systemLevel: 0,
}

function props(overrides: Partial<AppShellProps> = {}): AppShellProps {
  return {
    view: { name: "meetings" },
    onNavigate: vi.fn(),
    recording: idle,
    collapsed: false,
    onToggleSidebar: vi.fn(),
    onPalette: vi.fn(),
    onStopRecording: vi.fn(),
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

  it("keeps the toggle in the header", () => {
    render(<AppShell {...props()} />)

    const toggle = screen.getByRole("button", { name: "Collapse sidebar" })
    expect(toggle.closest("header")).not.toBeNull()
    expect(toggle.closest("aside")).toBeNull()
  })

  it("keeps nav names while collapsed", () => {
    render(<AppShell {...props({ collapsed: true })} />)

    expect(screen.queryByText("Local meeting notes")).toBeNull()
    expect(screen.getByRole("button", { name: "Meetings" })).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Expand sidebar" })
    ).toBeInTheDocument()
  })

  it("keeps settings in the sidebar footer", () => {
    render(<AppShell {...props({ view: { name: "settings" } })} />)

    const settings = screen.getByRole("button", { name: "Settings" })
    expect(settings.closest("nav")).toBeNull()
    expect(settings.closest("aside")).not.toBeNull()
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

  it("shows the live recording with a stop control", async () => {
    const onStopRecording = vi.fn()
    render(
      <AppShell
        {...props({
          recording: {
            ...idle,
            active: true,
            meetingId: "m1",
            elapsedMs: 125_000,
          },
          onStopRecording,
        })}
      />
    )

    expect(screen.getAllByText("2:05").length).toBeGreaterThan(0)
    await userEvent.click(screen.getByRole("button", { name: "Stop and save" }))
    expect(onStopRecording).toHaveBeenCalled()
  })

  it("keeps a recording dot visible while collapsed", () => {
    render(
      <AppShell
        {...props({
          collapsed: true,
          recording: {
            ...idle,
            active: true,
            meetingId: "m1",
            elapsedMs: 5_000,
          },
        })}
      />
    )

    // The rail keeps a dot, and the header keeps the time.
    expect(screen.getByLabelText("Recording")).toBeInTheDocument()
    expect(screen.getByText("0:05")).toBeInTheDocument()
  })
})
