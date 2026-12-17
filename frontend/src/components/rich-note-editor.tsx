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
  Loader2,
  Quote,
  Sparkles,
  Strikethrough,
  X,
} from "lucide-react"
import { useCallback, useEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { Input } from "@/components/ui/input"
import { Kbd } from "@/components/ui/kbd"
import { VoiceButton } from "@/components/chat-extras"
import { htmlToMarkdown, markdownToHtml } from "@/lib/rich-text"
import { primaryModifier } from "@/lib/shortcut"
import { api } from "@/lib/api"

const AI_ACTIONS: { label: string; action: string }[] = [
  { label: "Fix grammar", action: "fix_grammar" },
  { label: "Rewrite", action: "rewrite" },
  { label: "Shorten", action: "shorten" },
  { label: "Expand", action: "expand" },
  { label: "Bullets", action: "bullets" },
  { label: "Email", action: "email" },
]

function ensureImageAlt(node: HTMLElement, fallback: string) {
  node.querySelectorAll("img").forEach((image) => {
    if (image.getAttribute("alt")?.trim()) {
      return
    }
    const src = image.getAttribute("src") ?? ""
    const name = decodeURIComponent(src.split("/").pop() ?? "")
    image.setAttribute("alt", name || fallback)
  })
}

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
  showToolbar = true,
  enableAiActions = true,
}: {
  value: string
  onChange: (markdown: string) => void
  onBlur?: () => void
  placeholder?: string
  className?: string
  slashTemplates?: { id: string; name: string }[]
  onSlashTemplate?: (templateId: string) => void
  showToolbar?: boolean
  /** Capture selected text for the AI action menu. */
  enableAiActions?: boolean
}) {
  const { t } = useTranslation()
  const editor = useRef<HTMLDivElement | null>(null)
  const lastEmitted = useRef(value)
  const [marks, setMarks] = useState<string[]>([])
  const fileInput = useRef<HTMLInputElement | null>(null)
  const [slash, setSlash] = useState<{ query: string; index: number } | null>(
    null
  )
  const [previewSrc, setPreviewSrc] = useState<string | null>(null)
  const [linkHover, setLinkHover] = useState<{
    href: string
    x: number
    y: number
  } | null>(null)
  const [linkMeta, setLinkMeta] = useState<{
    href: string
    title: string
    description: string
    image: string
    favicon: string
  } | null>(null)
  const linkFetchRef = useRef("")
  const [linkPinned, setLinkPinned] = useState(false)
  const [aiMenu, setAiMenu] = useState<{
    text: string
    range: Range
  } | null>(null)
  const [aiBusy, setAiBusy] = useState(false)
  const [aiError, setAiError] = useState<string | null>(null)
  const [aiPreview, setAiPreview] = useState<{
    label: string
    result: string
  } | null>(null)
  const [aiPrompt, setAiPrompt] = useState<{
    action: string
    label: string
    placeholder: string
  } | null>(null)
  const [aiInput, setAiInput] = useState("")
  const [modifierDown, setModifierDown] = useState(false)

  useEffect(() => {
    const sync = (event: KeyboardEvent) =>
      setModifierDown(event.metaKey || event.ctrlKey)
    const reset = () => setModifierDown(false)
    window.addEventListener("keydown", sync)
    window.addEventListener("keyup", sync)
    window.addEventListener("blur", reset)
    return () => {
      window.removeEventListener("keydown", sync)
      window.removeEventListener("keyup", sync)
      window.removeEventListener("blur", reset)
    }
  }, [])

  useEffect(() => {
    const href = linkHover?.href ?? ""
    if (!href || linkFetchRef.current === href) {
      return
    }
    linkFetchRef.current = href
    let alive = true
    api
      .linkPreview(href)
      .then((meta) => {
        if (alive) {
          setLinkMeta({ href, ...meta })
        }
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [linkHover?.href])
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
    ensureImageAlt(node, t("notes.imagePreview"))
    lastEmitted.current = value
  }, [value, t])

  useEffect(() => {
    const node = editor.current
    if (node && node.innerHTML === "") {
      node.innerHTML = markdownToHtml(value)
      ensureImageAlt(node, t("notes.imagePreview"))
    }
  }, [value, t])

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

  const openLinkWithModifier = useCallback(
    (href: string, event: React.MouseEvent) => {
      if (!event.metaKey && !event.ctrlKey) {
        return false
      }
      if (!/^https?:\/\//i.test(href)) {
        return false
      }
      event.preventDefault()
      event.stopPropagation()
      void api.openUrl(href).catch(() => {})
      return true
    },
    []
  )

  const link = useCallback(() => {
    const selection = window.getSelection()
    const selected = selection?.toString() ?? ""
    const node = selection?.anchorNode
    const anchor =
      (node instanceof HTMLElement ? node : node?.parentElement)?.closest(
        "a[href]"
      ) ?? null
    if (anchor) {
      const href = window
        .prompt(
          t("notes.linkPrompt"),
          anchor.getAttribute("href") ?? "https://"
        )
        ?.trim()
      if (!href) {
        return
      }
      anchor.setAttribute("href", href)
      emit()
      return
    }
    const isBareUrl = /^https?:\/\/[^\s<>"']+$/i.test(selected.trim())
    if (isBareUrl) {
      run(
        "insertHTML",
        `<a href="${escapeHtml(selected.trim())}">${escapeHtml(selected.trim())}</a>`
      )
      return
    }
    const href = window.prompt(t("notes.linkPrompt"), "https://")?.trim()
    if (!href) {
      return
    }
    if (selected) {
      run("createLink", href)
      return
    }
    run("insertHTML", `<a href="${escapeHtml(href)}">${escapeHtml(href)}</a>`)
  }, [emit, run, t])

  const toggleHeading = useCallback(() => {
    const node = window.getSelection()?.anchorNode
    let element: HTMLElement | null =
      node instanceof HTMLElement ? node : (node?.parentElement ?? null)
    while (element && element !== editor.current) {
      if (/^H[1-6]$/.test(element.tagName)) {
        run("formatBlock", "p")
        return
      }
      element = element.parentElement
    }
    run("formatBlock", "h2")
  }, [run])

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
        run(
          "insertHTML",
          `<img src="${url}" alt="${escapeHtml(file.name.replace(/\.[^.]+$/, ""))}">`
        )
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
    editor.current
      ?.querySelectorAll("img.oatara-selected-image")
      .forEach((img) => img.classList.remove("oatara-selected-image"))
    emit()
    detectSlash()
  }, [detectSlash, emit])

  const captureSelection = useCallback(() => {
    if (!enableAiActions) {
      setAiMenu(null)
      return
    }
    const node = editor.current
    const selection = window.getSelection()
    if (
      !node ||
      !selection ||
      selection.rangeCount === 0 ||
      selection.isCollapsed
    ) {
      setAiMenu(null)
      return
    }
    const range = selection.getRangeAt(0)
    if (!node.contains(range.commonAncestorContainer)) {
      setAiMenu(null)
      return
    }
    const text = range.toString().trim()
    if (!text) {
      setAiMenu(null)
      return
    }
    setAiMenu({
      text,
      range: range.cloneRange(),
    })
    setAiError(null)
    setAiPreview(null)
    setAiPrompt(null)
    setAiInput("")
  }, [enableAiActions])

  const requestAiAction = useCallback(
    async (action: string, option = "", label = "") => {
      if (!aiMenu || aiBusy) {
        return
      }
      setAiBusy(true)
      setAiError(null)
      setAiPreview(null)
      try {
        const result = await api.transformText(aiMenu.text, action, option)
        if (!result.trim()) {
          throw new Error("The AI returned no text")
        }
        setAiPreview({ label: label || action, result })
      } catch (failure) {
        setAiError(String(failure).replace(/^RuntimeError:\s*/, ""))
      } finally {
        setAiBusy(false)
      }
    },
    [aiBusy, aiMenu]
  )

  const undoAiInsert = useCallback(
    (range: Range, before: string) => {
      const node = editor.current
      if (!node || !node.contains(range.commonAncestorContainer)) {
        toast.error("The note changed. Press Cmd/Ctrl+Z to undo.")
        return
      }
      range.deleteContents()
      const textNode = document.createTextNode(before)
      range.insertNode(textNode)
      const caret = document.createRange()
      caret.setStartAfter(textNode)
      caret.collapse(true)
      const selection = window.getSelection()
      if (selection) {
        selection.removeAllRanges()
        selection.addRange(caret)
      }
      node.dispatchEvent(
        new InputEvent("input", {
          bubbles: true,
          inputType: "insertText",
          data: before,
        })
      )
      emit()
    },
    [emit]
  )

  const applyAiPreview = useCallback(() => {
    if (!aiPreview || !aiMenu) {
      return
    }
    const node = editor.current
    if (!node || !node.contains(aiMenu.range.commonAncestorContainer)) {
      setAiError("The selected text moved. Select it again.")
      return
    }
    node.focus()
    const selection = window.getSelection()
    if (!selection) {
      setAiError("No active selection")
      return
    }
    const before = aiMenu.text
    const result = aiPreview.result
    selection.removeAllRanges()
    selection.addRange(aiMenu.range)
    let insertedRange: Range | null = null
    let replaced = false
    try {
      replaced = document.execCommand("insertText", false, result)
    } catch {
      // Fall back to direct Range replacement below.
    }
    if (replaced) {
      const after = window.getSelection()
      const caret = after && after.rangeCount > 0 ? after.getRangeAt(0) : null
      if (
        caret?.collapsed &&
        caret.startContainer.nodeType === Node.TEXT_NODE &&
        caret.startOffset >= result.length
      ) {
        insertedRange = document.createRange()
        insertedRange.setStart(
          caret.startContainer,
          caret.startOffset - result.length
        )
        insertedRange.setEnd(caret.startContainer, caret.startOffset)
      }
    } else {
      aiMenu.range.deleteContents()
      const textNode = document.createTextNode(result)
      aiMenu.range.insertNode(textNode)
      insertedRange = document.createRange()
      insertedRange.setStart(textNode, 0)
      insertedRange.setEnd(textNode, textNode.data.length)
      const caret = document.createRange()
      caret.setStartAfter(textNode)
      caret.collapse(true)
      selection.removeAllRanges()
      selection.addRange(caret)
      node.dispatchEvent(
        new InputEvent("input", {
          bubbles: true,
          inputType: "insertText",
          data: result,
        })
      )
    }
    emit()
    setAiPreview(null)
    setAiMenu(null)
    setAiPrompt(null)
    setAiInput("")
    if (insertedRange) {
      const undoRange = insertedRange
      toast("AI text applied", {
        action: {
          label: "Undo",
          onClick: () => undoAiInsert(undoRange, before),
        },
      })
    } else {
      toast("AI text applied. Press Cmd/Ctrl+Z to undo.")
    }
  }, [aiMenu, aiPreview, emit, undoAiInsert])

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      {showToolbar ? (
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
            <Tool label={t("notes.heading")} onRun={toggleHeading}>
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
            {enableAiActions ? (
              <Tool
                label={t("notes.aiActions", { defaultValue: "AI actions" })}
                onRun={captureSelection}
              >
                <Sparkles className="size-3.5" />
              </Tool>
            ) : null}
            <span aria-hidden className="mx-1 h-4 w-px bg-border" />
            <VoiceButton />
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
      ) : null}

      <div
        onMouseOver={(event) => {
          const anchor = (event.target as HTMLElement).closest("a[href]")
          if (anchor) {
            const rect = anchor.getBoundingClientRect()
            setLinkHover({
              href: anchor.getAttribute("href") ?? "",
              x: rect.left + rect.width / 2,
              y: rect.bottom,
            })
          }
        }}
        onFocus={(event) => {
          const anchor = (event.target as HTMLElement).closest("a[href]")
          if (anchor) {
            const rect = anchor.getBoundingClientRect()
            setLinkHover({
              href: anchor.getAttribute("href") ?? "",
              x: rect.left + rect.width / 2,
              y: rect.bottom,
            })
          }
        }}
        onMouseMove={(event) => {
          if (!linkHover || linkPinned) {
            return
          }
          const anchor = (event.target as HTMLElement).closest("a[href]")
          if (!anchor) {
            setLinkHover(null)
          }
        }}
        onMouseLeave={() => {
          if (!linkPinned) {
            setLinkHover(null)
          }
        }}
        ref={editor}
        role="textbox"
        tabIndex={0}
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
            return
          }
          const text = event.clipboardData.getData("text/plain").trim()
          const markdownLink =
            /^\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)(?:\2)?$/i.exec(text)
          if (markdownLink) {
            event.preventDefault()
            const href = markdownLink[2]
            const label = markdownLink[1].trim() || href
            run(
              "insertHTML",
              `<a href="${escapeHtml(href)}">${escapeHtml(label)}</a>`
            )
            return
          }
          if (/^https?:\/\/[^\s<>"']+$/i.test(text)) {
            event.preventDefault()
            run(
              "insertHTML",
              `<a href="${escapeHtml(text)}">${escapeHtml(text)}</a>`
            )
          }
        }}
        onClick={(event) => {
          const target = event.target as HTMLElement
          const anchor = target.closest("a[href]")
          if (anchor) {
            const href = anchor.getAttribute("href") ?? ""
            if (openLinkWithModifier(href, event)) {
              return
            }
            // A plain click keeps the caret in the note instead of navigating
            // the webview away from the editor.
            event.preventDefault()
          }
          const editorNode = editor.current
          if (!editorNode) {
            return
          }
          const wasSelected =
            target.tagName === "IMG" &&
            target.classList.contains("oatara-selected-image")
          editorNode
            .querySelectorAll("img.oatara-selected-image")
            .forEach((img) => img.classList.remove("oatara-selected-image"))
          if (target.tagName === "IMG" && !wasSelected) {
            target.classList.add("oatara-selected-image")
          }
        }}
        onDoubleClick={(event) => {
          const target = event.target as HTMLElement
          if (target.tagName === "IMG") {
            setPreviewSrc(target.getAttribute("src"))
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
          const node = editor.current
          if (node) {
            const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT)
            let raw = false
            while (walker.nextNode()) {
              const text = walker.currentNode.nodeValue ?? ""
              if (walker.currentNode.parentElement?.closest("a[href]")) {
                continue
              }
              if (
                /\[[^\]]*\]\(https?:\/\/[^\s)]+\)/.test(text) ||
                /(^|[\s(])https?:\/\/[^\s<>"']+/.test(text)
              ) {
                raw = true
                break
              }
            }
            if (raw) {
              const markdown = htmlToMarkdown(node)
              node.innerHTML = markdownToHtml(markdown)
              ensureImageAlt(node, t("notes.imagePreview"))
              lastEmitted.current = markdown
              onChange(markdown)
            }
          }
          emit()
          onBlur?.()
        }}
        onKeyDown={(event) => {
          if (
            event.key === "Enter" &&
            !event.shiftKey &&
            !event.altKey &&
            !event.metaKey &&
            !event.ctrlKey
          ) {
            const node = window.getSelection()?.anchorNode
            let element: HTMLElement | null =
              node instanceof HTMLElement ? node : (node?.parentElement ?? null)
            while (element && element !== editor.current) {
              if (/^H[1-6]$/.test(element.tagName) && !slash) {
                event.preventDefault()
                run("formatBlock", "p")
                run("insertParagraph")
                return
              }
              element = element.parentElement
            }
          }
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
        className={`${
          className ??
          "rich-editor min-h-[300px] w-full flex-1 overflow-y-auto px-4 pt-3 pb-4 text-sm leading-relaxed outline-none"
        }${modifierDown ? " link-modifier-active" : ""}`}
      />
      {aiMenu ? (
        <div
          role="menu"
          aria-label={t("notes.aiActions", { defaultValue: "AI actions" })}
          className="fixed end-4 z-50 max-h-[70vh] w-80 max-w-[calc(100vw-2rem)] overflow-y-auto rounded-xl border border-border bg-popover p-2 shadow-xl"
          style={{
            bottom: "calc(var(--ask-dock-height, 0px) + 0.75rem)",
          }}
          tabIndex={-1}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              setAiMenu(null)
              setAiPreview(null)
              setAiPrompt(null)
              setAiInput("")
            }
          }}
        >
          <div className="flex items-center justify-between px-1 pb-1.5">
            <span className="flex items-center gap-1.5 text-2xs font-medium text-muted-foreground">
              <Sparkles className="size-3" strokeWidth={1.75} />
              {t("notes.aiActions", { defaultValue: "AI actions" })}
            </span>
            <button
              type="button"
              aria-label={t("common.close")}
              onClick={() => {
                setAiMenu(null)
                setAiPreview(null)
                setAiPrompt(null)
                setAiInput("")
              }}
              className="flex size-5 items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <X className="size-3" strokeWidth={2} />
            </button>
          </div>
          {aiPreview ? (
            <div className="space-y-2 p-1">
              <p className="text-2xs font-medium text-muted-foreground">
                {aiPreview.label} preview
              </p>
              <div
                className="max-h-36 overflow-auto rounded-md border border-border/70 bg-muted/40 p-2 text-xs whitespace-pre-wrap"
                data-selectable
              >
                {aiPreview.result}
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-2xs text-muted-foreground">
                  This will replace the selected text.
                </span>
                <div className="flex shrink-0 gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setAiPreview(null)
                      setAiPrompt(null)
                      setAiInput("")
                    }}
                  >
                    Discard
                  </Button>
                  <Button type="button" size="sm" onClick={applyAiPreview}>
                    Apply
                  </Button>
                </div>
              </div>
            </div>
          ) : aiPrompt ? (
            <div className="flex items-center gap-1.5 p-1">
              <Input
                autoFocus
                value={aiInput}
                placeholder={aiPrompt.placeholder}
                aria-label={aiPrompt.placeholder}
                onChange={(event) => setAiInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && aiInput.trim()) {
                    event.preventDefault()
                    void requestAiAction(
                      aiPrompt.action,
                      aiInput.trim(),
                      aiPrompt.label
                    )
                  }
                }}
              />
              <Button
                type="button"
                size="sm"
                disabled={aiBusy || !aiInput.trim()}
                onClick={() =>
                  void requestAiAction(
                    aiPrompt.action,
                    aiInput.trim(),
                    aiPrompt.label
                  )
                }
              >
                {aiBusy ? (
                  <Loader2
                    className="size-3.5 animate-spin"
                    strokeWidth={1.75}
                  />
                ) : (
                  "Preview"
                )}
              </Button>
            </div>
          ) : (
            <div className="grid grid-cols-3 gap-1">
              {AI_ACTIONS.map((action) => (
                <Button
                  key={action.action}
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={aiBusy}
                  className="justify-start text-xs"
                  onClick={() =>
                    void requestAiAction(action.action, "", action.label)
                  }
                >
                  {aiBusy ? (
                    <Loader2
                      className="size-3.5 animate-spin"
                      strokeWidth={1.75}
                    />
                  ) : null}
                  {action.label}
                </Button>
              ))}
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={aiBusy}
                className="justify-start text-xs"
                onClick={() => {
                  setAiPrompt({
                    action: "translate",
                    label: "Translate",
                    placeholder: "Translate into (default English)",
                  })
                  setAiInput("English")
                }}
              >
                Translate
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={aiBusy}
                className="justify-start text-xs"
                onClick={() => {
                  setAiPrompt({
                    action: "tone",
                    label: "Tone",
                    placeholder: "Tone (professional, casual, friendly)",
                  })
                  setAiInput("professional")
                }}
              >
                Tone
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={aiBusy}
                className="justify-start text-xs"
                onClick={() => {
                  setAiPrompt({
                    action: "revise",
                    label: "Custom",
                    placeholder: "Custom instruction",
                  })
                  setAiInput("")
                }}
              >
                Custom
              </Button>
            </div>
          )}
          {aiBusy ? (
            <p className="px-1 pt-1.5 text-2xs text-muted-foreground">
              Transforming the selected text…
            </p>
          ) : null}
          {aiError ? (
            <p className="px-1 pt-1.5 text-xs text-destructive" role="alert">
              {aiError}
            </p>
          ) : null}
        </div>
      ) : null}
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
      {linkHover ? (
        <Popover open>
          <PopoverAnchor asChild>
            <span
              aria-hidden
              className="pointer-events-none fixed z-40"
              style={{ left: linkHover.x, top: linkHover.y }}
            />
          </PopoverAnchor>
          <PopoverContent
            side="bottom"
            align="center"
            className="w-72 p-3"
            onPointerEnter={() => setLinkPinned(true)}
            onPointerLeave={() => {
              setLinkPinned(false)
              setLinkHover(null)
            }}
          >
            {linkMeta?.image ? (
              <img
                src={linkMeta.image}
                alt={linkMeta.title || linkHost(linkHover.href)}
                className="mb-2 h-28 w-full rounded-lg object-cover"
              />
            ) : null}
            <div className="flex items-center gap-2">
              {linkMeta?.favicon ? (
                <img
                  src={linkMeta.favicon}
                  alt=""
                  className="size-4 shrink-0 rounded-sm"
                  onError={(event) => {
                    event.currentTarget.remove()
                  }}
                />
              ) : null}
              <p className="truncate text-xs font-medium">
                {linkMeta?.title || linkHost(linkHover.href)}
              </p>
            </div>
            <p className="mt-1 truncate text-xs text-muted-foreground">
              {linkHost(linkHover.href)}
            </p>
            {linkMeta?.description ? (
              <p className="mt-1.5 line-clamp-3 text-xs leading-relaxed text-muted-foreground">
                {linkMeta.description}
              </p>
            ) : null}
            <div className="mt-2 flex items-center justify-between gap-2 border-t border-border/60 pt-2 text-2xs text-muted-foreground">
              <span>{t("notes.linkOpen", { defaultValue: "Open link" })}</span>
              <span className="flex items-center gap-1">
                <Kbd>{primaryModifier()}</Kbd>
                <span>+ click</span>
              </span>
            </div>
          </PopoverContent>
        </Popover>
      ) : null}
      <Dialog
        open={previewSrc !== null}
        onOpenChange={(open) => {
          if (!open) {
            setPreviewSrc(null)
          }
        }}
      >
        <DialogContent className="max-h-[90vh] max-w-5xl overflow-hidden p-2">
          <DialogTitle className="sr-only">
            {t("notes.imagePreview")}
          </DialogTitle>
          {previewSrc ? (
            <img
              src={previewSrc}
              alt={t("notes.imagePreview")}
              className="max-h-[85vh] w-full rounded-lg object-contain"
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  )
}

function linkHost(href: string): string {
  try {
    return new URL(href).host
  } catch {
    return href
  }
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
