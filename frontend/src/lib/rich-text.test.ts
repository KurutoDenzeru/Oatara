import { describe, expect, it } from "vitest"

import { parseBlocks } from "./markdown"
import { htmlToMarkdown, markdownToHtml } from "./rich-text"

function element(html: string): HTMLElement {
  const host = document.createElement("div")
  host.innerHTML = html
  return host
}

describe("markdownToHtml", () => {
  it("does not let a link URL add attributes to the anchor", () => {
    const node = element(
      markdownToHtml('[x](https://a/"onmouseover="alert(1)//)')
    )
    const link = node.querySelector("a")
    expect(link?.getAttribute("href")).toContain('"onmouseover="')
    expect(link?.getAttribute("onmouseover")).toBeNull()
  })

  it("renders headings, lists, quotes, and inline marks", () => {
    const html = markdownToHtml(
      "## Key points\n\n- one **bold**\n- two\n\n> quoted\n\nPlain *soft* text"
    )
    expect(html).toContain("<h2>Key points</h2>")
    expect(html).toContain("<li>one <strong>bold</strong></li>")
    expect(html).toContain("<blockquote>quoted</blockquote>")
    expect(html).toContain("<em>soft</em>")
  })

  it("gives an empty note a caret line", () => {
    expect(markdownToHtml("")).toBe("<p><br></p>")
  })

  it("escapes markup the writer typed", () => {
    expect(markdownToHtml("<script>x</script>")).toContain(
      "&lt;script&gt;x&lt;/script&gt;"
    )
  })
})

describe("htmlToMarkdown", () => {
  it("round-trips the shapes the editor produces", () => {
    const html =
      "<h2>Title</h2><ul><li>a</li><li><strong>b</strong></li></ul>" +
      "<blockquote>q</blockquote><p>plain <em>soft</em></p>"
    const markdown = htmlToMarkdown(element(html))
    expect(markdown).toContain("## Title")
    expect(markdown).toContain("- a")
    expect(markdown).toContain("**b**")
    expect(markdown).toContain("> q")
    expect(markdown).toContain("*soft*")
  })

  it("round-trips a table without flattening or splitting rows", () => {
    const html =
      "<table><thead><tr><th>#</th><th>Project</th></tr></thead>" +
      "<tbody><tr><td>1</td><td>Uptime</td></tr>" +
      "<tr><td>2</td><td>Lead | capture</td></tr></tbody></table>"
    const markdown = htmlToMarkdown(element(html))
    // The editor must hand back a table the parser still reads as one block.
    const blocks = parseBlocks(markdown)
    expect(blocks).toHaveLength(1)
    expect(blocks[0]).toMatchObject({
      kind: "table",
      head: ["#", "Project"],
      rows: [
        ["1", "Uptime"],
        ["2", "Lead | capture"],
      ],
    })
  })

  it("keeps a mermaid fence language through an edit", () => {
    const markdown = "```mermaid\ngraph TD\nA-->B\n```"
    const html = markdownToHtml(markdown)
    expect(html).toContain('data-lang="mermaid"')
    const back = htmlToMarkdown(element(html))
    expect(back).toContain("```mermaid")
    expect(parseBlocks(back)[0]).toMatchObject({
      kind: "code",
      lang: "mermaid",
    })
  })

  it("keeps ordered list numbering", () => {
    const markdown = htmlToMarkdown(
      element("<ol><li>first</li><li>second</li></ol>")
    )
    expect(markdown).toBe("1. first\n\n2. second")
  })

  it("preserves links and code", () => {
    const markdown = htmlToMarkdown(
      element(
        '<p><a href="https://example.com">site</a> and <code>x</code></p>'
      )
    )
    expect(markdown).toContain("[site](https://example.com)")
    expect(markdown).toContain("`x`")
  })

  it("keeps an empty anchor readable with the URL as its label", () => {
    const markdown = htmlToMarkdown(
      element('<p><a href="https://example.com"></a></p>')
    )
    expect(markdown).toBe("[https://example.com](https://example.com)")
  })

  it("drops empty blocks rather than emitting blank lines", () => {
    expect(htmlToMarkdown(element("<p></p><p> </p>"))).toBe("")
  })

  it("survives a full round trip", () => {
    const source = "## Head\n\n- **one**\n- two\n\n> quote\n\nlast line"
    const back = htmlToMarkdown(element(markdownToHtml(source)))
    expect(back).toContain("## Head")
    expect(back).toContain("**one**")
    expect(back).toContain("> quote")
    expect(back).toContain("last line")
  })
})
