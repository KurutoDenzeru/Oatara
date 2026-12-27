import { describe, expect, it } from "vitest"

import {
  escapeHtml,
  inlineToHtml,
  noteHtml,
  parseBlocks,
  parseModelCardBlocks,
  sanitizeHtml,
} from "./markdown"

describe("inlineToHtml", () => {
  it("leaves quotes as text, not entities", () => {
    expect(inlineToHtml('he said "hi"')).toBe('he said "hi"')
  })

  it("keeps a quote in a link URL inside the attribute", () => {
    const html = inlineToHtml('[x](https://a/"onmouseover="alert(1)//)')
    expect(html).toContain("&quot;")
    expect(html).not.toContain('onmouseover="')
  })
})

describe("parseBlocks", () => {
  it("splits headings, lists, quotes, and paragraphs", () => {
    const blocks = parseBlocks(
      "Intro line.\n\n## Key points\n\n- first\n- second\n\n> quoted\n\n1. one\n2. two"
    )
    expect(blocks.map((block) => block.kind)).toEqual([
      "paragraph",
      "heading",
      "list",
      "quote",
      "list",
    ])
    expect(blocks[2]).toEqual({
      kind: "list",
      ordered: false,
      items: ["first", "second"],
    })
    expect(blocks[4]).toEqual({
      kind: "list",
      ordered: true,
      items: ["one", "two"],
    })
  })

  it("keeps wrapped bullets inside their list", () => {
    const blocks = parseBlocks("- first line\n  continues here\n- second")
    expect(blocks[0]).toEqual({
      kind: "list",
      ordered: false,
      items: ["first line continues here", "second"],
    })
  })

  it("treats a fenced region as code, not markup", () => {
    const blocks = parseBlocks("```\n# not a heading\n```")
    expect(blocks).toEqual([{ kind: "code", text: "# not a heading" }])
  })

  it("keeps the fence language so diagrams are not plain code", () => {
    const blocks = parseBlocks("```mermaid\ngraph TD; A-->B\n```")
    expect(blocks).toEqual([
      { kind: "code", text: "graph TD; A-->B", lang: "mermaid" },
    ])
  })

  it("returns nothing for blank input", () => {
    expect(parseBlocks("   \n\n")).toEqual([])
  })

  it("reads a pipe table as one block, not stray rules", () => {
    const blocks = parseBlocks(
      "| # | Project | Boost |\n|---|:---|---:|\n| 1 | Uptime | 2.5 |\n| 2 | Lead | 3 |"
    )
    expect(blocks).toEqual([
      {
        kind: "table",
        head: ["#", "Project", "Boost"],
        rows: [
          ["1", "Uptime", "2.5"],
          ["2", "Lead", "3"],
        ],
      },
    ])
  })
})

describe("inlineToHtml", () => {
  it("formats bold, italic, code, and strike", () => {
    expect(inlineToHtml("**a** *b* `c` ~~d~~")).toBe(
      "<strong>a</strong> <em>b</em> <code>c</code> <s>d</s>"
    )
  })

  it("escapes markup the writer typed", () => {
    expect(escapeHtml("<script>alert(1)</script>")).toBe(
      "&lt;script&gt;alert(1)&lt;/script&gt;"
    )
    expect(inlineToHtml("<img src=x>")).toBe("&lt;img src=x&gt;")
  })

  it("links only http and https targets", () => {
    expect(inlineToHtml("[site](https://example.com)")).toBe(
      '<a href="https://example.com">site</a>'
    )
    expect(inlineToHtml("[bad](javascript:alert(1))")).not.toContain("<a ")
  })

  it("renders an empty link label and duplicate URL as one readable link", () => {
    expect(inlineToHtml("[](https://example.com)https://example.com")).toBe(
      '<a href="https://example.com">https://example.com</a>'
    )
    expect(
      inlineToHtml(
        "[](https://example.com)[https://example.com](https://example.com)"
      )
    ).toBe('<a href="https://example.com">https://example.com</a>')
  })
})

describe("model card html", () => {
  it("renders sanitized html badges beside markdown blocks", () => {
    const blocks = parseModelCardBlocks(
      `<div align="center"><a href="https://example.com"><img alt="Badge" src="https://img.shields.io/badge/x"></a></div>\n\n## Heading`
    )
    expect(blocks[0]).toMatchObject({ kind: "html" })
    const html = blocks[0].kind === "html" ? blocks[0].html : ""
    expect(html).toContain('<div align="center">')
    expect(html).toContain('src="https://img.shields.io/badge/x"')
    expect(html).toContain('rel="noopener noreferrer"')
    expect(blocks[1]).toEqual({ kind: "heading", level: 2, text: "Heading" })
  })

  it("drops unsafe tags, handlers, and urls", () => {
    const html = sanitizeHtml(
      `<img src="javascript:alert(1)" onerror="alert(1)"><script>alert(1)</script><a href="https://ok">ok</a>`
    )
    expect(html).not.toContain("javascript:")
    expect(html).not.toContain("onerror")
    expect(html).not.toContain("<script")
    expect(html).toContain(
      '<a href="https://ok" rel="noopener noreferrer">ok</a>'
    )
  })
})

describe("noteHtml", () => {
  it("produces a self-contained document with escaped text", () => {
    const html = noteHtml("Title", "## Head\n\n- **bold** item")
    expect(html).toContain("<!doctype html>")
    expect(html).toContain("<h3>Head</h3>")
    expect(html).toContain("<li><strong>bold</strong> item</li>")
    expect(html).toContain("<style>")
  })
})
