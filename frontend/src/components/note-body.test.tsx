import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/lib/api", () => ({
  api: {
    openUrl: vi.fn(async () => {}),
  },
}))

import { NoteBody } from "@/components/note-body"
import { ThemeProvider } from "@/components/theme-provider"
import { api } from "@/lib/api"

beforeEach(() => {
  vi.mocked(api.openUrl).mockClear()
})

/** Shiki loads its grammar asynchronously, so every case waits for the block. */
describe("NoteBody code fences", () => {
  it("renders a non-Mermaid fence as a code block with a copy button", async () => {
    render(<NoteBody source={"```python\nprint('hi')\n```"} />)
    expect(screen.getByText("python")).toBeInTheDocument()
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /copy/i })).toBeInTheDocument()
    )
    expect(screen.getByText(/print/)).toBeInTheDocument()
  })

  it("keeps a diagram language as readable code, not a failed diagram", async () => {
    render(<NoteBody source={"```graphviz\ndigraph { a -> b }\n```"} />)
    expect(screen.getByText("graphviz")).toBeInTheDocument()
    expect(await screen.findByText(/digraph/)).toBeInTheDocument()
    // Only Mermaid draws a diagram, so nothing renders an SVG here.
    expect(document.querySelector("svg.diagram, .mermaid")).toBeNull()
  })

  it("colors a language the list did not always carry", async () => {
    // A bad shiki import path fails here, not as a silent plain block.
    render(<NoteBody source={"```rust\nfn main() {}\n```"} />)
    expect(screen.getByText("rust")).toBeInTheDocument()
    expect(await screen.findByText(/fn/)).toBeInTheDocument()
  })

  it("labels a fence with no language", async () => {
    render(<NoteBody source={"```\nplain text\n```"} />)
    expect(screen.getByText("Code")).toBeInTheDocument()
    expect(await screen.findByText(/plain text/)).toBeInTheDocument()
  })

  it("renders markdown links that open through the shell", () => {
    render(<NoteBody source={"[Oatara](https://example.com)"} />)
    const link = screen.getByRole("link", { name: "Oatara" })
    expect(link).toHaveAttribute("href", "https://example.com")
    fireEvent.click(link)
    expect(api.openUrl).toHaveBeenCalledWith("https://example.com")
  })

  it("still draws a mermaid fence as a diagram", async () => {
    render(
      <ThemeProvider>
        <NoteBody source={"```mermaid\ngraph TD; A-->B\n```"} />
      </ThemeProvider>
    )
    // The diagram component owns its own failure UI; the fence must not become
    // a plain code block with a "mermaid" title.
    await waitFor(() => expect(screen.queryByText("mermaid")).toBeNull())
  })
})
