import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useState } from "react"
import { describe, expect, it, vi } from "vitest"

import { ComposerTextarea } from "@/components/composer-textarea"

function Harness({ onSubmit }: { onSubmit: () => void }) {
  const [value, setValue] = useState("")
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        onSubmit()
      }}
    >
      <ComposerTextarea
        aria-label="Composer"
        value={value}
        onChange={(event) => setValue(event.target.value)}
      />
    </form>
  )
}

describe("ComposerTextarea", () => {
  it("grows with its content and caps at the max height", () => {
    vi.spyOn(
      HTMLTextAreaElement.prototype,
      "scrollHeight",
      "get"
    ).mockImplementation(function (this: HTMLTextAreaElement) {
      return this.value.split("\n").length * 20
    })
    const { rerender } = render(
      <ComposerTextarea value={"one\ntwo\nthree"} onChange={() => {}} />
    )
    const area = document.querySelector("textarea")!
    expect(area.style.height).toBe("60px")
    expect(area.style.overflowY).toBe("hidden")

    rerender(
      <ComposerTextarea
        value={Array.from({ length: 12 }, (_, i) => `line ${i}`).join("\n")}
        onChange={() => {}}
      />
    )
    expect(area.style.height).toBe("132px")
    expect(area.style.overflowY).toBe("auto")
    vi.restoreAllMocks()
  })

  it("submits on Enter and adds a newline on Shift+Enter", async () => {
    const onSubmit = vi.fn()
    render(<Harness onSubmit={onSubmit} />)
    const area = screen.getByLabelText("Composer") as HTMLTextAreaElement
    await userEvent.type(area, "hello{Shift>}{Enter}{/Shift}world{Enter}")
    expect(onSubmit).toHaveBeenCalledTimes(1)
    expect(area.value).toBe("hello\nworld")
  })
})
