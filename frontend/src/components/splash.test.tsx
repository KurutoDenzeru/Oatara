import { act, render } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"

import { Splash } from "@/components/splash"

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

it("holds the intro, then reports done once", () => {
  const onDone = vi.fn()
  const { container } = render(<Splash onDone={onDone} />)

  expect(container.querySelector(".splash-word")?.textContent).toBe("Muesli")
  expect(container.querySelectorAll(".splash-letter")).toHaveLength(6)
  expect(container.querySelector(".splash-caption")).toBeTruthy()
  expect(container.querySelector(".splash-grain")).toBeTruthy()

  act(() => {
    vi.advanceTimersByTime(1250)
  })
  // The fade runs before the callback, so the app is never visible mid-frame.
  expect(onDone).not.toHaveBeenCalled()

  act(() => {
    vi.advanceTimersByTime(240)
  })
  expect(onDone).toHaveBeenCalledTimes(1)
})

it("lets a keypress skip it, and only once", () => {
  const onDone = vi.fn()
  render(<Splash onDone={onDone} />)

  act(() => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "a" }))
    vi.advanceTimersByTime(240)
  })
  expect(onDone).toHaveBeenCalledTimes(1)

  act(() => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "b" }))
    vi.advanceTimersByTime(1000)
  })
  expect(onDone).toHaveBeenCalledTimes(1)
})

it("keeps its hold when the parent re-renders with a new callback", () => {
  const first = vi.fn()
  const second = vi.fn()
  const { rerender } = render(<Splash onDone={first} />)

  act(() => {
    vi.advanceTimersByTime(600)
  })
  // App re-renders whenever a startup query resolves.
  rerender(<Splash onDone={second} />)

  act(() => {
    vi.advanceTimersByTime(650)
    vi.advanceTimersByTime(240)
  })

  expect(first).not.toHaveBeenCalled()
  expect(second).toHaveBeenCalledTimes(1)
})
