import { useCallback, useEffect, useRef, useState } from "react"
import {
  ArrowUp,
  ArrowUpRight,
  ChevronDown,
  Copy,
  MessageCircle,
  RotateCcw,
  Minus,
  SquarePen,
  Square,
} from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { MuesliMark } from "@/components/muesli-mark"
import { ModelPanel } from "@/components/model-panel"
import {
  AttachButton,
  VoiceButton,
  AttachmentChips,
  ChatRecipeMenu,
  appendAttachments,
  readTextFiles,
  slashQuery,
  useChatRecipes,
  type ChatAttachment,
} from "@/components/chat-extras"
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
import type { ChatSource, Settings } from "@/lib/types"
import { applyProviderSelection } from "@/lib/ai"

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
}: {
  meetingId?: string | null
  folderId?: string | null
  selectedIds?: string[]
  onOpenChat?: () => void
}) {
  const { t } = useTranslation()
  const [input, setInput] = useState("")
  const [busy, setBusy] = useState(false)
  const [attachments, setAttachments] = useState<ChatAttachment[]>([])
  const { recipes: chatRecipes, reload: reloadChatRecipes } = useChatRecipes(
    meetingId ? "single" : "multiple"
  )
  const slash = slashQuery(input)
  const streamToken = useRef("")
  const [open, setOpen] = useState(false)
  const [answer, setAnswer] = useState<Answer | null>(null)
  const [trace, setTrace] = useState<ThinkingStep[]>([])
  const [traceStartedAt, setTraceStartedAt] = useState<number | null>(null)
  const [minimized, setMinimized] = useState(false)
  const lastThreadKey = useRef("")
  const [error, setError] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  // One conversation per (surface, scope), reused by every dock question.
  // Chat lists the same rows, so the dock leaves no trail of one-message chats.
  const dockConversations = useRef<Record<string, string>>({})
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
        const reply =
          activeScope === "selected" && (selectedIds?.length ?? 0) > 0
            ? await api.chatSelectedStream(
                selectedIds!,
                fullQuestion,
                [],
                conversation,
                token
              )
            : await api.chatStream(
                activeScope === "meeting" ? (meetingId ?? null) : null,
                fullQuestion,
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
  const newChat = () => {
    if (lastThreadKey.current) {
      delete dockConversations.current[lastThreadKey.current]
    }
    setAnswer(null)
    setInput("")
    setAttachments([])
    setTrace([])
    setMinimized(false)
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

  return (
    <div className="pointer-events-none sticky bottom-0 z-20 -mx-6 px-6 pb-3">
      <div className="pointer-events-auto mx-auto w-full max-w-3xl">
        {open && (answer || busy || error) ? (
          <div className="mb-2 px-1">
            <div className="mb-1 flex items-center justify-between gap-2 px-1">
              <button
                type="button"
                className="flex min-w-0 items-center gap-1 text-sm font-medium"
                aria-label={t("chat.minimize")}
                onClick={() => setMinimized((value) => !value)}
              >
                <span className="truncate">
                  {answer?.question ?? t("chat.new")}
                </span>
                <ChevronDown
                  className={
                    minimized
                      ? "size-3.5 shrink-0 -rotate-90 transition-transform"
                      : "size-3.5 shrink-0 transition-transform"
                  }
                />
              </button>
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
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={t("chat.openChat")}
                    title={t("chat.openChat")}
                    onClick={onOpenChat}
                  >
                    <ArrowUpRight className="size-3.5" strokeWidth={1.75} />
                  </Button>
                ) : null}
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={t("chat.minimize")}
                  title={t("chat.minimize")}
                  onClick={() => setMinimized(true)}
                >
                  <Minus className="size-3.5" strokeWidth={1.75} />
                </Button>
              </div>
            </div>
            {!minimized ? (
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 space-y-2">
                  {answer ? (
                    <>
                      <p className="text-xs text-muted-foreground">
                        {answer.question}
                      </p>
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
                        <p className="font-mono text-2xs text-muted-foreground tabular-nums">
                          {answer.sources
                            .map((source) => source.title)
                            .join(" · ")}
                        </p>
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
                  {busy && answer?.answer === "" ? (
                    <p className="flex items-center gap-2 text-sm text-muted-foreground">
                      <MuesliMark className="thinking-mark size-4 text-primary" />
                      <span className="shimmer">
                        {t("meeting.askThinking")}
                      </span>
                    </p>
                  ) : null}
                  {error ? (
                    <p className="text-xs text-destructive">{error}</p>
                  ) : null}
                </div>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="shrink-0 text-2xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                >
                  {t("home.askClose")}
                </button>
              </div>
            ) : null}
          </div>
        ) : null}

        <AttachmentChips
          attachments={attachments}
          onRemove={(index) =>
            setAttachments((prev) => prev.filter((_, i) => i !== index))
          }
        />
        <form
          onSubmit={(event) => {
            event.preventDefault()
            if (slash !== null) {
              const first = chatRecipes.find(
                (recipe) =>
                  recipe.name.toLowerCase().includes(slash.toLowerCase()) ||
                  recipe.prompt.toLowerCase().includes(slash.toLowerCase())
              )
              if (first) {
                setInput(first.prompt)
                return
              }
            }
            void ask()
          }}
          className="relative flex items-center gap-2 rounded-full border border-border/70 bg-popover p-1.5 pl-4 shadow-sm"
        >
          {slash !== null ? (
            <ChatRecipeMenu
              recipes={chatRecipes}
              query={slash}
              onPick={(recipe) => setInput(recipe.prompt)}
              onCreate={async () => {
                const name = window.prompt(t("chat.recipeNamePrompt"))
                if (!name?.trim()) {
                  return
                }
                const promptText = window.prompt(
                  t("chat.recipePromptPrompt"),
                  input.slice(1)
                )
                if (!promptText?.trim()) {
                  return
                }
                await api.saveChatRecipe({
                  id: "",
                  name: name.trim(),
                  prompt: promptText.trim(),
                  scopeMode: meetingId ? "single" : "multiple",
                  createdAt: "",
                })
                reloadChatRecipes()
                setInput("")
              }}
              onDelete={(id) => {
                if (window.confirm(t("chat.deleteRecipeConfirm"))) {
                  void api.deleteChatRecipe(id).then(() => reloadChatRecipes())
                }
              }}
            />
          ) : null}
          <AttachButton
            onFiles={async (files) => {
              const read = await readTextFiles(files)
              if (read.length > 0) {
                setAttachments((prev) => [...prev, ...read])
              }
            }}
          />
          <MessageCircle
            className="size-3.5 shrink-0 text-muted-foreground"
            strokeWidth={1.75}
          />
          <input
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
            className="h-8 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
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
          <VoiceButton
            onText={(text) =>
              setInput((prev) => (prev.trim() ? `${prev} ${text}` : text))
            }
          />
          {busy ? (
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
          ) : (
            <Button
              type="submit"
              size="icon-sm"
              disabled={input.trim() === ""}
              aria-label={t("home.askSend")}
              className="rounded-full"
            >
              <ArrowUp className="size-3.5" strokeWidth={2} />
            </Button>
          )}
        </form>
      </div>
    </div>
  )
}
