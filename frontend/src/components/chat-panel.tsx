import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { createPortal } from "react-dom"
import {
  ArrowUp,
  ArrowUpRight,
  Check,
  Copy,
  Ghost,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  Plus,
  RotateCcw,
  Square,
} from "lucide-react"
import { useTranslation } from "react-i18next"

import {
  AttachButton,
  SourcesPopover,
  VoiceButton,
  AttachmentChips,
  MentionMenu,
  appendAttachments,
  meetingMentionIds,
  readAttachments,
  stripMeetingMentions,
  type ChatAttachment,
} from "@/components/chat-extras"
import {
  applyAnswerToNotes,
  createStandaloneNote,
  executeChatAction,
  parseChatAction,
} from "@/lib/chat-actions"
import { ThinkingBlock } from "@/components/thinking-block"
import { ExpandableSearch } from "@/components/expandable-search"
import { ListPagination } from "@/components/list-pagination"
import { ComposerTextarea } from "@/components/composer-textarea"
import { ModelPanel } from "@/components/model-panel"
import { OataraMark } from "@/components/oatara-mark"
import { NoteBody } from "@/components/note-body"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Alert, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu"
import { Message, MessageContent, MessageFooter } from "@/components/ui/message"
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
  useMessageScroller,
  useMessageScrollerScrollable,
} from "@/components/ui/message-scroller"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { listen } from "@/lib/events"
import { toast } from "sonner"

import { useQuery } from "@/hooks/use-query"
import { api } from "@/lib/api"
import { formatDate } from "@/lib/format"
import { cn } from "@/lib/utils"
import type {
  ChatSource,
  ChatTurn,
  Conversation,
  Settings,
  StoredTurn,
} from "@/lib/types"
import { applyAgentSelection, applyProviderSelection } from "@/lib/ai"

interface MessageRecord {
  role: "user" | "assistant"
  content: string
  sources?: ChatSource[]
  /** True while fragments are still arriving for this answer. */
  pending?: boolean
}

interface TraceStep {
  id: string
  title: string
  status: "running" | "done" | "error"
}

const PAGE_SIZE = 10
const EMPTY_CONVERSATIONS: Conversation[] = []

interface ChatPanelProps {
  /** Fill the parent height and pin the composer to the bottom. */
  fill?: boolean
  /** When set, the composer carries the same model chip as the Ask bar. */
  settings?: Settings
  onSettings?: (next: Settings) => Promise<unknown>
  onOpenSource?: (meetingId: string, startMs: number | null) => void
  onOpenNotes?: () => void
  backSignal?: number
  onThreadChange?: (open: boolean) => void
}

/**
 * Chat across the whole library. A single meeting gets the Ask bar on its own
 * page instead, so this panel never takes a meeting scope.
 */
export function ChatPanel({
  fill = false,
  settings,
  onSettings,
  onOpenSource,
  onOpenNotes,
  backSignal,
  onThreadChange,
}: ChatPanelProps) {
  const { t, i18n } = useTranslation()
  const [messages, setMessages] = useState<MessageRecord[]>([])
  const [input, setInput] = useState("")
  const [busy, setBusy] = useState(false)
  const [attachments, setAttachments] = useState<ChatAttachment[]>([])
  const tokenRef = useRef("")
  const mountedRef = useRef(true)
  const activeStopsRef = useRef<(() => void)[]>([])
  const stopActiveListeners = useCallback(() => {
    for (const stop of activeStopsRef.current) {
      try {
        stop()
      } catch {
        // Already unsubscribed.
      }
    }
    activeStopsRef.current = []
  }, [])
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      if (tokenRef.current) {
        void api.cancelChat(tokenRef.current).catch(() => {})
      }
      stopActiveListeners()
    }
  }, [stopActiveListeners])
  const [error, setError] = useState<string | null>(null)
  const [conversation, setConversation] = useState<string | null>(null)
  const [threadOpen, setThreadOpen] = useState(false)
  const [query, setQuery] = useState("")
  const [page, setPage] = useState(1)
  const [listRenaming, setListRenaming] = useState<string | null>(null)
  const [listTitle, setListTitle] = useState("")
  const [deleting, setDeleting] = useState<Conversation | null>(null)
  const [titlebarEnd, setTitlebarEnd] = useState<HTMLElement | null>(null)
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- portal target lives in shell DOM, resolved after mount
    setTitlebarEnd(document.getElementById("titlebar-end"))
  }, [])
  const [editing, setEditing] = useState<{
    index: number
    text: string
  } | null>(null)
  const [trace, setTrace] = useState<TraceStep[]>([])
  const [traceStartedAt, setTraceStartedAt] = useState<number | null>(null)
  const [renaming, setRenaming] = useState(false)
  const [titleDraft, setTitleDraft] = useState("")
  // A send always returns to the latest, even when the reader scrolled up.
  const [sends, setSends] = useState(0)
  const composer = useRef<HTMLTextAreaElement>(null)

  const list = useQuery(
    () => api.chatConversations(null, null).catch(() => [] as Conversation[]),
    []
  )
  const folders = useQuery(api.folders, [])
  const meetingList = useQuery(
    () =>
      typeof api.listMeetings === "function"
        ? api.listMeetings("").catch(() => [])
        : Promise.resolve([]),
    []
  )
  const conversations = list.data ?? EMPTY_CONVERSATIONS

  // The page opens on saved chats. `draft` distinguishes "New chat" from an
  // existing thread while `threadOpen` switches between the list and the thread.
  const [draft, setDraft] = useState(false)
  const [ghostMode, setGhostMode] = useState(false)
  const ghostLabel = t("chat.ghost", { defaultValue: "Ghost mode" })
  const ghostHint = t("chat.ghostHint", {
    defaultValue: "Private mode. Chats stay in memory and are not saved.",
  })
  const active = threadOpen && !draft ? conversation : null
  const current = conversations.find((entry) => entry.id === active)
  const title = current?.title ?? t("chat.new")

  const saved = useQuery(
    () =>
      active
        ? api.chatHistory(active).catch(() => [] as StoredTurn[])
        : Promise.resolve([] as StoredTurn[]),
    [active]
  )
  const thread = useMemo<MessageRecord[]>(
    () => (messages.length > 0 ? messages : (saved.data ?? []).map(fromStored)),
    [messages, saved.data]
  )

  const openConversation = (id: string) => {
    setEditing(null)
    setTrace([])
    setDraft(false)
    setGhostMode(id.startsWith("private-"))
    setConversation(id)
    setThreadOpen(true)
    setMessages([])
    // `useQuery` keeps the old rows until the new load lands; clear them so the
    // previous conversation never flashes.
    saved.setData([])
    setError(null)
  }

  const startConversation = () => {
    setEditing(null)
    setTrace([])
    setDraft(true)
    setConversation(null)
    setThreadOpen(true)
    setMessages([])
    saved.setData([])
    setError(null)
  }

  const closeThread = useCallback(() => {
    setEditing(null)
    setTrace([])
    setDraft(false)
    setConversation(null)
    setThreadOpen(false)
    setMessages([])
    setInput("")
    setAttachments([])
    saved.setData([])
    setError(null)
    list.reload()
  }, [list, saved])

  useEffect(() => {
    onThreadChange?.(threadOpen)
  }, [threadOpen, onThreadChange])

  const backSignalRef = useRef(backSignal)
  useEffect(() => {
    if (backSignalRef.current === backSignal) {
      return
    }
    backSignalRef.current = backSignal
    if (threadOpen) {
      // oxlint-disable-next-line react/set-state-in-effect -- back closes the open thread
      closeThread()
    }
  }, [backSignal, closeThread, threadOpen])

  const toggleGhostMode = () => {
    startConversation()
    setGhostMode((on) => !on)
  }

  const saveTitle = async () => {
    setRenaming(false)
    const next = titleDraft.trim()
    if (!active || !next || next === current?.title) {
      return
    }
    list.setData(
      conversations.map((entry) =>
        entry.id === active ? { ...entry, title: next } : entry
      )
    )
    try {
      await api.renameChatConversation(active, next)
    } catch (failure) {
      setError(String(failure))
      list.reload()
    }
  }

  const runConversation = async (work: Promise<unknown>) => {
    try {
      await work
      list.reload()
    } catch (failure) {
      toast.error(String(failure))
    }
  }

  const saveListTitle = (entry: Conversation) => {
    const next = listTitle.trim()
    setListRenaming(null)
    if (next && next !== entry.title) {
      void runConversation(api.renameChatConversation(entry.id, next))
    }
  }

  const filteredConversations = useMemo(() => {
    const needle = query.trim().toLowerCase()
    const sorted = conversations.toSorted((a, b) =>
      a.pinned !== b.pinned
        ? a.pinned
          ? -1
          : 1
        : b.updatedAt.localeCompare(a.updatedAt)
    )
    if (!needle) {
      return sorted
    }
    return sorted.filter((entry) => entry.title.toLowerCase().includes(needle))
  }, [conversations, query])
  const pageCount = Math.max(
    1,
    Math.ceil(filteredConversations.length / PAGE_SIZE)
  )
  const safePage = Math.min(page, pageCount)
  const pageRows = filteredConversations.slice(
    (safePage - 1) * PAGE_SIZE,
    safePage * PAGE_SIZE
  )

  // One turn at a time. `uiBase` is what the page keeps before the answer and
  // already ends with the question; `apiHistory` is what the provider knows.
  const run = useCallback(
    async (
      question: string,
      uiBase: MessageRecord[],
      apiHistory: ChatTurn[]
    ) => {
      const text = question.trim()
      if (!text || busy) {
        return
      }
      setMessages([
        ...uiBase,
        { role: "assistant" as const, content: "", pending: true },
      ])
      setInput("")
      setError(null)
      setBusy(true)
      const token = crypto.randomUUID()
      tokenRef.current = token
      setTrace([])
      setTraceStartedAt(Date.now())
      setSends((count) => count + 1)
      let streamed = ""
      const stopDelta = await listen<string>("chat:delta", (event) => {
        streamed += event.payload
        setMessages((prev) => {
          const last = prev[prev.length - 1]
          if (last?.role !== "assistant") {
            return [
              ...prev,
              { role: "assistant" as const, content: streamed, pending: true },
            ]
          }
          return [...prev.slice(0, -1), { ...last, content: streamed }]
        })
      })
      if (!mountedRef.current) {
        stopDelta()
        return
      }
      activeStopsRef.current.push(stopDelta)
      const stopTrace = await listen<Record<string, unknown>>(
        "chat:trace",
        (event) => {
          const value = event.payload
          const id = String(
            value.toolCallId ?? value.tool_call_id ?? crypto.randomUUID()
          )
          const stepTitle =
            typeof value.title === "string" ? value.title : undefined
          const raw = typeof value.status === "string" ? value.status : ""
          const status: TraceStep["status"] =
            raw === "completed"
              ? "done"
              : raw === "failed"
                ? "error"
                : "running"
          setTrace((steps) => {
            const at = steps.findIndex((step) => step.id === id)
            if (at === -1) {
              return [...steps, { id, title: stepTitle ?? "Tool", status }]
            }
            const next = [...steps]
            next[at] = {
              ...next[at],
              ...(stepTitle ? { title: stepTitle } : {}),
              status,
            }
            return next
          })
        }
      )
      if (!mountedRef.current) {
        stopTrace()
        stopActiveListeners()
        return
      }
      activeStopsRef.current.push(stopTrace)
      try {
        const mentionIds = meetingMentionIds(text)
        const prompt = stripMeetingMentions(text)
        // Ghost mode asks the backend for an in-memory private thread.
        const chatConversation = active ?? (ghostMode ? "private-new" : null)
        const answer =
          mentionIds.length > 0
            ? await api.chatSelectedStream(
                mentionIds,
                prompt,
                apiHistory,
                chatConversation,
                token
              )
            : await api.chatStream(
                null,
                prompt,
                apiHistory,
                null,
                chatConversation,
                token
              )
        if (!active && answer.conversation) {
          // First question minted the row; adopt it so later turns append, and
          // leave draft mode so `active` stops falling back to null.
          setDraft(false)
          setConversation(answer.conversation)
          if (!ghostMode) {
            list.reload()
          }
        }
        // A provider that ignored `stream` only answers once, at the end.
        setMessages((prev) => {
          const last = prev[prev.length - 1]
          if (last?.role !== "assistant") {
            return [
              ...prev,
              {
                role: "assistant" as const,
                content: answer.answer,
                sources: answer.sources,
              },
            ]
          }
          return [
            ...prev.slice(0, -1),
            {
              ...last,
              content: answer.answer,
              sources: answer.sources,
              pending: false,
            },
          ]
        })
      } catch (failure) {
        const message = String(failure)
        if (message.includes("stopped by user")) {
          if (streamed) {
            setMessages((prev) => {
              const last = prev[prev.length - 1]
              if (last?.role !== "assistant") {
                return prev
              }
              return [
                ...prev.slice(0, -1),
                { ...last, content: streamed, pending: false },
              ]
            })
          } else {
            setMessages((prev) =>
              prev[prev.length - 1]?.role === "assistant"
                ? prev.slice(0, -1)
                : prev
            )
          }
        } else {
          setError(message)
          // Drop the bubble the failed attempt opened.
          setMessages((prev) =>
            prev[prev.length - 1]?.role === "assistant"
              ? prev.slice(0, -1)
              : prev
          )
        }
      } finally {
        stopActiveListeners()
        if (tokenRef.current === token) {
          tokenRef.current = ""
        }
        setBusy(false)
      }
    },
    [active, busy, ghostMode, list, stopActiveListeners]
  )

  const ask = useCallback(
    (question: string) => {
      const text = question.trim()
      if (!text || busy) {
        return
      }
      const action = parseChatAction(text)
      if (action) {
        const pending = attachments
        const base = thread
        setAttachments([])
        setInput("")
        setError(null)
        setMessages([...base, { role: "user", content: text }])
        const lastAssistant = [...base]
          .reverse()
          .find((message) => message.role === "assistant")
        const targetIds = [
          ...new Set(
            (lastAssistant?.sources ?? []).map((source) => source.meetingId)
          ),
        ]
        setBusy(true)
        void (async () => {
          try {
            const reply = await executeChatAction(action, {
              meetingId: targetIds.length === 1 ? targetIds[0] : null,
              attachments: pending,
              lastAnswer: lastAssistant?.content,
              onNoteCreated: () => onOpenNotes?.(),
              t: (key, options) => String(t(key, options ?? {})),
              onImported: (id) => onOpenSource?.(id, null),
              onChanged: (id) => onOpenSource?.(id, null),
            })
            setMessages((prev) => [
              ...prev,
              { role: "assistant", content: reply },
            ])
          } catch (failure) {
            setError(String(failure))
          } finally {
            setBusy(false)
          }
        })()
        return
      }
      const full = appendAttachments(text, attachments)
      setAttachments([])
      const base = thread
      const history: ChatTurn[] = base.map((message) => ({
        role: message.role,
        content: message.content,
      }))
      return run(full, [...base, { role: "user", content: text }], history)
    },
    [attachments, busy, run, thread]
  )

  const copyMessage = (content: string) => {
    void navigator.clipboard
      .writeText(content)
      .then(() => toast.success(t("chat.copied")))
      .catch((failure) => setError(String(failure)))
  }

  const [applying, setApplying] = useState<string | null>(null)
  const singleSourceId = (record: MessageRecord): string | null => {
    const ids = [
      ...new Set((record.sources ?? []).map((source) => source.meetingId)),
    ]
    return ids.length === 1 ? ids[0] : null
  }
  const applyToNotes = useCallback(
    async (kind: "summary" | "enhanced" | "notes", index: number) => {
      const record = thread[index]
      const meetingId = record ? singleSourceId(record) : null
      if (!record || !meetingId) {
        return
      }
      const question =
        [...thread]
          .slice(0, index)
          .reverse()
          .find((message) => message.role === "user")?.content ?? record.content
      setApplying(`${index}:${kind}`)
      setError(null)
      try {
        await applyAnswerToNotes(kind, meetingId, question, record.content)
        toast.success(t("chat.applied"))
      } catch (failure) {
        setError(String(failure))
      } finally {
        setApplying(null)
      }
    },
    [t, thread]
  )

  const saveAsNote = useCallback(
    async (index: number) => {
      const record = thread[index]
      if (!record) {
        return
      }
      setApplying(`${index}:note`)
      setError(null)
      try {
        const note = await createStandaloneNote(record.content)
        toast.success(t("chat.noteCreated", { title: note.title }))
        onOpenNotes?.()
      } catch (failure) {
        setError(String(failure))
      } finally {
        setApplying(null)
      }
    },
    [onOpenNotes, t, thread]
  )

  // Editing happens inside the bubble. Saving cuts the stored branch, then the
  // stream command stores the edited question once with its new answer.
  const saveEdit = async () => {
    if (!editing || busy) {
      return
    }
    const text = editing.text.trim()
    if (!text) {
      return
    }
    const index = editing.index
    const base = thread.slice(0, index)
    try {
      if (active) {
        await api.chatTruncate(active, index)
      }
    } catch (failure) {
      setError(String(failure))
      return
    }
    setEditing(null)
    saved.setData([])
    const history: ChatTurn[] = base.map((message) => ({
      role: message.role,
      content: message.content,
    }))
    await run(text, [...base, { role: "user", content: text }], history)
  }

  // Retry drops the old answer and asks the same question again.
  const regenerate = async (userIndex: number) => {
    setEditing(null)
    setInput("")
    const question = thread[userIndex]
    if (!question || question.role !== "user" || busy) {
      return
    }
    const kept = thread.slice(0, userIndex + 1)
    const history: ChatTurn[] = thread
      .slice(0, userIndex)
      .map((message) => ({ role: message.role, content: message.content }))
    try {
      if (active) {
        await api.chatTruncate(active, userIndex)
      }
    } catch (failure) {
      setError(String(failure))
      return
    }
    saved.setData([])
    await run(question.content, kept, history)
  }

  // Any growth in the transcript: a new turn, more streamed text, or a trace.
  const revision = `${thread.length}:${thread.at(-1)?.content.length ?? 0}:${trace.length}:${busy ? 1 : 0}`

  const headerActions = (
    <div className="flex items-center gap-1.5">
      <Button variant="outline" size="sm" onClick={startConversation}>
        <Plus className="size-3.5" strokeWidth={2} />
        {t("chat.new")}
      </Button>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="outline"
            size="icon-sm"
            aria-label={ghostLabel}
            aria-pressed={ghostMode}
            className={
              ghostMode
                ? "border-primary/50 bg-primary/20 text-primary hover:bg-primary/25 hover:text-primary"
                : undefined
            }
            onClick={toggleGhostMode}
          >
            <Ghost className="size-3.5" strokeWidth={1.75} />
          </Button>
        </TooltipTrigger>
        <TooltipContent>{ghostLabel}</TooltipContent>
      </Tooltip>
    </div>
  )

  return (
    <>
      <div
        className={
          fill
            ? "flex h-full w-full flex-col gap-4"
            : "flex w-full flex-col gap-4"
        }
      >
        {threadOpen ? (
          <>
            <header className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                {renaming && active ? (
                  <input
                    autoFocus
                    value={titleDraft}
                    onChange={(event) => setTitleDraft(event.target.value)}
                    onBlur={() => void saveTitle()}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        void saveTitle()
                      }
                      if (event.key === "Escape") {
                        setRenaming(false)
                      }
                    }}
                    aria-label={t("chat.rename")}
                    className="w-full min-w-0 bg-transparent font-serif text-3xl leading-[1.1] tracking-[-0.01em] outline-none"
                  />
                ) : (
                  <button
                    type="button"
                    disabled={!active}
                    onClick={() => {
                      if (!active) {
                        return
                      }
                      setTitleDraft(title)
                      setRenaming(true)
                    }}
                    className={cn(
                      "group flex min-w-0 items-center gap-2 text-left",
                      active && "cursor-text"
                    )}
                  >
                    <span className="truncate font-serif text-3xl leading-[1.1] tracking-[-0.01em]">
                      {title}
                    </span>
                    {active ? (
                      <Pencil
                        className="size-3.5 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-70"
                        strokeWidth={1.75}
                      />
                    ) : null}
                  </button>
                )}
                {ghostMode ? (
                  <span className="mt-1.5 inline-flex items-center gap-1 rounded-full border border-primary/30 bg-primary/10 px-2 py-0.5 text-2xs font-medium text-primary">
                    <Ghost className="size-3" strokeWidth={1.75} />
                    {ghostLabel}
                  </span>
                ) : null}
                <p className="mt-1 text-xs text-muted-foreground">
                  {ghostMode
                    ? ghostHint
                    : current
                      ? formatDate(current.updatedAt, i18n.language)
                      : t("chat.subtitle")}
                </p>
              </div>

              {titlebarEnd ? null : headerActions}
            </header>

            {thread.length === 0 ? (
              <div
                className={cn(
                  "flex flex-col items-center justify-center gap-6 px-1 text-center",
                  fill ? "min-h-0 flex-1" : "h-[420px]"
                )}
              >
                <div className="space-y-2">
                  <p className="flex items-center justify-center gap-2 font-serif text-2xl leading-none">
                    <OataraMark className="size-4 text-primary" />
                    {t("chat.emptyTitle")}
                  </p>
                  <p className="mx-auto max-w-[46ch] text-xs leading-relaxed text-muted-foreground">
                    {t("meeting.askEmptyAll")}
                  </p>
                </div>
                <div className="grid w-full max-w-xl gap-2 text-left sm:grid-cols-2">
                  {[
                    t("meeting.askSuggest1"),
                    t("meeting.askSuggest2"),
                    t("meeting.askSuggest3"),
                    t("chat.suggest4"),
                  ].map((suggestion) => (
                    <button
                      key={suggestion}
                      type="button"
                      onClick={() => void ask(suggestion)}
                      className="group flex items-center justify-between gap-3 rounded-xl border border-border/70 bg-card/30 px-3.5 py-3 text-left text-xs transition-colors hover:border-border hover:bg-card/60"
                    >
                      <span className="min-w-0">{suggestion}</span>
                      <ArrowUpRight
                        className="size-3.5 shrink-0 text-muted-foreground/50 transition-colors group-hover:text-foreground"
                        strokeWidth={1.75}
                      />
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <MessageScrollerProvider
                autoScroll
                defaultScrollPosition="last-anchor"
              >
                <ScrollerSync revision={revision} send={sends} />
                <MessageScroller
                  className={
                    fill ? "min-h-0 flex-1" : "h-[420px] min-h-[160px]"
                  }
                >
                  <MessageScrollerViewport>
                    <MessageScrollerContent className="gap-1 pb-2">
                      {thread.map((message, index) => {
                        const isUser = message.role === "user"
                        const isLast = index === thread.length - 1
                        const isEditing = editing?.index === index
                        return (
                          <MessageScrollerItem
                            key={index}
                            messageId={String(index)}
                            scrollAnchor={isLast}
                          >
                            <ContextMenu>
                              <ContextMenuTrigger asChild>
                                <Message align={isUser ? "end" : "start"}>
                                  <MessageContent
                                    className={isUser ? "items-end" : undefined}
                                  >
                                    {!isUser && isLast && trace.length > 0 ? (
                                      <ThinkingBlock
                                        steps={trace}
                                        pending={busy}
                                        startedAt={traceStartedAt}
                                      />
                                    ) : null}

                                    {isEditing ? (
                                      <div className="w-full rounded-2xl border border-ring bg-background p-3">
                                        <textarea
                                          autoFocus
                                          aria-label={t("chat.edit")}
                                          value={editing.text}
                                          onChange={(event) =>
                                            setEditing({
                                              index,
                                              text: event.target.value,
                                            })
                                          }
                                          onKeyDown={(event) => {
                                            if (
                                              event.key === "Enter" &&
                                              (event.metaKey || event.ctrlKey)
                                            ) {
                                              void saveEdit()
                                            }
                                            if (event.key === "Escape") {
                                              setEditing(null)
                                            }
                                          }}
                                          rows={Math.min(
                                            10,
                                            Math.max(
                                              2,
                                              editing.text.split("\n").length +
                                                1
                                            )
                                          )}
                                          className="w-full resize-none bg-transparent text-sm leading-relaxed outline-none"
                                        />
                                        <div className="mt-2 flex items-center justify-end gap-2">
                                          <Button
                                            variant="ghost"
                                            size="sm"
                                            onClick={() => setEditing(null)}
                                          >
                                            {t("common.cancel")}
                                          </Button>
                                          <Button
                                            size="sm"
                                            disabled={
                                              !editing.text.trim() || busy
                                            }
                                            onClick={() => void saveEdit()}
                                          >
                                            {t("chat.saveNow")}
                                          </Button>
                                        </div>
                                      </div>
                                    ) : message.role === "assistant" ? (
                                      message.pending &&
                                      message.content === "" &&
                                      trace.length === 0 ? (
                                        <div className="flex items-center gap-2 text-sm text-muted-foreground">
                                          <OataraMark className="thinking-mark size-4 text-primary" />
                                          <span className="shimmer">
                                            {t("meeting.askThinking")}
                                          </span>
                                        </div>
                                      ) : (
                                        <div data-selectable>
                                          <NoteBody
                                            source={message.content}
                                            className="text-sm"
                                            streaming={message.pending === true}
                                          />
                                          {message.pending ? (
                                            <span
                                              aria-hidden
                                              className="ml-0.5 inline-block h-3.5 w-1.5 animate-pulse rounded-[1px] bg-primary align-middle"
                                            />
                                          ) : null}
                                        </div>
                                      )
                                    ) : (
                                      <div
                                        data-selectable
                                        className="max-w-[80%] rounded-2xl bg-secondary px-4 py-2.5 text-sm leading-relaxed whitespace-pre-wrap"
                                      >
                                        {message.content}
                                      </div>
                                    )}

                                    {message.sources &&
                                    message.sources.length > 0 ? (
                                      <SourcesPopover
                                        sources={message.sources}
                                        onJump={onOpenSource}
                                      />
                                    ) : null}

                                    {message.pending || isEditing ? null : (
                                      <MessageFooter className="gap-0.5 opacity-50 transition-opacity group-hover/message:opacity-100 focus-within:opacity-100">
                                        <Tooltip>
                                          <TooltipTrigger asChild>
                                            <Button
                                              variant="ghost"
                                              size="icon-sm"
                                              className="size-7 text-muted-foreground"
                                              aria-label={t("chat.copy")}
                                              onClick={() =>
                                                copyMessage(message.content)
                                              }
                                            >
                                              <Copy
                                                className="size-3.5"
                                                strokeWidth={1.75}
                                              />
                                            </Button>
                                          </TooltipTrigger>
                                          <TooltipContent>
                                            {t("chat.copy")}
                                          </TooltipContent>
                                        </Tooltip>
                                        {isUser ? (
                                          <Tooltip>
                                            <TooltipTrigger asChild>
                                              <Button
                                                variant="ghost"
                                                size="icon-sm"
                                                className="size-7 text-muted-foreground"
                                                aria-label={t("chat.edit")}
                                                onClick={() => {
                                                  setEditing({
                                                    index,
                                                    text: message.content,
                                                  })
                                                }}
                                              >
                                                <Pencil
                                                  className="size-3.5"
                                                  strokeWidth={1.75}
                                                />
                                              </Button>
                                            </TooltipTrigger>
                                            <TooltipContent>
                                              {t("chat.edit")}
                                            </TooltipContent>
                                          </Tooltip>
                                        ) : null}
                                        <Tooltip>
                                          <TooltipTrigger asChild>
                                            <Button
                                              variant="ghost"
                                              size="icon-sm"
                                              className="size-7 text-muted-foreground"
                                              aria-label={t("chat.retry")}
                                              onClick={() =>
                                                void regenerate(
                                                  isUser ? index : index - 1
                                                )
                                              }
                                            >
                                              <RotateCcw
                                                className="size-3.5"
                                                strokeWidth={1.75}
                                              />
                                            </Button>
                                          </TooltipTrigger>
                                          <TooltipContent>
                                            {t("chat.retry")}
                                          </TooltipContent>
                                        </Tooltip>
                                      </MessageFooter>
                                    )}
                                    {!message.pending &&
                                    !isEditing &&
                                    message.role === "assistant" ? (
                                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                                        {singleSourceId(message)
                                          ? (
                                              [
                                                [
                                                  "summary",
                                                  "chat.applySummary",
                                                ],
                                                [
                                                  "enhanced",
                                                  "chat.applyEnhanced",
                                                ],
                                                ["notes", "chat.applyNotes"],
                                              ] as const
                                            ).map(([kind, labelKey]) => (
                                              <Button
                                                key={kind}
                                                type="button"
                                                variant="outline"
                                                size="sm"
                                                className="h-7 rounded-full px-2.5 text-xs"
                                                disabled={applying !== null}
                                                onClick={() =>
                                                  void applyToNotes(kind, index)
                                                }
                                              >
                                                {t(labelKey)}
                                              </Button>
                                            ))
                                          : null}
                                        <Button
                                          type="button"
                                          variant="outline"
                                          size="sm"
                                          className="h-7 rounded-full px-2.5 text-xs"
                                          disabled={applying !== null}
                                          onClick={() => void saveAsNote(index)}
                                        >
                                          {t("chat.saveAsNote")}
                                        </Button>
                                      </div>
                                    ) : null}
                                  </MessageContent>
                                </Message>
                              </ContextMenuTrigger>
                              <ContextMenuContent>
                                <ContextMenuItem
                                  onSelect={() => copyMessage(message.content)}
                                >
                                  {t("chat.copy")}
                                </ContextMenuItem>
                                {isUser ? (
                                  <ContextMenuItem
                                    onSelect={() =>
                                      setEditing({
                                        index,
                                        text: message.content,
                                      })
                                    }
                                  >
                                    {t("chat.edit")}
                                  </ContextMenuItem>
                                ) : null}
                                <ContextMenuItem
                                  onSelect={() =>
                                    void regenerate(isUser ? index : index - 1)
                                  }
                                >
                                  {t("chat.retry")}
                                </ContextMenuItem>
                                {!isUser ? (
                                  <ContextMenuItem
                                    onSelect={() => {
                                      const question =
                                        thread
                                          .slice(0, index)
                                          .reverse()
                                          .find((m) => m.role === "user")
                                          ?.content ?? "Chat answer"
                                      void api
                                        .exportAnswerPDF(
                                          question,
                                          message.content
                                        )
                                        .then((savedPath) => {
                                          if (savedPath) {
                                            toast.success("PDF saved", {
                                              description: savedPath,
                                            })
                                          }
                                        })
                                        .catch((failure: unknown) =>
                                          toast.error(String(failure))
                                        )
                                    }}
                                  >
                                    Export PDF
                                  </ContextMenuItem>
                                ) : null}
                                {message.sources &&
                                message.sources.length > 0 ? (
                                  <>
                                    <ContextMenuSeparator />
                                    <ContextMenuItem disabled>
                                      {t("meeting.askSources")}
                                    </ContextMenuItem>
                                  </>
                                ) : null}
                              </ContextMenuContent>
                            </ContextMenu>
                          </MessageScrollerItem>
                        )
                      })}
                      <MessageScrollerItem scrollAnchor />
                    </MessageScrollerContent>
                  </MessageScrollerViewport>
                  <MessageScrollerButton behavior="smooth" />
                </MessageScroller>
              </MessageScrollerProvider>
            )}

            {error ? (
              <Alert variant="destructive">
                <AlertTitle>{error}</AlertTitle>
              </Alert>
            ) : null}

            <AttachmentChips
              attachments={attachments}
              onRemove={(index) =>
                setAttachments((prev) => prev.filter((_, i) => i !== index))
              }
            />
            <MentionMenu
              input={input}
              meetings={meetingList.data ?? []}
              onPick={(next) => setInput(next)}
            />
            <form
              onSubmit={(event) => {
                event.preventDefault()
                void ask(input)
              }}
              className="relative flex items-end gap-2 rounded-3xl border border-border/70 bg-popover p-1.5 pl-4 shadow-sm"
            >
              <AttachButton
                onFiles={async (files) => {
                  const read = await readAttachments(files)
                  if (read.length > 0) {
                    setAttachments((prev) => [...prev, ...read])
                  }
                }}
              />
              <ComposerTextarea
                ref={composer}
                value={input}
                onChange={(event) => setInput(event.target.value)}
                placeholder={t("meeting.askPlaceholder")}
                aria-label={t("meeting.askPlaceholder")}
                className="min-h-8 min-w-0 flex-1 bg-transparent py-1.5 text-sm leading-5 outline-none placeholder:text-muted-foreground"
              />
              <VoiceButton />
              {settings && onSettings ? (
                <ModelPanel
                  iconOnly
                  settings={settings}
                  onSelect={async ({ agent, provider, modelId }) => {
                    const next = agent
                      ? applyAgentSelection(settings, agent, modelId)
                      : applyProviderSelection(
                          settings,
                          provider ?? "",
                          modelId
                        )
                    await onSettings(next)
                  }}
                  onEffort={async (effort) => {
                    await onSettings({ ...settings, thinkingEffort: effort })
                  }}
                  onFavorites={async (favorites) => {
                    await onSettings({ ...settings, favoriteModels: favorites })
                  }}
                />
              ) : null}
              {busy ? (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="destructive"
                      aria-label={t("chat.stopGenerating")}
                      className="rounded-full"
                      onClick={() => void api.cancelChat(tokenRef.current)}
                    >
                      <Square className="size-3.5" strokeWidth={2} />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>{t("chat.stopGenerating")}</TooltipContent>
                </Tooltip>
              ) : (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      type="submit"
                      size="icon-sm"
                      disabled={input.trim().length === 0}
                      aria-label={t("meeting.askSend")}
                      className="rounded-full"
                    >
                      <ArrowUp className="size-3.5" strokeWidth={2} />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>{t("meeting.askSend")}</TooltipContent>
                </Tooltip>
              )}
            </form>
          </>
        ) : (
          <>
            <header className="flex flex-col gap-1">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <h1 className="font-serif text-3xl leading-[1.1] tracking-[-0.01em]">
                    {t("nav.chat")}
                  </h1>
                  {conversations.length > 0 ? (
                    <span className="rounded-full border border-border/70 bg-muted/40 px-2.5 py-0.5 font-mono text-xs text-muted-foreground tabular-nums">
                      {conversations.length}
                    </span>
                  ) : null}
                </div>
                <div className="flex min-w-0 items-center gap-2">
                  <ExpandableSearch
                    value={query}
                    onChange={(value) => {
                      setQuery(value)
                      setPage(1)
                    }}
                    placeholder={t("chat.searchHistory")}
                    ariaLabel={t("chat.searchHistory")}
                  />
                  {titlebarEnd ? null : headerActions}
                </div>
              </div>
              <p className="-mt-2 text-xs text-muted-foreground">
                {t("chat.historyDescription")}
              </p>
            </header>
            <div className="min-h-0 flex-1 overflow-y-auto">
              {list.loading ? (
                <p className="py-4 text-sm text-muted-foreground">
                  {t("common.loading")}…
                </p>
              ) : filteredConversations.length === 0 ? (
                <div className="flex h-full items-center justify-center py-16 text-center">
                  <div className="max-w-xs">
                    <p className="font-serif text-xl">
                      {t("chat.historyEmpty")}
                    </p>
                    <p className="mt-2 text-sm text-muted-foreground">
                      {t("chat.historyDescription")}
                    </p>
                  </div>
                </div>
              ) : (
                pageRows.map((entry) => {
                  const folder = (folders.data ?? []).find(
                    (item) => item.id === entry.folderId
                  )
                  return (
                    <ContextMenu key={entry.id}>
                      <ContextMenuTrigger asChild>
                        <div className="group flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-muted-foreground transition-colors hover:bg-sidebar-accent/60 hover:text-sidebar-foreground">
                          {listRenaming === entry.id ? (
                            <div className="flex min-w-0 flex-1 items-center gap-2">
                              {entry.pinned ? (
                                <Pin
                                  className="size-3.5 shrink-0 text-primary"
                                  strokeWidth={2}
                                />
                              ) : null}
                              <span className="min-w-0 flex-1">
                                <input
                                  value={listTitle}
                                  autoFocus
                                  onChange={(event) =>
                                    setListTitle(event.target.value)
                                  }
                                  onBlur={() => saveListTitle(entry)}
                                  onKeyDown={(event) => {
                                    if (event.key === "Enter") {
                                      saveListTitle(entry)
                                    }
                                    if (event.key === "Escape") {
                                      setListRenaming(null)
                                    }
                                  }}
                                  className="w-full min-w-0 rounded border border-border bg-background px-1.5 py-0.5 text-sm outline-none"
                                  aria-label={t("chat.rename")}
                                />
                                <span className="mt-0.5 flex items-center gap-2 text-2xs">
                                  {folder ? (
                                    <span className="inline-flex items-center gap-1">
                                      <span
                                        aria-hidden
                                        className="size-1.5 rounded-full"
                                        style={{
                                          background: "var(--muted-foreground)",
                                        }}
                                      />
                                      {folder.name}
                                    </span>
                                  ) : null}
                                  <span>
                                    {formatDate(entry.updatedAt, i18n.language)}
                                  </span>
                                </span>
                              </span>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => openConversation(entry.id)}
                              className="flex min-w-0 flex-1 items-center gap-2 text-left"
                            >
                              {entry.pinned ? (
                                <Pin
                                  className="size-3.5 shrink-0 text-primary"
                                  strokeWidth={2}
                                />
                              ) : null}
                              <span className="min-w-0 flex-1">
                                <span className="block truncate text-sm font-medium text-foreground">
                                  {entry.title}
                                </span>
                                <span className="mt-0.5 flex items-center gap-2 text-2xs">
                                  {folder ? (
                                    <span className="inline-flex items-center gap-1">
                                      <span
                                        aria-hidden
                                        className="size-1.5 rounded-full"
                                        style={{
                                          background: "var(--muted-foreground)",
                                        }}
                                      />
                                      {folder.name}
                                    </span>
                                  ) : null}
                                  <span>
                                    {formatDate(entry.updatedAt, i18n.language)}
                                  </span>
                                </span>
                              </span>
                            </button>
                          )}
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Button
                                variant="ghost"
                                size="icon-sm"
                                className="size-7 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                                aria-label={
                                  entry.pinned ? t("chat.unpin") : t("chat.pin")
                                }
                                onClick={() =>
                                  void runConversation(
                                    api.pinChatConversation(
                                      entry.id,
                                      !entry.pinned
                                    )
                                  )
                                }
                              >
                                {entry.pinned ? (
                                  <PinOff
                                    className="size-3.5"
                                    strokeWidth={1.75}
                                  />
                                ) : (
                                  <Pin
                                    className="size-3.5"
                                    strokeWidth={1.75}
                                  />
                                )}
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent>
                              {entry.pinned ? t("chat.unpin") : t("chat.pin")}
                            </TooltipContent>
                          </Tooltip>
                          <DropdownMenu>
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <DropdownMenuTrigger asChild>
                                  <Button
                                    variant="ghost"
                                    size="icon-sm"
                                    className="size-7 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                                    aria-label={t("meeting.more", {
                                      defaultValue: "More",
                                    })}
                                  >
                                    <MoreHorizontal
                                      className="size-3.5"
                                      strokeWidth={1.75}
                                    />
                                  </Button>
                                </DropdownMenuTrigger>
                              </TooltipTrigger>
                              <TooltipContent>
                                {t("meeting.more", { defaultValue: "More" })}
                              </TooltipContent>
                            </Tooltip>
                            <DropdownMenuContent
                              align="end"
                              className="min-w-40"
                            >
                              <DropdownMenuItem
                                onSelect={() => {
                                  setListRenaming(entry.id)
                                  setListTitle(entry.title)
                                }}
                              >
                                {t("chat.rename")}
                              </DropdownMenuItem>
                              <DropdownMenuSub>
                                <DropdownMenuSubTrigger>
                                  {t("chat.tag")}
                                </DropdownMenuSubTrigger>
                                <DropdownMenuSubContent>
                                  <DropdownMenuItem
                                    onSelect={() =>
                                      void runConversation(
                                        api.setChatFolder(entry.id, null)
                                      )
                                    }
                                  >
                                    <span className="flex-1">
                                      {t("chat.noTag")}
                                    </span>
                                    {entry.folderId === null ? (
                                      <Check
                                        className="size-3.5"
                                        strokeWidth={2}
                                      />
                                    ) : null}
                                  </DropdownMenuItem>
                                  {(folders.data ?? []).map((choice) => (
                                    <DropdownMenuItem
                                      key={choice.id}
                                      onSelect={() =>
                                        void runConversation(
                                          api.setChatFolder(entry.id, choice.id)
                                        )
                                      }
                                    >
                                      <span className="flex-1">
                                        {choice.name}
                                      </span>
                                      {entry.folderId === choice.id ? (
                                        <Check
                                          className="size-3.5"
                                          strokeWidth={2}
                                        />
                                      ) : null}
                                    </DropdownMenuItem>
                                  ))}
                                </DropdownMenuSubContent>
                              </DropdownMenuSub>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem
                                variant="destructive"
                                onSelect={() => setDeleting(entry)}
                              >
                                {t("common.delete")}
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </div>
                      </ContextMenuTrigger>
                      <ContextMenuContent>
                        <ContextMenuItem
                          onSelect={() =>
                            void runConversation(
                              api.pinChatConversation(entry.id, !entry.pinned)
                            )
                          }
                        >
                          {entry.pinned ? t("chat.unpin") : t("chat.pin")}
                        </ContextMenuItem>
                        <ContextMenuItem
                          onSelect={() => {
                            setListRenaming(entry.id)
                            setListTitle(entry.title)
                          }}
                        >
                          {t("chat.rename")}
                        </ContextMenuItem>
                        <ContextMenuSeparator />
                        <ContextMenuItem
                          variant="destructive"
                          onSelect={() => setDeleting(entry)}
                        >
                          {t("common.delete")}
                        </ContextMenuItem>
                      </ContextMenuContent>
                    </ContextMenu>
                  )
                })
              )}
            </div>
            {filteredConversations.length > PAGE_SIZE ? (
              <ListPagination
                page={safePage}
                pageCount={pageCount}
                total={filteredConversations.length}
                onPageChange={setPage}
              />
            ) : null}
          </>
        )}
      </div>
      {titlebarEnd ? createPortal(headerActions, titlebarEnd) : null}
      <AlertDialog
        open={deleting !== null}
        onOpenChange={(next) => {
          if (!next) {
            setDeleting(null)
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("chat.deleteConversation", {
                title: deleting?.title ?? "",
              })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("common.confirm")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (deleting) {
                  const id = deleting.id
                  setDeleting(null)
                  void runConversation(api.deleteChatConversation(id))
                }
              }}
            >
              {t("common.delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

/**
 * Keeps the transcript pinned while content grows. The provider handles new
 * items; this covers text that arrives after the first measure, such as a
 * diagram finishing or a long answer still streaming.
 */
function ScrollerSync({ revision, send }: { revision: string; send: number }) {
  const { scrollToEnd } = useMessageScroller()
  const { end } = useMessageScrollerScrollable()
  const previous = useRef("")
  useEffect(() => {
    if (previous.current === revision) {
      return
    }
    const first = previous.current === ""
    previous.current = revision
    if (first || end) {
      scrollToEnd({ behavior: "auto" })
    }
  }, [end, revision, scrollToEnd])

  // Sending is an explicit request to see the answer, wherever the reader was.
  useEffect(() => {
    if (send === 0) {
      return
    }
    scrollToEnd({ behavior: "auto" })
  }, [send, scrollToEnd])
  return null
}
/** A stored row back into the shape the list renders. */
function fromStored(turn: StoredTurn): MessageRecord {
  let sources: ChatSource[] | undefined
  if (turn.sources) {
    try {
      sources = JSON.parse(turn.sources) as ChatSource[]
    } catch {
      sources = undefined
    }
  }
  return { role: turn.role, content: turn.content, sources }
}
