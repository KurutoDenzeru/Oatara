import { render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import { Highlight } from "@/components/highlight"

describe("Highlight", () => {
  it("marks every query term case-insensitively", () => {
    render(
      <Highlight text="Quarterly Budget review" query="budget quarterly" />
    )
    const marks = screen.getAllByText(/quarterly|budget/i)
    expect(marks).toHaveLength(2)
    for (const mark of marks) {
      expect(mark.tagName).toBe("MARK")
    }
  })

  it("escapes regular expression characters in the query", () => {
    render(<Highlight text="The c++ path" query="c++" />)
    const mark = screen.getByText("c++")
    expect(mark.tagName).toBe("MARK")
  })

  it("renders plain text when the query is empty", () => {
    render(<Highlight text="Plain title" query="  " />)
    expect(screen.getByText("Plain title").tagName).not.toBe("MARK")
    expect(document.querySelector("mark")).toBeNull()
  })
})
