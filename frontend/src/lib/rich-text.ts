/**
 * Bridge between the Markdown we store and the rich HTML the editor shows.
 *
 * Storage stays Markdown on purpose: `noteMarkdown`, the Rust HTML export, and
 * every meeting note already read that format. The editor renders HTML and
 * serializes back to Markdown on input, so nothing downstream changes.
 */

import { escapeHtml, inlineToHtml, parseBlocks } from "./markdown"

/** Markdown to HTML for the editor surface. */
export function markdownToHtml(source: string): string {
  const blocks = parseBlocks(source)
  if (blocks.length === 0) {
    return "<p><br></p>"
  }
  return blocks
    .map((block) => {
      switch (block.kind) {
        case "heading":
          return `<h${block.level}>${inlineToHtml(block.text)}</h${block.level}>`
        case "list": {
          const tag = block.ordered ? "ol" : "ul"
          const items = block.items
            .map((item) => {
              const task = /^\[([ xX])\]\s+(.*)$/.exec(item)
              if (task) {
                const checked = task[1].toLowerCase() === "x" ? " checked" : ""
                return `<li><input type="checkbox"${checked}> ${inlineToHtml(task[2])}</li>`
              }
              return `<li>${inlineToHtml(item)}</li>`
            })
            .join("")
          return `<${tag}>${items}</${tag}>`
        }
        case "quote":
          return `<blockquote>${inlineToHtml(block.text)}</blockquote>`
        case "code":
          // The fence language rides on the element; without it, editing a
          // note would turn a mermaid diagram into plain code.
          return block.lang
            ? `<pre data-lang="${escapeHtml(block.lang)}">${escapeHtml(block.text)}</pre>`
            : `<pre>${escapeHtml(block.text)}</pre>`
        case "table":
          return `<table><thead><tr>${block.head
            .map((cell) => `<th>${inlineToHtml(cell)}</th>`)
            .join("")}</tr></thead><tbody>${block.rows
            .map(
              (row) =>
                `<tr>${block.head
                  .map((_, c) => `<td>${inlineToHtml(row[c] ?? "")}</td>`)
                  .join("")}</tr>`
            )
            .join("")}</tbody></table>`
        case "rule":
          return "<hr>"
        default:
          return `<p>${inlineToHtml(block.text)}</p>`
      }
    })
    .join("")
}

/** HTML from the editor back to Markdown. */
export function htmlToMarkdown(root: HTMLElement): string {
  const lines: string[] = []

  const inline = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) {
      return node.nodeValue ?? ""
    }
    if (node.nodeType !== Node.ELEMENT_NODE) {
      return ""
    }
    const element = node as HTMLElement
    const inner = Array.from(element.childNodes).map(inline).join("")
    switch (element.tagName) {
      case "STRONG":
      case "B":
        return inner.trim() ? maskEdge(inner, "**") : inner
      case "EM":
      case "I":
        return inner.trim() ? maskEdge(inner, "*") : inner
      case "U":
        // Markdown has no underline; keep the text rather than lose it.
        return inner
      case "DEL":
      case "S":
      case "STRIKE":
        return inner.trim() ? maskEdge(inner, "~~") : inner
      case "CODE":
        return `\`${inner}\``
      case "A": {
        const href = element.getAttribute("href") ?? ""
        return href ? `[${inner.trim() ? inner : href}](${href})` : inner
      }
      case "IMG": {
        const src = element.getAttribute("src") ?? ""
        const alt = element.getAttribute("alt") ?? ""
        return src ? `![${alt}](${src})` : inner
      }
      case "BR":
        return "\n"
      default:
        return inner
    }
  }

  const walk = (parent: HTMLElement) => {
    for (const node of Array.from(parent.childNodes)) {
      if (node.nodeType === Node.TEXT_NODE) {
        const text = (node.nodeValue ?? "").trim()
        if (text) {
          lines.push(text)
        }
        continue
      }
      if (node.nodeType !== Node.ELEMENT_NODE) {
        continue
      }
      const element = node as HTMLElement
      switch (element.tagName) {
        case "H1":
          lines.push(`# ${inline(element).trim()}`)
          break
        case "H2":
          lines.push(`## ${inline(element).trim()}`)
          break
        case "H3":
        case "H4":
        case "H5":
        case "H6":
          lines.push(`### ${inline(element).trim()}`)
          break
        case "UL":
        case "OL": {
          const ordered = element.tagName === "OL"
          let index = 1
          for (const item of Array.from(element.children)) {
            if (item.tagName !== "LI") {
              continue
            }
            const box = item.querySelector(
              'input[type="checkbox"]'
            ) as HTMLInputElement | null
            const task = box ? `[${box.checked ? "x" : " "}] ` : ""
            const mark = ordered ? `${index}. ` : `- ${task}`
            lines.push(mark + inline(item).trim())
            index += 1
          }
          break
        }
        case "BLOCKQUOTE": {
          const innerLines = inline(element)
            .trim()
            .split("\n")
            .map((line) => line.trim())
            .filter(Boolean)
          lines.push(...innerLines.map((line) => `> ${line}`))
          break
        }
        case "PRE": {
          const lang = element.getAttribute("data-lang") ?? ""
          const fence = "```"
          lines.push(`${fence}${lang}`, element.textContent ?? "", fence)
          break
        }
        case "TABLE": {
          // One string per table: `htmlToMarkdown` joins lines with a blank
          // line, and a blank line ends a table when it is parsed back.
          const rows = Array.from(element.querySelectorAll("tr"))
          if (rows.length === 0) {
            break
          }
          const cellsOf = (row: Element) =>
            Array.from(row.querySelectorAll("th,td")).map((cell) =>
              inline(cell).trim().replace(/\|/g, "\\|")
            )
          const head = cellsOf(rows[0])
          const width = Math.max(head.length, 1)
          const table = [
            `| ${head.join(" | ")} |`,
            `|${Array.from({ length: width }, () => "---").join("|")}|`,
          ]
          for (const row of rows.slice(1)) {
            const cells = cellsOf(row)
            const padded = Array.from(
              { length: width },
              (_, index) => cells[index] ?? ""
            )
            table.push(`| ${padded.join(" | ")} |`)
          }
          lines.push(table.join("\n"))
          break
        }
        case "HR":
          lines.push("---")
          break
        case "DIV":
        case "P": {
          const text = inline(element).trim()
          if (text) {
            lines.push(text)
          }
          break
        }
        default: {
          const text = inline(element).trim()
          if (text) {
            lines.push(text)
          }
        }
      }
    }
  }

  walk(root)
  return lines
    .join("\n\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
}

/** Keep the marker outside the whitespace so Markdown still parses. */
function maskEdge(text: string, marker: string): string {
  const leading = text.match(/^\s*/)?.[0] ?? ""
  const trailing = text.match(/\s*$/)?.[0] ?? ""
  const core = text.slice(leading.length, text.length - trailing.length)
  return core ? `${leading}${marker}${core}${marker}${trailing}` : text
}
