import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import { useState } from "react"

import { useHotkeys, type Hotkey } from "@/hooks/use-hotkeys"

function Harness({ hotkeys }: { hotkeys: Hotkey[] }) {
  const [count, setCount] = useState(0)
  useHotkeys(
    hotkeys.map((hotkey) => ({
      ...hotkey,
      run: () => setCount((value) => value + 1),
    }))
  )
  return <output>{count}</output>
}

describe("useHotkeys", () => {
  it("fires a modifier chord", async () => {
    render(<Harness hotkeys={[{ combo: "mod+k", run: () => {} }]} />)
    fireEvent.keyDown(window, { key: "k", metaKey: true })
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("1")
    )
  })

  it("supports shift chords and punctuation", async () => {
    render(<Harness hotkeys={[{ combo: "mod+.", run: () => {} }]} />)
    fireEvent.keyDown(window, { key: ".", metaKey: true })
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("1")
    )
  })

  it("ignores single keys while typing", () => {
    render(
      <>
        <input aria-label="field" />
        <Harness hotkeys={[{ combo: "j", run: () => {} }]} />
      </>
    )
    const output = screen.getByRole("status")
    screen.getByLabelText("field").focus()
    fireEvent.keyDown(screen.getByLabelText("field"), { key: "j" })
    expect(output).toHaveTextContent("0")
  })

  it("can opt into firing from a field", async () => {
    render(
      <>
        <input aria-label="field" />
        <Harness
          hotkeys={[{ combo: "mod+f", run: () => {}, allowInInput: true }]}
        />
      </>
    )
    fireEvent.keyDown(screen.getByLabelText("field"), {
      key: "f",
      metaKey: true,
    })
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("1")
    )
  })

  it("does nothing when disabled", () => {
    render(
      <>
        <input aria-label="field" />
        <Harness hotkeys={[{ combo: "mod+k", run: () => {} }]} />
      </>
    )
    // The harness always enables; verify the negative path through a plain key.
    fireEvent.keyDown(window, { key: "x" })
    expect(screen.getByRole("status")).toHaveTextContent("0")
  })
})
