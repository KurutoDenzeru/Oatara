import {
  Bold,
  Code2,
  Heading2,
  ImagePlus,
  Italic,
  Link2,
  List,
  ListChecks,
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
import { api } from "@/lib/api"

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
  slashTemplates,
  onSlashTemplate,
}: {
  value: string
  onChange: (markdown: string) => void
  onBlur?: () => void
  placeholder?: string
  className?: string
  slashTemplates?: { id: string; name: string }[]
  onSlashTemplate?: (recipeId: string) => void
}) {
  const { t } = useTranslation()
  const editor = useRef<HTMLDivElement | null>(null)
  const lastEmitted = useRef(value)
  const [marks, setMarks] = useState<string[]>([])
  const fileInput = useRef<HTMLInputElement | null>(null)
  const [slash, setSlash] = useState<{ query: string; index: number } | null>(
    null
  )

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
      const added = next.filter((mark) => !marks.includes(mark))
      const removed = marks.filter((mark) => !next.includes(mark))
      setMarks(next)
      for (const mark of added) {
        if (mark === "bold") run("bold")
        else if (mark === "italic") run("italic")
        else if (mark === "strike") run("strikeThrough")
        else if (mark === "code") formatCode()
      }
      for (const mark of removed) {
        if (mark === "bold") run("bold")
        else if (mark === "italic") run("italic")
        else if (mark === "strike") run("strikeThrough")
        else if (mark === "code") run("removeFormat")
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

  const slashItems = [
    { id: "heading", label: t("notes.heading") },
    { id: "bullets", label: t("notes.bullets") },
    { id: "numbers", label: t("notes.numbers") },
    { id: "tasks", label: t("notes.tasks") },
    { id: "quote", label: t("notes.quote") },
    { id: "divider", label: t("notes.divider") },
    ...(slashTemplates ?? []).map((template) => ({
      id: `template:${template.id}`,
      label: template.name,
    })),
  ]
  const filteredSlash = slash
    ? slashItems.filter((item) =>
        item.label.toLowerCase().includes(slash.query.toLowerCase())
      )
    : []

  const detectSlash = useCallback(() => {
    const selection = window.getSelection()
    const node = editor.current
    if (!selection || selection.rangeCount === 0 || !node) {
      setSlash(null)
      return
    }
    const range = selection.getRangeAt(0)
    if (!node.contains(range.endContainer)) {
      setSlash(null)
      return
    }
    const pre = range.cloneRange()
    pre.selectNodeContents(node)
    pre.setEnd(range.endContainer, range.endOffset)
    const match = /(?:^|\n)\/([\w-]*)$/.exec(pre.toString())
    if (match) {
      setSlash((prev) =>
        prev && prev.query === match[1] ? prev : { query: match[1], index: 0 }
      )
    } else {
      setSlash(null)
    }
  }, [])

  const applySlashItem = useCallback(
    (item: { id: string; label: string }) => {
      const selection = window.getSelection()
      if (!selection || selection.rangeCount === 0 || !slash) {
        return
      }
      const range = selection.getRangeAt(0)
      const remove = slash.query.length + 1
      if (range.startOffset >= remove) {
        range.setStart(range.startContainer, range.startOffset - remove)
      }
      range.deleteContents()
      range.collapse(true)
      selection.removeAllRanges()
      selection.addRange(range)
      editor.current?.focus()
      if (item.id === "heading") {
        run("formatBlock", "h2")
      } else if (item.id === "bullets") {
        run("insertUnorderedList")
      } else if (item.id === "numbers") {
        run("insertOrderedList")
      } else if (item.id === "tasks") {
        run("insertHTML", `<ul><li><input type="checkbox"> </li></ul>`)
      } else if (item.id === "quote") {
        run("formatBlock", "blockquote")
      } else if (item.id === "divider") {
        run("insertHTML", "<hr><p><br></p>")
      } else if (item.id.startsWith("template:")) {
        onSlashTemplate?.(item.id.slice("template:".length))
        run("insertHTML", `<h2>${escapeHtml(item.label)}</h2><p><br></p>`)
      }
      setSlash(null)
    },
    [onSlashTemplate, run, slash]
  )

  const insertImageFile = useCallback(
    async (file: File) => {
      const extByType: Record<string, string> = {
        "image/png": "png",
        "image/jpeg": "jpg",
        "image/gif": "gif",
        "image/webp": "webp",
      }
      const ext = extByType[file.type]
      if (!ext || file.size > 5 << 20) {
        return
      }
      try {
        const url = await api.saveNoteAsset(
          new Uint8Array(await file.arrayBuffer()),
          ext
        )
        run("insertHTML", `<img src="${url}" alt="">`)
      } catch {
        // A failed image keeps the text-only note intact.
      }
    },
    [run]
  )

  const insertFiles = useCallback(
    (files: FileList | null) => {
      if (!files) {
        return
      }
      for (const file of Array.from(files)) {
        if (file.type.startsWith("image/")) {
          void insertImageFile(file)
        }
      }
    },
    [insertImageFile]
  )

  const handleInput = useCallback(() => {
    emit()
    detectSlash()
  }, [detectSlash, emit])

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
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
          <Tool
            label={t("notes.tasks")}
            onRun={() =>
              run("insertHTML", `<ul><li><input type="checkbox"> </li></ul>`)
            }
          >
            <ListChecks className="size-3.5" />
          </Tool>
          <Tool
            label={t("notes.image")}
            onRun={() => fileInput.current?.click()}
          >
            <ImagePlus className="size-3.5" />
          </Tool>
          <input
            ref={fileInput}
            type="file"
            accept="image/png,image/jpeg,image/gif,image/webp"
            multiple
            className="hidden"
            aria-hidden="true"
            tabIndex={-1}
            onChange={(event) => {
              insertFiles(event.target.files)
              event.target.value = ""
            }}
          />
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
        onInput={handleInput}
        onPaste={(event) => {
          if (event.clipboardData.files.length > 0) {
            event.preventDefault()
            insertFiles(event.clipboardData.files)
          }
        }}
        onDrop={(event) => {
          if (event.dataTransfer.files.length > 0) {
            event.preventDefault()
            editor.current?.focus()
            insertFiles(event.dataTransfer.files)
          }
        }}
        onBlur={() => {
          emit()
          onBlur?.()
        }}
        onKeyDown={(event) => {
          if (slash && filteredSlash.length > 0) {
            if (event.key === "ArrowDown") {
              event.preventDefault()
              setSlash({
                ...slash,
                index: (slash.index + 1) % filteredSlash.length,
              })
              return
            }
            if (event.key === "ArrowUp") {
              event.preventDefault()
              setSlash({
                ...slash,
                index:
                  (slash.index - 1 + filteredSlash.length) %
                  filteredSlash.length,
              })
              return
            }
            if (event.key === "Enter") {
              event.preventDefault()
              applySlashItem(
                filteredSlash[Math.min(slash.index, filteredSlash.length - 1)]
              )
              return
            }
            if (event.key === "Escape") {
              setSlash(null)
              return
            }
          }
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
      {slash && filteredSlash.length > 0 ? (
        <div className="absolute top-12 left-3 z-30 w-60 overflow-hidden rounded-lg border border-border bg-popover shadow-lg">
          {filteredSlash.map((item, i) => (
            <button
              key={item.id}
              type="button"
              className={
                "block w-full px-3 py-1.5 text-left text-xs " +
                (i === slash.index ? "bg-accent" : "")
              }
              onMouseDown={(event) => {
                event.preventDefault()
                applySlashItem(item)
              }}
              onMouseEnter={() => setSlash({ ...slash, index: i })}
            >
              {item.label}
            </button>
          ))}
        </div>
      ) : null}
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
