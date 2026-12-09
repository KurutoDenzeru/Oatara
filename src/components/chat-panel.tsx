import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  ArrowUp,
  ArrowUpRight,
  CheckCircle2,
  Copy,
  History,
  Pencil,
  Plus,
  RotateCcw,
  Square,
  Wrench,
} from "lucide-react"
import { useTranslation } from "react-i18next"

import { ChatHistoryDialog } from "@/components/chat-history-dialog"
import { ModelPanel } from "@/components/model-panel"
import { MuesliMark } from "@/components/muesli-mark"
import { NoteBody } from "@/components/note-body"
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
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "@/components/ui/trace"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { listen } from "@tauri-apps/api/event"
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
import { applyProviderSelection } from "@/lib/ai"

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
}

/**
 * Chat across the whole library. A single meeting gets the Ask bar on its own
 * page instead, so this panel never takes a meeting scope.
 */
export function ChatPanel({
  fill = false,
  settings,
  onSettings,
}: ChatPanelProps) {
  const { t, i18n } = useTranslation()
  const [messages, setMessages] = useState<MessageRecord[]>([])
  const [input, setInput] = useState("")
  const [busy, setBusy] = useState(false)
  const tokenRef = useRef("")
  const [error, setError] = useState<string | null>(null)
  const [conversation, setConversation] = useState<string | null>(null)
  const [showHistory, setShowHistory] = useState(false)
  const [editing, setEditing] = useState<{
    index: number
    text: string
  } | null>(null)
  const [trace, setTrace] = useState<TraceStep[]>([])
  const [renaming, setRenaming] = useState(false)
  const [titleDraft, setTitleDraft] = useState("")
  // A send always returns to the latest, even when the reader scrolled up.
  const [sends, setSends] = useState(0)
  const composer = useRef<HTMLInputElement>(null)

  // Conversations are rows, so the history list has something to show and a
  // restart can reopen the last one.
  const list = useQuery(
    () => api.chatConversations(null, null).catch(() => [] as Conversation[]),
    []
  )
  const conversations = list.data ?? []

  // Opening the newest conversation is the default view. `draft` distinguishes
  // "New chat" (explicitly empty) from "nothing chosen yet" (fall back newest).
  const [draft, setDraft] = useState(false)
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
      setSends((count) => count + 1)
      let streamed = ""
      const stopDelta = await listen<string>("chat:delta", (event) => {
        streamed += event.payload
        setMessages((current) => {
          const last = current[current.length - 1]
          if (last?.role !== "assistant") {
            return [
              ...current,
              { role: "assistant" as const, content: streamed, pending: true },
            ]
          }
          return [...current.slice(0, -1), { ...last, content: streamed }]
        })
      })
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
      try {
        const answer = await api.chatStream(
          null,
          text,
          apiHistory,
          null,
          active,
          token
        )
        if (!active && answer.conversation) {
          // First question minted the row; adopt it so later turns append, and
          // leave draft mode so `active` stops falling back to null.
          setDraft(false)
          setConversation(answer.conversation)
          list.reload()
        }
        // A provider that ignored `stream` only answers once, at the end.
        setMessages((current) => {
          const last = current[current.length - 1]
          if (last?.role !== "assistant") {
            return [
              ...current,
              {
                role: "assistant" as const,
                content: answer.answer,
                sources: answer.sources,
              },
            ]
          }
          return [
            ...current.slice(0, -1),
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
            setMessages((current) => {
              const last = current[current.length - 1]
              if (last?.role !== "assistant") {
                return current
              }
              return [
                ...current.slice(0, -1),
                { ...last, content: streamed, pending: false },
              ]
            })
          } else {
            setMessages((current) =>
              current[current.length - 1]?.role === "assistant"
                ? current.slice(0, -1)
                : current
            )
          }
        } else {
          setError(message)
          // Drop the bubble the failed attempt opened.
          setMessages((current) =>
            current[current.length - 1]?.role === "assistant"
              ? current.slice(0, -1)
              : current
          )
        }
      } finally {
        stopDelta()
        stopTrace()
        setBusy(false)
      }
    },
    [active, busy, list]
  )

  const ask = useCallback(
    (question: string) => {
      const text = question.trim()
      if (!text || busy) {
        return
      }
      const base = thread
      const history: ChatTurn[] = base.map((message) => ({
        role: message.role,
        content: message.content,
      }))
      return run(text, [...base, { role: "user", content: text }], history)
    },
    [busy, run, thread]
  )

  const copyMessage = (content: string) => {
    void navigator.clipboard
      .writeText(content)
      .then(() => toast.success(t("chat.copied")))
      .catch((failure) => setError(String(failure)))
  }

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

  return (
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
          <p className="mt-1 text-xs text-muted-foreground">
            {current
              ? formatDate(current.updatedAt, i18n.language)
              : t("chat.subtitle")}
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                className="h-7 gap-1.5 text-xs text-muted-foreground"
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
                variant="ghost"
                size="icon-sm"
                aria-label={t("chat.new")}
                onClick={startConversation}
              >
                <Plus className="size-3.5" strokeWidth={2} />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{t("chat.new")}</TooltipContent>
          </Tooltip>
        </div>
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
              <MuesliMark className="size-4 text-primary" />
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
        <MessageScrollerProvider autoScroll defaultScrollPosition="last-anchor">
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
                                <TraceSummary steps={trace} pending={busy} />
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
                                message.pending && message.content === "" ? (
                                  <div className="flex items-center gap-2 text-sm text-muted-foreground">
                                    <MuesliMark className="thinking-mark size-4 text-primary" />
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

                              {message.sources && message.sources.length > 0 ? (
                                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                                  <span className="text-2xs text-muted-foreground">
                                    {t("meeting.askSources")}
                                  </span>
                                  {message.sources.map((source, index) => (
                                    <span
                                      key={`${source.meetingId}-${source.startMs ?? 0}`}
                                      className="flex items-center gap-3 font-mono text-2xs text-muted-foreground tabular-nums"
                                    >
                                      {index > 0 ? <span>·</span> : null}
                                      {source.title}
                                      {source.startMs !== null
                                        ? ` ${formatSeconds(source.startMs)}`
                                        : ""}
                                    </span>
                                  ))}
                                </div>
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

      <form
        onSubmit={(event) => {
          event.preventDefault()
          void ask(input)
        }}
        className="flex items-center gap-2 rounded-full border border-border/70 bg-popover p-1.5 pl-4 shadow-sm"
      >
        <input
          ref={composer}
          value={input}
          onChange={(event) => setInput(event.target.value)}
          placeholder={t("meeting.askPlaceholder")}
          aria-label={t("meeting.askPlaceholder")}
          className="h-8 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
        />
        {settings && onSettings ? (
          <ModelPanel
            settings={settings}
            onSelect={async ({ provider, command, modelId }) => {
              const next =
                provider === "acp"
                  ? {
                      ...settings,
                      aiProvider: "acp" as const,
                      aiAcpCommand: command ?? settings.aiAcpCommand,
                      aiModel: modelId,
                    }
                  : applyProviderSelection(settings, provider, modelId)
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
        ) : (
          <Button
            type="submit"
            size="icon-sm"
            disabled={input.trim().length === 0}
            aria-label={t("meeting.askSend")}
            className="rounded-full"
          >
            <ArrowUp className="size-3.5" strokeWidth={2} />
          </Button>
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

function TraceSummary({
  steps,
  pending,
}: {
  steps: TraceStep[]
  pending: boolean
}) {
  const { t } = useTranslation()
  if (steps.length === 0) {
    return null
  }
  const running = steps.find((step) => step.status === "running")
  const summary =
    pending && running
      ? running.title
      : t("chat.usedTools", { count: steps.length })
  return (
    <TraceCollapsible>
      <TraceCollapsibleTrigger>
        <TraceTitle className={pending && running ? "shimmer" : undefined}>
          {summary}
        </TraceTitle>
      </TraceCollapsibleTrigger>
      <TraceCollapsibleContent>
        <Trace className="mt-1.5 border-l border-border/60 pl-3">
          {steps.map((step) => (
            <TraceLine
              key={step.id}
              status={
                step.status === "running"
                  ? "running"
                  : step.status === "error"
                    ? "error"
                    : undefined
              }
            >
              <TraceIcon>
                {step.status === "done" ? (
                  <CheckCircle2 strokeWidth={1.75} />
                ) : (
                  <Wrench strokeWidth={1.75} />
                )}
              </TraceIcon>
              <TraceTitle>{step.title}</TraceTitle>
            </TraceLine>
          ))}
        </Trace>
      </TraceCollapsibleContent>
    </TraceCollapsible>
  )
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

function formatSeconds(ms: number) {
  const total = Math.max(0, Math.floor(ms / 1000))
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  return `${minutes}:${seconds.toString().padStart(2, "0")}`
}
