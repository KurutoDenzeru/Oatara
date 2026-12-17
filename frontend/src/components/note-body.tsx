import type { MouseEvent, ReactNode } from "react"
import { useTranslation } from "react-i18next"

import { MermaidDiagram } from "@/components/mermaid-diagram"
import {
  CodeBlock,
  CodeBlockActions,
  CodeBlockContent,
  CodeBlockCopyButton,
  CodeBlockHeader,
  CodeBlockTitle,
} from "@/components/ui/code-block"

import { useHighlightedCode } from "@/hooks/use-highlighted-code"
import { api } from "@/lib/api"
import { inlineToHtml, parseBlocks } from "@/lib/markdown"
import { cn } from "@/lib/utils"

/**
 * Render note Markdown as typographic blocks. Inline markup goes through the
 * same escaper the share document uses, then a small allowlist of tags is
 * rebuilt from it, so no user text can inject markup.
 */
export function NoteBody({
  source,
  className,
  streaming = false,
}: {
  source: string
  className?: string
  /** While an answer is still arriving, new blocks fade in instead of popping. */
  streaming?: boolean
}) {
  const { t } = useTranslation()
  const blocks = parseBlocks(source)
  if (blocks.length === 0) {
    return null
  }
  return (
    <div className={cn("note-body max-w-[68ch]", className)}>
      {blocks.map((block, index) => {
        // Only the final block can still receive words while streaming.
        const last = index === blocks.length - 1
        switch (block.kind) {
          case "heading": {
            const size =
              block.level === 1
                ? "text-xl"
                : block.level === 2
                  ? "text-lg"
                  : "text-base"
            return (
              <p
                key={index}
                className={cn(
                  "mt-6 mb-2 font-semibold first:mt-0",
                  size,
                  streaming && "animate-stream"
                )}
              >
                <Inline text={block.text} streaming={last && streaming} />
              </p>
            )
          }
          case "list":
            return block.ordered ? (
              <ol
                key={index}
                className={cn(
                  "mb-4 list-decimal space-y-1.5 pl-5",
                  streaming && "animate-stream"
                )}
              >
                {block.items.map((item, i) => (
                  <ListItem key={i} item={item} />
                ))}
              </ol>
            ) : (
              <ul
                key={index}
                className={cn(
                  "mb-4 list-disc space-y-1.5 pl-5",
                  streaming && "animate-stream"
                )}
              >
                {block.items.map((item, i) => (
                  <ListItem key={i} item={item} />
                ))}
              </ul>
            )
          case "quote":
            return (
              <blockquote
                key={index}
                className="mb-4 border-l-2 border-border pl-4 text-muted-foreground italic"
              >
                <Inline text={block.text} streaming={last && streaming} />
              </blockquote>
            )
          case "code":
            if (block.lang === "mermaid" || block.lang === "mmd") {
              // A fence close to EOF is incomplete while the answer streams;
              // rendering each token would throw and paint raw errors.
              if (streaming && last) {
                return (
                  <p
                    key={index}
                    className="mb-4 text-2xs text-muted-foreground"
                  >
                    {t("meeting.diagramDrawing")}
                  </p>
                )
              }
              return <MermaidDiagram key={index} code={block.text} />
            }
            return (
              <HighlightedCode
                key={index}
                code={block.text}
                language={block.lang ?? ""}
                label={block.lang ? block.lang : t("meeting.codeBlock")}
              />
            )
          case "table":
            // Tables keep their columns at every width; the wrapper scrolls
            // instead of squeezing cells into unreadable slivers.
            return (
              <div
                key={index}
                className={cn(
                  "mb-4 overflow-x-auto",
                  streaming && "animate-stream"
                )}
              >
                <table className="w-full border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-border">
                      {block.head.map((cell, i) => (
                        <th
                          key={i}
                          className="px-2 py-1.5 text-left font-medium"
                        >
                          <Inline text={cell} />
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {block.rows.map((row, r) => (
                      <tr
                        key={r}
                        className="border-b border-border/50 last:border-0"
                      >
                        {block.head.map((_, c) => (
                          <td key={c} className="px-2 py-1.5 align-top">
                            <Inline text={row[c] ?? ""} />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          case "rule":
            return <hr key={index} className="my-6 border-border/70" />
          default:
            return (
              <p
                key={index}
                className={cn("mb-4 last:mb-0", streaming && "animate-stream")}
              >
                <Inline text={block.text} streaming={last && streaming} />
              </p>
            )
        }
      })}
    </div>
  )
}

function ListItem({ item }: { item: string }) {
  const task = /^\[([ xX])\]\s+(.*)$/.exec(item)
  if (task) {
    return (
      <li className="pl-1">
        <input
          type="checkbox"
          checked={task[1].toLowerCase() === "x"}
          readOnly
          className="mr-1.5 align-[-2px]"
        />
        <Inline text={task[2]} />
      </li>
    )
  }
  return (
    <li className="pl-1">
      <Inline text={item} />
    </li>
  )
}

const TOKEN = /(<\/?(?:strong|em|code|s|a)\b[^>]*>|<img\b[^>]*>)/

/**
 * Rebuild the allowlisted inline tags as elements. Text outside the tokens is
 * already escaped, so it renders verbatim.
 */
/**
 * A fenced block with syntax colors. The grammar loads on first sight, so a
 * note with no code blocks never pays for the highlighter.
 */
function HighlightedCode({
  code,
  language,
  label,
}: {
  code: string
  language: string
  label: string
}) {
  const lines = useHighlightedCode(code, language)
  return (
    <CodeBlock className="mb-4">
      <CodeBlockHeader>
        <CodeBlockTitle>{label}</CodeBlockTitle>
        <CodeBlockActions>
          <CodeBlockCopyButton value={code} />
        </CodeBlockActions>
      </CodeBlockHeader>
      <CodeBlockContent>
        {lines.map((line, index) => (
          <span key={index}>{line}</span>
        ))}
      </CodeBlockContent>
    </CodeBlock>
  )
}

function Inline({
  text,
  streaming = false,
}: {
  text: string
  streaming?: boolean
}) {
  const { t } = useTranslation()
  if (streaming && text.trim().length > 0) {
    // Split at the last whitespace: everything before it is settled.
    const cut = text.search(/\S+$/)
    const head = cut > 0 ? text.slice(0, cut) : ""
    const tail = cut > 0 ? text.slice(cut) : text
    const wordIndex = head ? head.split(/\s+/).filter(Boolean).length : 0
    return (
      <>
        {head ? <Inline text={head} /> : null}
        <span key={wordIndex} className="animate-stream">
          <Inline text={tail} />
        </span>
      </>
    )
  }
  const html = inlineToHtml(text)
  const nodes: ReactNode[] = []
  const stack: { tag: string; href?: string }[] = []
  let buffer = ""
  let key = 0

  const flush = () => {
    if (buffer) {
      nodes.push(buffer)
      buffer = ""
    }
  }

  for (const part of html.split(TOKEN)) {
    const closing = /^<\/(strong|em|code|s|a)>$/.exec(part)
    const opening = /^<(strong|em|code|s|a)\b([^>]*)>$/.exec(part)
    if (closing) {
      flush()
      stack.pop()
      continue
    }
    if (part.startsWith("<img")) {
      const src = /src="([^"]*)"/.exec(part)?.[1] ?? ""
      const alt = /alt="([^"]*)"/.exec(part)?.[1] ?? ""
      if (src) {
        flush()
        nodes.push(
          <img
            key={key++}
            src={src}
            alt={alt || t("notes.imagePreview")}
            className="my-2 block h-auto max-h-96 w-auto max-w-full rounded-lg"
          />
        )
        continue
      }
    }
    if (opening) {
      const tag = opening[1]
      const href =
        tag === "a"
          ? decodeHref(/href="([^"]*)"/.exec(opening[2])?.[1] ?? "")
          : undefined
      stack.push({ tag, href })
      continue
    }
    if (part === "") {
      continue
    }
    flush()
    const topTag = stack[stack.length - 1]?.tag
    const link = [...stack].reverse().find((entry) => entry.href)?.href
    if (link && /^https?:\/\//i.test(link)) {
      nodes.push(
        <a
          key={key++}
          href={link}
          className="cursor-pointer text-link underline underline-offset-2 hover:opacity-80"
          onClick={(event) => openNoteLink(event, link)}
        >
          <span className={stackClass(topTag)}>{part}</span>
        </a>
      )
    } else {
      nodes.push(
        <span key={key++} className={stackClass(topTag)}>
          {part}
        </span>
      )
    }
  }
  flush()
  return <>{nodes}</>
}

function decodeHref(value: string): string {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
}

function openNoteLink(event: MouseEvent<HTMLAnchorElement>, href: string) {
  event.preventDefault()
  event.stopPropagation()
  if (/^https?:\/\//i.test(href)) {
    void api.openUrl(href).catch(() => {})
  }
}

function stackClass(tag: string | undefined): string | undefined {
  switch (tag) {
    case "strong":
      return "font-semibold"
    case "em":
      return "italic"
    case "code":
      return "rounded bg-muted px-1.5 py-0.5 font-mono text-xs"
    case "s":
      return "line-through"
    default:
      return undefined
  }
}
