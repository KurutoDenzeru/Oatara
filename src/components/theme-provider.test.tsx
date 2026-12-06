import { act, render } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"

import { ThemeProvider, useTheme } from "@/components/theme-provider"

function Probe() {
  const { theme } = useTheme()
  return <span data-testid="theme">{theme}</span>
}

describe("ThemeProvider", () => {
  afterEach(() => {
    localStorage.clear()
    document.documentElement.className = ""
  })

  it("follows a theme another window stored", () => {
    render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>
    )

    act(() => {
      localStorage.setItem("theme", "light")
      window.dispatchEvent(
        new StorageEvent("storage", { key: "theme", newValue: "light" })
      )
    })

    expect(document.documentElement.classList.contains("light")).toBe(true)
  })

  it("ignores another key", () => {
    localStorage.setItem("theme", "dark")
    render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>
    )

    act(() => {
      window.dispatchEvent(
        new StorageEvent("storage", { key: "accent", newValue: "light" })
      )
    })

    expect(document.documentElement.classList.contains("dark")).toBe(true)
  })
})
