/**
 * Inline formatting for notes and meeting notes.
 *
 * Notes are stored as Markdown in the existing `body` column, so nothing about
 * storage changes and every export already speaks the same format. This module
 * turns that text into React nodes, which avoids `dangerouslySetInnerHTML` and
 * keeps shared HTML free of anything the writer did not type.
 */

export type Block =
  | { kind: "heading"; level: 1 | 2 | 3; text: string }
  | { kind: "list"; ordered: boolean; items: string[] }
  | { kind: "quote"; text: string }
  /** `lang` is the fence info string, so a diagram can be told from code. */
  | { kind: "code"; text: string; lang?: string }
  | { kind: "paragraph"; text: string }
  | { kind: "rule" }
  | { kind: "table"; head: string[]; rows: string[][] }

export type ModelCardBlock = Block | { kind: "html"; html: string }

/** Split a table row into trimmed cells, dropping the outer pipes. */
function tableCells(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "")
  // Split on unescaped pipes only, then undo the `\|` the writer emits.
  const cells: string[] = []
  let cell = ""
  for (let index = 0; index < trimmed.length; index += 1) {
    const char = trimmed[index]
    if (char === "\\" && trimmed[index + 1] === "|") {
      cell += "|"
      index += 1
      continue
    }
    if (char === "|") {
      cells.push(cell.trim())
      cell = ""
      continue
    }
    cell += char
  }
  cells.push(cell.trim())
  return cells
}

/** True for the `|---|:--:|` line that turns the row above into a header. */
function isTableDivider(line: string): boolean {
  const trimmed = line.trim()
  if (!trimmed.includes("-") || !trimmed.includes("|")) {
    return false
  }
  return tableCells(trimmed).every((cell) => /^:?-{1,}:?$/.test(cell))
}

/** Split Markdown into the blocks the note renderer draws. */
export function parseBlocks(source: string): Block[] {
  const lines = source.replace(/\r\n/g, "\n").split("\n")
  const blocks: Block[] = []
  let paragraph: string[] = []
  let list: { ordered: boolean; items: string[] } | null = null
  let code: string[] | null = null
  let codeLang = ""
  let pendingTable: { head: string[]; rows: string[][] } | null = null

  const flushParagraph = () => {
    if (paragraph.length > 0) {
      blocks.push({ kind: "paragraph", text: paragraph.join(" ").trim() })
      paragraph = []
    }
  }
  const flushList = () => {
    if (list) {
      blocks.push({ kind: "list", ordered: list.ordered, items: list.items })
      list = null
    }
  }

  for (const raw of lines) {
    if (code) {
      if (raw.trim().startsWith("```")) {
        blocks.push(
          codeLang
            ? { kind: "code", text: code.join("\n"), lang: codeLang }
            : { kind: "code", text: code.join("\n") }
        )
        code = null
        codeLang = ""
      } else {
        code.push(raw)
      }
      continue
    }
    const line = raw.trimEnd()
    if (line.trim().startsWith("```")) {
      flushParagraph()
      flushList()
      code = []
      codeLang = line.trim().slice(3).trim().toLowerCase()
      continue
    }
    // A table starts with a pipe row whose next line is the divider. Checked
    // before the rule test, because `|---|` also looks like a horizontal rule.
    if (pendingTable) {
      if (isTableDivider(line)) {
        continue
      }
      if (line.trim().startsWith("|")) {
        pendingTable.rows.push(tableCells(line))
        continue
      }
      blocks.push({
        kind: "table",
        head: pendingTable.head,
        rows: pendingTable.rows,
      })
      pendingTable = null
    }
    if (line.trim().startsWith("|")) {
      flushParagraph()
      flushList()
      pendingTable = { head: tableCells(line), rows: [] }
      continue
    }
    if (line.trim() === "") {
      flushParagraph()
      flushList()
      continue
    }
    const heading = /^(#{1,3})\s+(.*)$/.exec(line)
    if (heading) {
      flushParagraph()
      flushList()
      blocks.push({
        kind: "heading",
        level: heading[1].length as 1 | 2 | 3,
        text: heading[2].trim(),
      })
      continue
    }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(line.trim())) {
      flushParagraph()
      flushList()
      blocks.push({ kind: "rule" })
      continue
    }
    if (/^>\s?/.test(line)) {
      flushParagraph()
      flushList()
      blocks.push({ kind: "quote", text: line.replace(/^>\s?/, "").trim() })
      continue
    }
    const bullet = /^[-*•]\s+(.*)$/.exec(line.trim())
    const numbered = /^\d+[.)]\s+(.*)$/.exec(line.trim())
    if (bullet || numbered) {
      flushParagraph()
      const ordered = Boolean(numbered)
      const text = (bullet ?? numbered)![1].trim()
      if (!list || list.ordered !== ordered) {
        flushList()
        list = { ordered, items: [text] }
      } else {
        list.items.push(text)
      }
      continue
    }
    if (list) {
      // A wrapped bullet keeps its list membership.
      list.items[list.items.length - 1] += ` ${line.trim()}`
      continue
    }
    paragraph.push(line.trim())
  }
  if (pendingTable) {
    blocks.push({
      kind: "table",
      head: pendingTable.head,
      rows: pendingTable.rows,
    })
  }
  if (code) {
    blocks.push(
      codeLang
        ? { kind: "code", text: code.join("\n"), lang: codeLang }
        : { kind: "code", text: code.join("\n") }
    )
  }
  flushParagraph()
  flushList()
  return blocks
}

/** Escape text before it goes into a generated HTML document. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
}

const HTML_TAGS: Record<string, true> = {
  a: true,
  b: true,
  blockquote: true,
  br: true,
  code: true,
  details: true,
  div: true,
  em: true,
  h1: true,
  h2: true,
  h3: true,
  h4: true,
  h5: true,
  h6: true,
  hr: true,
  i: true,
  img: true,
  li: true,
  ol: true,
  p: true,
  pre: true,
  s: true,
  span: true,
  strong: true,
  sub: true,
  summary: true,
  sup: true,
  table: true,
  tbody: true,
  td: true,
  th: true,
  thead: true,
  tr: true,
  ul: true,
}

const HTML_VOID_TAGS: Record<string, true> = {
  br: true,
  hr: true,
  img: true,
  input: true,
  link: true,
  meta: true,
  source: true,
  wbr: true,
}

const HTML_ATTRS: Record<string, Record<string, true>> = {
  a: { href: true, title: true },
  div: { align: true },
  img: { alt: true, height: true, src: true, title: true, width: true },
  p: { align: true },
  td: { align: true, colspan: true, rowspan: true },
  th: { align: true, colspan: true, rowspan: true },
}

function safeURL(value: string): string | null {
  const trimmed = value.trim()
  if (/^https?:\/\//i.test(trimmed) || trimmed.startsWith("/note-assets/")) {
    return trimmed
  }
  return null
}

function escapeAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
}

function sanitizeNode(node: Node): string {
  if (node.nodeType === 3) {
    return escapeText(node.textContent ?? "")
  }
  if (node.nodeType !== 1) {
    return ""
  }
  const element = node as Element
  const tag = element.tagName.toLowerCase()
  if (
    tag === "script" ||
    tag === "style" ||
    tag === "iframe" ||
    tag === "object" ||
    tag === "embed" ||
    tag === "link" ||
    tag === "meta"
  ) {
    return ""
  }
  const children = Array.from(element.childNodes)
    .map((child) => sanitizeNode(child))
    .join("")
  if (!HTML_TAGS[tag]) {
    return children
  }
  const attrs: string[] = []
  const allowed = HTML_ATTRS[tag]
  for (const attr of Array.from(element.attributes)) {
    const name = attr.name.toLowerCase()
    if (!allowed?.[name]) {
      continue
    }
    let value = attr.value
    if (name === "href" || name === "src") {
      const safe = safeURL(value)
      if (!safe) {
        continue
      }
      value = safe
    }
    if (name === "align") {
      const align = value.trim().toLowerCase()
      if (align !== "left" && align !== "center" && align !== "right") {
        continue
      }
      value = align
    }
    if (
      (name === "width" ||
        name === "height" ||
        name === "colspan" ||
        name === "rowspan") &&
      !/^\d+(%|px)?$/.test(value.trim())
    ) {
      continue
    }
    attrs.push(`${name}="${escapeAttr(value)}"`)
  }
  if (tag === "img") {
    if (!attrs.some((attr) => attr.startsWith("src="))) {
      return ""
    }
    attrs.push('loading="lazy"')
    return `<img ${attrs.join(" ")}>`
  }
  if (HTML_VOID_TAGS[tag]) {
    return `<${tag}>`
  }
  if (tag === "a" && attrs.some((attr) => attr.startsWith("href="))) {
    attrs.push('rel="noopener noreferrer"')
  }
  return `<${tag}${attrs.length > 0 ? ` ${attrs.join(" ")}` : ""}>${children}</${tag}>`
}

/** Sanitize raw HTML from a remote model card before rendering it. */
export function sanitizeHtml(raw: string): string {
  if (typeof DOMParser === "undefined") {
    return escapeHtml(raw)
  }
  const doc = new DOMParser().parseFromString(
    `<body>${raw}</body>`,
    "text/html"
  )
  return Array.from(doc.body.childNodes)
    .map((node) => sanitizeNode(node))
    .join("")
}

function htmlTagBalance(line: string): number {
  let depth = 0
  for (const match of line.matchAll(/<(\/?)([a-zA-Z][a-zA-Z0-9-]*)\b[^>]*>/g)) {
    const closing = match[1] === "/"
    const tag = match[2].toLowerCase()
    if (HTML_VOID_TAGS[tag]) {
      continue
    }
    if (closing) {
      depth -= 1
    } else if (!match[0].endsWith("/>")) {
      depth += 1
    }
  }
  return depth
}

function looksLikeHtmlBlockStart(line: string): boolean {
  const trimmed = line.trim()
  return /^<\/?[a-zA-Z][a-zA-Z0-9-]*\b/.test(trimmed)
}

/** Split a remote model card into Markdown blocks and sanitized HTML blocks. */
export function parseModelCardBlocks(source: string): ModelCardBlock[] {
  const lines = source.replace(/\r\n/g, "\n").split("\n")
  const blocks: ModelCardBlock[] = []
  let markdown: string[] = []
  let html: string[] = []
  let htmlDepth = 0
  const flushMarkdown = () => {
    if (markdown.length > 0) {
      blocks.push(...parseBlocks(markdown.join("\n")))
      markdown = []
    }
  }
  const flushHtml = () => {
    if (html.length > 0) {
      const clean = sanitizeHtml(html.join("\n"))
      if (clean.trim() !== "") {
        blocks.push({ kind: "html", html: clean })
      }
      html = []
    }
    htmlDepth = 0
  }
  for (const line of lines) {
    if (htmlDepth > 0) {
      html.push(line)
      htmlDepth += htmlTagBalance(line)
      if (htmlDepth <= 0) {
        flushHtml()
      }
      continue
    }
    if (line.trim() !== "" && looksLikeHtmlBlockStart(line)) {
      flushMarkdown()
      html.push(line)
      htmlDepth = htmlTagBalance(line)
      if (htmlDepth <= 0) {
        flushHtml()
      }
      continue
    }
    markdown.push(line)
  }
  flushHtml()
  flushMarkdown()
  return blocks
}

/** Text nodes need no quote entity; escaping one shows `&quot;` on screen. */
function escapeText(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
}

/**
 * Inline Markdown to HTML: bold, italic, inline code, strikethrough, links.
 * Escape first, so a note can never inject markup.
 */
export function inlineToHtml(value: string): string {
  let out = escapeText(value)
  out = out.replace(/`([^`]+)`/g, "<code>$1</code>")
  out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
  out = out.replace(/__([^_]+)__/g, "<strong>$1</strong>")
  out = out.replace(/(^|[\s(])\*([^*\n]+)\*/g, "$1<em>$2</em>")
  out = out.replace(/(^|[\s(])_([^_\n]+)_/g, "$1<em>$2</em>")
  out = out.replace(/~~([^~]+)~~/g, "<s>$1</s>")
  out = out.replace(
    /!\[([^\]]*)\]\((\/note-assets\/[A-Za-z0-9._-]+)\)/g,
    (_match, alt: string, src: string) =>
      `<img src="${src}" alt="${alt.replace(/"/g, "&quot;")}">`
  )
  // Repair empty-label links left by older editors, including a duplicate
  // URL that pasting produced beside the link.
  out = out.replace(
    /\[\]\((https?:\/\/[^\s)]+)\)(?:\[\1\]\(\1\)|\1)?/g,
    (_match, url: string) => `[${url}](${url})`
  )
  out = out.replace(
    /\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)/g,
    // The URL already went through escapeText, so only a quote can break out.
    // It would close the attribute and install a handler in the editor DOM.
    (_match, label: string, url: string) =>
      `<a href="${url.replace(/"/g, "&quot;")}">${label.trim() ? label : url}</a>`
  )
  // Bare URLs become links, outside existing tags, anchors, and code spans.
  const parts = out.split(/(<[^>]+>)/g)
  let inCode = false
  let inLink = false
  out = parts
    .map((part) => {
      if (part.startsWith("<code")) {
        inCode = true
        return part
      }
      if (part.startsWith("</code")) {
        inCode = false
        return part
      }
      if (part.startsWith("<a")) {
        inLink = true
        return part
      }
      if (part.startsWith("</a")) {
        inLink = false
        return part
      }
      if (inCode || inLink || part.startsWith("<")) {
        return part
      }
      return part.replace(
        /(^|[\s(])(https?:\/\/[^\s<>()[\]"']+)/g,
        (_match, pre: string, url: string) => {
          const clean = url.replace(/[.,;:!?]+$/, "")
          const tail = url.slice(clean.length)
          return `${pre}<a href="${clean.replace(/"/g, "&quot;")}">${clean}</a>${tail}`
        }
      )
    })
    .join("")
  return out
}

/** A complete HTML document for a note, used by the share menu. */
export function noteHtml(title: string, body: string): string {
  const blocks = parseBlocks(body)
  const parts = blocks.map((block) => {
    switch (block.kind) {
      case "heading":
        return `<h${block.level + 1}>${inlineToHtml(block.text)}</h${block.level + 1}>`
      case "list": {
        const tag = block.ordered ? "ol" : "ul"
        const items = block.items
          .map((item) => `<li>${inlineToHtml(item)}</li>`)
          .join("")
        return `<${tag}>${items}</${tag}>`
      }
      case "quote":
        return `<blockquote>${inlineToHtml(block.text)}</blockquote>`
      case "code":
        return `<pre><code>${escapeHtml(block.text)}</code></pre>`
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
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${escapeHtml(title)}</title>
<style>
  :root { color-scheme: light dark; }
  body { margin: 0 auto; padding: 64px 24px; max-width: 68ch;
    font: 17px/1.7 ui-sans-serif, -apple-system, "Segoe UI", sans-serif;
    color: #221f1b; background: #f7f2e8; }
  h1 { font-size: 34px; line-height: 1.15; margin: 0 0 8px; letter-spacing: -0.01em; }
  h2 { font-size: 24px; margin: 40px 0 12px; }
  h3 { font-size: 19px; margin: 32px 0 8px; }
  p, li { margin: 0 0 12px; }
  blockquote { margin: 24px 0; padding-left: 16px; border-left: 3px solid #c9bfae; color: #5b5348; }
  code { font: 0.9em ui-monospace, "SF Mono", Menlo, monospace; background: #efe6d6; padding: 1px 5px; border-radius: 4px; }
  pre { background: #efe6d6; padding: 16px; border-radius: 10px; overflow-x: auto; }
  hr { border: 0; border-top: 1px solid #d9cfbc; margin: 32px 0; }
  table { border-collapse: collapse; margin: 0 0 16px; width: 100%; }
  th, td { text-align: left; padding: 6px 10px; border-bottom: 1px solid #d9cfbc; vertical-align: top; }
  th { font-weight: 600; }
  .meta { color: #6d6559; font-size: 14px; margin-bottom: 40px; }
  @media (prefers-color-scheme: dark) {
    body { color: #ece6da; background: #171513; }
    blockquote { border-color: #4a443a; color: #b9b1a3; }
    code, pre { background: #241f19; }
    hr { border-color: #3a342b; }
    th, td { border-color: #3a342b; }
    .meta { color: #8b8377; }
  }
</style>
</head>
<body>
<h1>${escapeHtml(title)}</h1>
${parts.join("\n")}
</body>
</html>`
}

/**
 * Apply an inline marker around the current selection of a textarea, or insert
 * the marker pair at the caret when nothing is selected.
 */
export function plainText(source: string): string {
  return parseBlocks(source)
    .map((block) => {
      switch (block.kind) {
        case "heading":
        case "quote":
        case "paragraph":
          return block.text
        case "list":
          return block.items.join(" ")
        case "code":
          return block.text
        case "table":
          // A table still has searchable words; an empty preview hides it.
          return [block.head, ...block.rows].flat().join(" ")
        default:
          return ""
      }
    })
    .join(" ")
    .replace(/\*\*|__|~~|`|\*/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\s+/g, " ")
    .trim()
}
