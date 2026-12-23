import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { createPortal } from "react-dom"
import {
  ArrowUp,
  ArrowUpRight,
  Copy,
  Ghost,
  History,
  Pencil,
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
import { ChatHistoryDialog } from "@/components/chat-history-dialog"
import { ComposerTextarea } from "@/components/composer-textarea"
import { ModelPanel } from "@/components/model-panel"
import { OataraMark } from "@/components/oatara-mark"
import { NoteBody } from "@/components/note-body"
import { Alert, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { ButtonGroup } from "@/components/ui/button-group"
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

interface ChatPanelProps {
  /** Fill the parent height and pin the composer to the bottom. */
  fill?: boolean
  /** When set, the composer carries the same model chip as the Ask bar. */
  settings?: Settings
  onSettings?: (next: Settings) => Promise<unknown>
  onOpenSource?: (meetingId: string, startMs: number | null) => void
  onOpenNotes?: () => void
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
  const [showHistory, setShowHistory] = useState(false)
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

  // Conversations are rows, so the history list has something to show and a
  // restart can reopen the last one.
  const list = useQuery(
    () => api.chatConversations(null, null).catch(() => [] as Conversation[]),
    []
  )
  const meetingList = useQuery(
    () =>
      typeof api.listMeetings === "function"
        ? api.listMeetings("").catch(() => [])
        : Promise.resolve([]),
    []
  )
  const conversations = list.data ?? []

  // Opening the newest conversation is the default view. `draft` distinguishes
  // "New chat" (explicitly empty) from "nothing chosen yet" (fall back newest).
  const [draft, setDraft] = useState(false)
  const [ghostMode, setGhostMode] = useState(false)
  const ghostLabel = t("chat.ghost", { defaultValue: "Ghost mode" })
  const ghostHint = t("chat.ghostHint", {
    defaultValue: "Private mode. Chats stay in memory and are not saved.",
  })
  const active = draft ? null : (conversation ?? conversations[0]?.id ?? null)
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
    setMessages([])
    // `useQuery` keeps the old rows until the new load lands; clear them so the
    // previous conversation never flashes.
    saved.setData([])
    setError(null)
    setShowHistory(false)
  }

  const startConversation = () => {
    setEditing(null)
    setTrace([])
    setDraft(true)
    setConversation(null)
    setMessages([])
    saved.setData([])
    setError(null)
    setShowHistory(false)
  }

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
      <ButtonGroup>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="outline"
              size="sm"
              className="gap-1.5"
              onClick={() => setShowHistory(true)}
            >
              <History className="size-3.5" strokeWidth={1.75} />
              {t("chat.history")}
              {conversations.length > 0 ? (
                <span className="text-2xs tabular-nums opacity-70">
                  {conversations.length}
                </span>
              ) : null}
            </Button>
          </TooltipTrigger>
          <TooltipContent>{t("chat.historyTitle")}</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="outline"
              size="icon-sm"
              aria-label={t("chat.new")}
              onClick={startConversation}
            >
              <Plus className="size-3.5" strokeWidth={2} />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{t("chat.new")}</TooltipContent>
        </Tooltip>
      </ButtonGroup>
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
              className={fill ? "min-h-0 flex-1" : "h-[420px] min-h-[160px]"}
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
                                          editing.text.split("\n").length + 1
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
                                        disabled={!editing.text.trim() || busy}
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
                                            ["summary", "chat.applySummary"],
                                            ["enhanced", "chat.applyEnhanced"],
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
                                  setEditing({ index, text: message.content })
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
                                    .exportAnswerPDF(question, message.content)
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
                            {message.sources && message.sources.length > 0 ? (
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
                  : applyProviderSelection(settings, provider ?? "", modelId)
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

        <ChatHistoryDialog
          open={showHistory}
          onOpenChange={setShowHistory}
          conversations={conversations}
          activeId={active}
          onOpen={openConversation}
          onChanged={() => {
            // Pinning reorders the list. Hold the open thread in place so a
            // reload cannot swap what the page is showing.
            if (conversation === null && active) {
              setConversation(active)
            }
            list.reload()
          }}
          onDeleted={(id) => {
            if (id === active) {
              startConversation()
            }
          }}
        />
      </div>
      {titlebarEnd ? createPortal(headerActions, titlebarEnd) : null}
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
