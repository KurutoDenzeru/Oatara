import {
  Bold,
  Code2,
  Heading2,
  Italic,
  Link2,
  List,
  ListOrdered,
  Quote,
  Strikethrough,
} from "lucide-react"
import { useCallback, useEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"

import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { Button } from "@/components/ui/button"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { htmlToMarkdown, markdownToHtml } from "@/lib/rich-text"

/**
 * Rich text editor over Markdown storage.
 *
 * The surface is contenteditable so what the writer sees is what the note looks
 * like. Every edit serializes back to Markdown, which is what the database,
 * exports, and meeting notes already speak. Markdown is never shown to a user.
 */
export function RichNoteEditor({
  value,
  onChange,
  onBlur,
  placeholder,
  className,
}: {
  value: string
  onChange: (markdown: string) => void
  onBlur?: () => void
  placeholder?: string
  className?: string
}) {
  const { t } = useTranslation()
  const editor = useRef<HTMLDivElement | null>(null)
  const lastEmitted = useRef(value)
  const [marks, setMarks] = useState<string[]>([])

  const refreshMarks = useCallback(() => {
    const node = window.getSelection()?.anchorNode
    const element = node instanceof Element ? node : node?.parentElement
    const active: string[] = []
    try {
      if (document.queryCommandState("bold")) active.push("bold")
      if (document.queryCommandState("italic")) active.push("italic")
      if (document.queryCommandState("strikeThrough")) active.push("strike")
    } catch {
      // The surface may not be ready for queries yet.
    }
    if (element?.closest("code")) active.push("code")
    setMarks(active)
  }, [])

  useEffect(() => {
    document.addEventListener("selectionchange", refreshMarks)
    return () => document.removeEventListener("selectionchange", refreshMarks)
  }, [refreshMarks])

  // Write the stored Markdown into the surface only when the value changed from
  // outside this editor, so typing never resets the caret.
  useEffect(() => {
    const node = editor.current
    if (!node || value === lastEmitted.current) {
      return
    }
    // A focused surface already holds the user's own DOM, and rewriting it would
    // discard the browser's undo stack. Only a change from outside lands here,
    // which is the case when a different note is selected.
    if (document.activeElement === node) {
      lastEmitted.current = value
      return
    }
    node.innerHTML = markdownToHtml(value)
    lastEmitted.current = value
  }, [value])

  useEffect(() => {
    const node = editor.current
    if (node && node.innerHTML === "") {
      node.innerHTML = markdownToHtml(value)
    }
  }, [value])

  const emit = useCallback(() => {
    const node = editor.current
    if (!node) {
      return
    }
    const markdown = htmlToMarkdown(node)
    lastEmitted.current = markdown
    onChange(markdown)
  }, [onChange])

  const run = useCallback(
    (command: string, argument?: string) => {
      editor.current?.focus()
      document.execCommand(command, false, argument)
      emit()
    },
    [emit]
  )

  const formatCode = useCallback(() => {
    const selection = window.getSelection()?.toString()
    if (selection) {
      run("insertHTML", `<code>${escapeHtml(selection)}</code>`)
    }
  }, [run])

  const changeMarks = useCallback(
    (next: string[]) => {
      const added = next.filter((value) => !marks.includes(value))
      const removed = marks.filter((value) => !next.includes(value))
      setMarks(next)
      for (const value of added) {
        if (value === "bold") run("bold")
        else if (value === "italic") run("italic")
        else if (value === "strike") run("strikeThrough")
        else if (value === "code") formatCode()
      }
      for (const value of removed) {
        if (value === "bold") run("bold")
        else if (value === "italic") run("italic")
        else if (value === "strike") run("strikeThrough")
        else if (value === "code") run("removeFormat")
      }
    },
    [formatCode, marks, run]
  )

  const link = useCallback(() => {
    const href = window.prompt(t("notes.linkPrompt"), "https://")
    if (href) {
      run("createLink", href)
    }
  }, [run, t])

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <TooltipProvider delayDuration={300}>
        <div
          role="toolbar"
          aria-label={t("notes.formatting")}
          className="flex flex-wrap items-center gap-0.5 border-b border-border/60 px-2 py-1.5"
        >
          <ToggleGroup
            type="multiple"
            value={marks}
            onValueChange={changeMarks}
            size="sm"
            variant="default"
            spacing={0}
            aria-label={t("notes.formatting")}
          >
            <ToolToggle value="bold" label={t("notes.bold")}>
              <Bold className="size-3.5" />
            </ToolToggle>
            <ToolToggle value="italic" label={t("notes.italic")}>
              <Italic className="size-3.5" />
            </ToolToggle>
            <ToolToggle value="strike" label={t("notes.strike")}>
              <Strikethrough className="size-3.5" />
            </ToolToggle>
            <ToolToggle value="code" label={t("notes.code")}>
              <Code2 className="size-3.5" />
            </ToolToggle>
          </ToggleGroup>
          <span aria-hidden className="mx-1 h-4 w-px bg-border" />
          <Tool
            label={t("notes.heading")}
            onRun={() => run("formatBlock", "h2")}
          >
            <Heading2 className="size-3.5" />
          </Tool>
          <Tool
            label={t("notes.bullets")}
            onRun={() => run("insertUnorderedList")}
          >
            <List className="size-3.5" />
          </Tool>
          <Tool
            label={t("notes.numbers")}
            onRun={() => run("insertOrderedList")}
          >
            <ListOrdered className="size-3.5" />
          </Tool>
          <Tool
            label={t("notes.quote")}
            onRun={() => run("formatBlock", "blockquote")}
          >
            <Quote className="size-3.5" />
          </Tool>
          <Tool label={t("notes.link")} onRun={link}>
            <Link2 className="size-3.5" />
          </Tool>
        </div>
      </TooltipProvider>

      <div
        ref={editor}
        role="textbox"
        aria-multiline="true"
        aria-label={placeholder ?? t("notes.bodyPlaceholder")}
        contentEditable
        suppressContentEditableWarning
        data-placeholder={placeholder}
        data-selectable
        onInput={emit}
        onBlur={() => {
          emit()
          onBlur?.()
        }}
        onKeyDown={(event) => {
          const meta = event.metaKey || event.ctrlKey
          if (!meta) {
            return
          }
          const key = event.key.toLowerCase()
          if (key === "b") {
            event.preventDefault()
            run("bold")
          } else if (key === "i") {
            event.preventDefault()
            run("italic")
          } else if (key === "u") {
            event.preventDefault()
            run("underline")
          } else if (key === "k") {
            event.preventDefault()
            link()
          }
        }}
        className={
          className ??
          "rich-editor min-h-[300px] w-full flex-1 overflow-y-auto px-4 pt-3 pb-4 text-sm leading-relaxed outline-none"
        }
      />
    </div>
  )
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
}

/** One formatting control. Kept as a component so hooks stay predictable. */
function Tool({
  label,
  onRun,
  children,
}: {
  label: string
  onRun: () => void
  children: React.ReactNode
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={label}
          className="text-muted-foreground hover:text-foreground"
          onMouseDown={(event) => event.preventDefault()}
          onClick={onRun}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  )
}

/** One toggle in the formatting group. Mousedown keeps the text selection. */
function ToolToggle({
  label,
  value,
  children,
}: {
  label: string
  value: string
  children: React.ReactNode
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <ToggleGroupItem
          value={value}
          aria-label={label}
          onMouseDown={(event) => event.preventDefault()}
        >
          {children}
        </ToggleGroupItem>
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  )
}
