import { useCallback, useEffect, useRef, useState } from "react"
import {
  ArrowUp,
  ArrowUpRight,
  ChevronDown,
  Copy,
  RotateCcw,
  X,
  SquarePen,
  Square,
} from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { ModelPanel } from "@/components/model-panel"
import { ComposerTextarea } from "@/components/composer-textarea"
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
import { useQuery } from "@/hooks/use-query"
import {
  applyAnswerToNotes,
  createStandaloneNote,
  executeChatAction,
  parseChatAction,
} from "@/lib/chat-actions"
import { ThinkingBlock, type ThinkingStep } from "@/components/thinking-block"
import { NoteBody } from "@/components/note-body"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { listen } from "@/lib/events"
import { api, events } from "@/lib/api"
import type { ChatSource, Conversation, Settings } from "@/lib/types"
import { applyAgentSelection, applyProviderSelection } from "@/lib/ai"

interface Answer {
  question: string
  answer: string
  sources: ChatSource[]
}

/**
 * One-question chat dock, fixed to the bottom of Home like Granola's
 * "Ask anything" bar. Answers stay until the next question.
 */
export function AskDock({
  meetingId,
  folderId,
  selectedIds,
  onOpenChat,
  onOpenSource,
  onApplied,
  onOpenNotes,
}: {
  meetingId?: string | null
  folderId?: string | null
  selectedIds?: string[]
  onOpenChat?: () => void
  onOpenSource?: (meetingId: string, startMs: number | null) => void
  onApplied?: () => void
  onOpenNotes?: () => void
}) {
  const { t } = useTranslation()
  const [input, setInput] = useState("")
  const [busy, setBusy] = useState(false)
  const [applying, setApplying] = useState<string | null>(null)
  const [attachments, setAttachments] = useState<ChatAttachment[]>([])
  const meetingList = useQuery(
    () =>
      typeof api.listMeetings === "function"
        ? api.listMeetings("").catch(() => [])
        : Promise.resolve([]),
    []
  )
  const streamToken = useRef("")
  const [open, setOpen] = useState(false)
  const [answer, setAnswer] = useState<Answer | null>(null)
  const [trace, setTrace] = useState<ThinkingStep[]>([])
  const [traceStartedAt, setTraceStartedAt] = useState<number | null>(null)
  const lastThreadKey = useRef("")
  const [error, setError] = useState<string | null>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const dockRef = useRef<HTMLDivElement>(null)
  // One conversation per (surface, scope), reused by every dock question.
  // Chat lists the same rows, so the dock leaves no trail of one-message chats.
  const dockConversations = useRef<Record<string, string>>({})
  const [conversations, setConversations] = useState<Conversation[]>([])
  const [settings, setSettings] = useState<Settings | null>(null)
  // The chosen scope belongs to the surface it was chosen on. Moving to
  // another page derives that page's default without an effect.
  const contextKey = meetingId
    ? `meeting:${meetingId}`
    : folderId
      ? `folder:${folderId}`
      : "all"
  const [choice, setChoice] = useState<{
    key: string
    scope: "meeting" | "folder" | "all" | "selected"
  } | null>(null)
  const defaultScope = meetingId
    ? "meeting"
    : folderId
      ? "folder"
      : (selectedIds?.length ?? 0) > 0
        ? "selected"
        : "all"
  const activeScope = choice?.key === contextKey ? choice.scope : defaultScope
  const chooseScope = (scope: "meeting" | "folder" | "all" | "selected") =>
    setChoice({ key: contextKey, scope })

  // Fixed overlays and toasts sit above the dock at any window size.
  useEffect(() => {
    const node = dockRef.current
    if (!node) {
      return
    }
    const root = document.documentElement
    const sync = () => {
      root.style.setProperty(
        "--ask-dock-height",
        `${node.getBoundingClientRect().height}px`
      )
    }
    sync()
    const observer = new ResizeObserver(sync)
    observer.observe(node)
    return () => {
      observer.disconnect()
      root.style.removeProperty("--ask-dock-height")
    }
  }, [])

  // The menu lists what the configured provider can actually answer with.
  useEffect(() => {
    let alive = true
    api.getSettings().then(
      (next) => {
        if (!alive) {
          return
        }
        setSettings(next)
      },
      () => {}
    )
    return () => {
      alive = false
    }
  }, [])

  // Settings saved elsewhere (toggles, model, effort) reach this dock too.
  useEffect(() => {
    let stop: (() => void) | null = null
    events
      .settingsChanged((next) => setSettings(next))
      .then((unlisten) => {
        stop = unlisten
      })
    return () => {
      stop?.()
    }
  }, [])

  const ask = useCallback(
    async (raw?: string) => {
      const question = (raw ?? input).trim()
      const fullQuestion = raw
        ? question
        : appendAttachments(question, attachments)
      if (!question || busy) {
        return
      }
      if (raw === undefined) {
        const action = parseChatAction(question)
        if (action) {
          const pending = attachments
          const prevSources = answer?.sources ?? []
          setAttachments([])
          setInput("")
          setBusy(true)
          setError(null)
          setOpen(true)
          setAnswer({ question, answer: "", sources: [] })
          const sourceIds = [...new Set(prevSources.map((s) => s.meetingId))]
          try {
            const reply = await executeChatAction(action, {
              meetingId:
                meetingId ?? (sourceIds.length === 1 ? sourceIds[0] : null),
              attachments: pending,
              t: (key, options) => String(t(key, options ?? {})),
              onImported: (id) => onOpenSource?.(id, null),
              lastAnswer: answer?.answer,
              onNoteCreated: () => onOpenNotes?.(),
              onChanged: () => onApplied?.(),
            })
            setAnswer({ question, answer: reply, sources: [] })
          } catch (failure) {
            setError(String(failure))
          } finally {
            setBusy(false)
          }
          return
        }
      }
      setBusy(true)
      const token = crypto.randomUUID()
      streamToken.current = token
      setError(null)
      setOpen(true)
      setAnswer({ question, answer: "", sources: [] })
      const threadKey = `${activeScope}:${activeScope === "meeting" ? (meetingId ?? "") : activeScope === "folder" ? (folderId ?? "") : "library"}`
      setTrace([])
      setTraceStartedAt(Date.now())
      lastThreadKey.current = threadKey
      let streamed = ""
      const stop = await listen<string>("chat:delta", (event) => {
        streamed += event.payload
        setAnswer((current) =>
          current ? { ...current, answer: streamed } : current
        )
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
          const rawStatus = typeof value.status === "string" ? value.status : ""
          const status: ThinkingStep["status"] =
            rawStatus === "completed"
              ? "done"
              : rawStatus === "failed"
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
        const conversation = dockConversations.current[threadKey] ?? null
        const mentionIds = meetingMentionIds(fullQuestion)
        const prompt = stripMeetingMentions(fullQuestion)
        const selected =
          mentionIds.length > 0
            ? mentionIds
            : activeScope === "selected" && (selectedIds?.length ?? 0) > 0
              ? selectedIds!
              : null
        const reply =
          selected && selected.length > 0
            ? await api.chatSelectedStream(
                selected,
                prompt,
                [],
                conversation,
                token
              )
            : await api.chatStream(
                activeScope === "meeting" ? (meetingId ?? null) : null,
                prompt,
                [],
                activeScope === "folder" ? (folderId ?? null) : null,
                conversation,
                token
              )
        dockConversations.current[threadKey] = reply.conversation
        setAnswer({
          question,
          answer: reply.answer,
          sources: reply.sources ?? [],
        })
        setInput("")
        if (!raw) {
          setAttachments([])
        }
      } catch (failure) {
        const message = String(failure)
        if (message.includes("stopped by user")) {
          setInput("")
        } else {
          setError(message)
        }
      } finally {
        stop()
        stopTrace()
        setBusy(false)
        inputRef.current?.focus()
      }
    },
    [activeScope, attachments, busy, folderId, input, meetingId, selectedIds]
  )
  const applyDock = async (kind: "summary" | "enhanced" | "notes") => {
    if (!answer) {
      return
    }
    const sourceIds = [...new Set(answer.sources.map((s) => s.meetingId))]
    const target = meetingId ?? (sourceIds.length === 1 ? sourceIds[0] : null)
    if (!target) {
      return
    }
    setApplying(kind)
    setError(null)
    try {
      await applyAnswerToNotes(kind, target, answer.question, answer.answer)
      toast.success(t("chat.applied"))
      onApplied?.()
    } catch (failure) {
      setError(String(failure))
    } finally {
      setApplying(null)
    }
  }

  const loadConversation = async (id: string) => {
    try {
      const history = await api.chatHistory(id)
      const lastUser = [...history]
        .reverse()
        .find((turn) => turn.role === "user")
      const lastAnswer = [...history]
        .reverse()
        .find((turn) => turn.role === "assistant")
      if (!lastUser || !lastAnswer) {
        return
      }
      let sources: ChatSource[] = []
      if (lastAnswer.sources) {
        try {
          sources = JSON.parse(lastAnswer.sources) as ChatSource[]
        } catch {
          sources = []
        }
      }
      const scopeKey = `${activeScope}:${activeScope === "meeting" ? (meetingId ?? "") : activeScope === "folder" ? (folderId ?? "") : "library"}`
      dockConversations.current[scopeKey] = id
      lastThreadKey.current = scopeKey
      setAnswer({
        question: lastUser.content,
        answer: lastAnswer.content,
        sources,
      })
      setOpen(true)
    } catch (failure) {
      setError(String(failure))
    }
  }

  const newChat = () => {
    if (lastThreadKey.current) {
      delete dockConversations.current[lastThreadKey.current]
    }
    setAnswer(null)
    setInput("")
    setAttachments([])
    setTrace([])
    setOpen(false)
  }

  const copyAnswer = () => {
    if (!answer?.answer) {
      return
    }
    void navigator.clipboard
      .writeText(answer.answer)
      .then(() => toast.success(t("chat.copied")))
      .catch((failure) => setError(String(failure)))
  }

  const panelOpen = open && (answer || busy || error)

  return (
    <div
      ref={dockRef}
      className="pointer-events-none sticky bottom-0 z-20 -mx-6 px-6 pb-3"
    >
      <div
        className={`pointer-events-auto mx-auto w-full max-w-3xl ${panelOpen ? "rounded-3xl border border-border/80 bg-popover p-3 shadow-2xl" : ""}`}
      >
        {panelOpen ? (
          <div className="max-h-[min(550px,72vh)] overflow-y-auto px-1 pt-1 pb-1">
            <div className="mb-3 flex items-center justify-between gap-2 border-b border-border/60 pb-3">
              <DropdownMenu
                onOpenChange={(next) => {
                  if (next) {
                    void api
                      .chatConversations(meetingId ?? null, folderId ?? null)
                      .then(setConversations)
                      .catch(() => {})
                  }
                }}
              >
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    className="flex min-w-0 items-center gap-1 text-sm font-medium"
                    aria-label={t("chat.history")}
                  >
                    <span className="truncate">
                      {answer?.question ?? t("chat.new")}
                    </span>
                    <ChevronDown className="size-3.5 shrink-0" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  align="start"
                  className="max-h-80 min-w-64 overflow-y-auto"
                >
                  {conversations.length === 0 ? (
                    <DropdownMenuItem disabled>
                      {t("chat.historyEmpty")}
                    </DropdownMenuItem>
                  ) : (
                    conversations.map((conversation) => (
                      <DropdownMenuItem
                        key={conversation.id}
                        onSelect={() => void loadConversation(conversation.id)}
                      >
                        <span className="truncate">{conversation.title}</span>
                      </DropdownMenuItem>
                    ))
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
              <div className="flex shrink-0 items-center gap-1">
                <Button
                  size="sm"
                  variant="outline"
                  className="rounded-full"
                  onClick={newChat}
                >
                  <SquarePen className="size-3.5" strokeWidth={1.75} />
                  {t("chat.new")}
                </Button>
                {onOpenChat ? (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={t("chat.openChat")}
                        onClick={onOpenChat}
                      >
                        <ArrowUpRight className="size-3.5" strokeWidth={1.75} />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>{t("chat.openChat")}</TooltipContent>
                  </Tooltip>
                ) : null}
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label={t("chat.close")}
                      onClick={() => setOpen(false)}
                    >
                      <X className="size-3.5" strokeWidth={1.75} />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>{t("chat.close")}</TooltipContent>
                </Tooltip>
              </div>
            </div>
            <div className="min-w-0 space-y-3">
              {answer ? (
                <>
                  <div className="flex justify-end">
                    <p className="max-w-[85%] rounded-2xl rounded-br-md bg-accent px-3.5 py-2 text-sm">
                      {answer.question}
                    </p>
                  </div>
                  <ThinkingBlock
                    steps={trace}
                    pending={busy}
                    startedAt={traceStartedAt}
                  />
                  <div data-selectable>
                    <NoteBody
                      source={answer.answer}
                      className="text-sm"
                      streaming={busy}
                    />
                  </div>
                  {answer.sources.length > 0 ? (
                    <SourcesPopover
                      sources={answer.sources}
                      onJump={onOpenSource}
                    />
                  ) : null}
                  {answer.answer && !busy ? (
                    <div className="flex flex-wrap gap-1.5">
                      {(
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
                          onClick={() => void applyDock(kind)}
                        >
                          {t(labelKey)}
                        </Button>
                      ))}
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-7 rounded-full px-2.5 text-xs"
                        disabled={applying !== null}
                        onClick={() => {
                          setApplying("note")
                          setError(null)
                          void createStandaloneNote(answer.answer)
                            .then((note) => {
                              toast.success(
                                t("chat.noteCreated", { title: note.title })
                              )
                              onOpenNotes?.()
                            })
                            .catch((failure: unknown) =>
                              setError(String(failure))
                            )
                            .finally(() => setApplying(null))
                        }}
                      >
                        {t("chat.saveAsNote")}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-7 rounded-full px-2.5 text-xs"
                        disabled={applying !== null}
                        onClick={() => {
                          setApplying("pdf")
                          void api
                            .exportAnswerPDF(answer.question, answer.answer)
                            .then((saved) => {
                              if (saved) {
                                toast.success("PDF saved", {
                                  description: saved,
                                })
                              }
                            })
                            .catch((failure: unknown) =>
                              setError(String(failure))
                            )
                            .finally(() => setApplying(null))
                        }}
                      >
                        Export PDF
                      </Button>
                    </div>
                  ) : null}
                  {answer.answer && !busy ? (
                    <div className="flex items-center gap-0.5">
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            className="size-7 text-muted-foreground"
                            aria-label={t("chat.copy")}
                            onClick={copyAnswer}
                          >
                            <Copy className="size-3.5" strokeWidth={1.75} />
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>{t("chat.copy")}</TooltipContent>
                      </Tooltip>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            className="size-7 text-muted-foreground"
                            aria-label={t("chat.retry")}
                            onClick={() => void ask(answer.question)}
                          >
                            <RotateCcw
                              className="size-3.5"
                              strokeWidth={1.75}
                            />
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>{t("chat.retry")}</TooltipContent>
                      </Tooltip>
                    </div>
                  ) : null}
                </>
              ) : null}
              {error ? (
                <p className="text-xs text-destructive">{error}</p>
              ) : null}
            </div>
          </div>
        ) : null}

        <MentionMenu
          input={input}
          meetings={meetingList.data ?? []}
          onPick={(next) => setInput(next)}
        />
        <AttachmentChips
          attachments={attachments}
          onRemove={(index) =>
            setAttachments((prev) => prev.filter((_, i) => i !== index))
          }
        />
        <form
          onSubmit={(event) => {
            event.preventDefault()
            void ask()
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
            ref={inputRef}
            value={input}
            onChange={(event) => setInput(event.target.value)}
            placeholder={t(
              activeScope === "meeting"
                ? "home.askPlaceholderMeeting"
                : activeScope === "folder"
                  ? "home.askPlaceholderFolder"
                  : "home.askPlaceholder"
            )}
            aria-label={t(
              activeScope === "meeting"
                ? "home.askPlaceholderMeeting"
                : activeScope === "folder"
                  ? "home.askPlaceholderFolder"
                  : "home.askPlaceholder"
            )}
            className="ask-composer min-h-8 min-w-0 flex-1 bg-transparent py-1.5 text-sm leading-5 outline-none placeholder:text-muted-foreground"
          />
          {meetingId || folderId || (selectedIds?.length ?? 0) > 0 ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 shrink-0 gap-1 rounded-full px-2 text-2xs text-muted-foreground"
                  aria-label={t("home.askScope")}
                >
                  {t(
                    activeScope === "meeting"
                      ? "home.askScopeMeeting"
                      : activeScope === "folder"
                        ? "home.askScopeFolder"
                        : activeScope === "selected"
                          ? "home.askScopeSelected"
                          : "home.askScopeAll",
                    { count: selectedIds?.length ?? 0 }
                  )}
                  <ChevronDown className="size-3" strokeWidth={2} />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-44">
                {meetingId ? (
                  <DropdownMenuItem onSelect={() => chooseScope("meeting")}>
                    {t("home.askScopeMeeting")}
                  </DropdownMenuItem>
                ) : null}
                {folderId ? (
                  <DropdownMenuItem onSelect={() => chooseScope("folder")}>
                    {t("home.askScopeFolder")}
                  </DropdownMenuItem>
                ) : null}
                {(selectedIds?.length ?? 0) > 0 ? (
                  <DropdownMenuItem onSelect={() => chooseScope("selected")}>
                    {t("home.askScopeSelected", {
                      count: selectedIds!.length,
                    })}
                  </DropdownMenuItem>
                ) : null}
                <DropdownMenuItem onSelect={() => chooseScope("all")}>
                  {t("home.askScopeAll")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
          {settings ? (
            <ModelPanel
              iconOnly
              settings={settings}
              onSelect={async ({ agent, provider, modelId }) => {
                const next = agent
                  ? applyAgentSelection(settings, agent, modelId)
                  : applyProviderSelection(settings, provider ?? "", modelId)
                setSettings(await api.saveSettings(next))
              }}
              onEffort={async (effort) => {
                setSettings(
                  await api.saveSettings({
                    ...settings,
                    thinkingEffort: effort,
                  })
                )
              }}
              onFavorites={async (favorites) => {
                setSettings(
                  await api.saveSettings({
                    ...settings,
                    favoriteModels: favorites,
                  })
                )
              }}
            />
          ) : null}
          <VoiceButton />
          {busy ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  size="icon-sm"
                  variant="destructive"
                  aria-label={t("chat.stopGenerating")}
                  className="rounded-full"
                  onClick={() => void api.cancelChat(streamToken.current)}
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
                  disabled={input.trim() === ""}
                  aria-label={t("home.askSend")}
                  className="rounded-full"
                >
                  <ArrowUp className="size-3.5" strokeWidth={2} />
                </Button>
              </TooltipTrigger>
              <TooltipContent>{t("home.askSend")}</TooltipContent>
            </Tooltip>
          )}
        </form>
      </div>
    </div>
  )
}
