import { AlertCircle, FileText, Mic, Plus, Square, X } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { Kbd, KbdGroup } from "@/components/ui/kbd"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { useDictationState } from "@/hooks/use-dictation"
import { isEditableTarget } from "@/lib/dictation"
import { formatTimestamp } from "@/lib/format"
import { api } from "@/lib/api"
import { shortcutKeys } from "@/lib/shortcut"
import type { ChatSource } from "@/lib/types"
import { toast } from "sonner"

/** One text attachment ready to fold into the next question. */
export interface ChatAttachment {
  name: string
  text: string
}

/** Slash query text when the trailing word starts with a slash. */
export function slashQuery(input: string): string | null {
  const trimmed = input.replace(/\s+$/, "")
  const last = trimmed.split(/\s+/).pop() ?? ""
  return last.startsWith("/") ? last.slice(1) : null
}

/** Append attachment bodies to a question before it sends. */
export function appendAttachments(
  question: string,
  attachments: ChatAttachment[]
): string {
  if (attachments.length === 0) {
    return question
  }
  const blocks = attachments.map(
    (attachment) => `Attachment ${attachment.name}:\n${attachment.text}`
  )
  return `${question}\n\n${blocks.join("\n\n")}`
}

/** Read small text files into attachment drafts, capped per file. */
export async function readTextFiles(
  files: FileList | null
): Promise<ChatAttachment[]> {
  const out: ChatAttachment[] = []
  for (const file of Array.from(files ?? [])) {
    if (file.size > 256 * 1024) {
      continue
    }
    try {
      const text = await file.text()
      out.push({ name: file.name, text: text.slice(0, 32768) })
    } catch {
      // An unreadable file adds nothing to the question.
    }
  }
  return out
}

/** Plus button with its hidden text-file picker. */
export function AttachButton({
  onFiles,
}: {
  onFiles: (files: FileList | null) => void
}) {
  const { t } = useTranslation()
  const inputRef = useRef<HTMLInputElement | null>(null)
  return (
    <>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            className="rounded-full border border-primary/30 bg-primary/15 text-primary hover:bg-primary/25 hover:text-primary"
            aria-label={t("chat.attach")}
            onClick={() => inputRef.current?.click()}
          >
            <Plus className="size-3.5" strokeWidth={1.75} />
          </Button>
        </TooltipTrigger>
        <TooltipContent>{t("chat.attach")}</TooltipContent>
      </Tooltip>
      <input
        ref={inputRef}
        type="file"
        accept=".txt,.md,.markdown,.csv,.json,.log,text/plain"
        multiple
        className="hidden"
        aria-hidden="true"
        tabIndex={-1}
        onChange={(event) => {
          onFiles(event.target.files)
          event.target.value = ""
        }}
      />
    </>
  )
}

/** Chips for drafts waiting on the next send. */
export function AttachmentChips({
  attachments,
  onRemove,
}: {
  attachments: ChatAttachment[]
  onRemove: (index: number) => void
}) {
  if (attachments.length === 0) {
    return null
  }
  return (
    <div className="flex flex-wrap gap-1.5">
      {attachments.map((attachment, index) => (
        <span
          key={`${attachment.name}-${index}`}
          className="inline-flex items-center gap-1 rounded-full border border-border bg-muted px-2 py-0.5 text-[11px]"
        >
          {attachment.name}
          <button
            type="button"
            aria-label={attachment.name}
            onClick={() => onRemove(index)}
          >
            <X className="size-3" strokeWidth={1.75} />
          </button>
        </span>
      ))}
    </div>
  )
}

/**
 * Focus the editable field owned by the same composer or editor as the mic
 * trigger. Another focused editable elsewhere (for example a note body) must
 * not capture the dictation.
 */
function ensureEditableTarget(origin: HTMLElement) {
  const active = document.activeElement
  const selector =
    'textarea, input:not([type="file"]):not([type="hidden"]), [contenteditable="true"]'
  let scope: HTMLElement | null = origin.parentElement
  while (scope) {
    if (
      active instanceof HTMLElement &&
      isEditableTarget(active) &&
      scope.contains(active)
    ) {
      return
    }
    const candidate = scope.querySelector<HTMLElement>(selector)
    if (candidate && isEditableTarget(candidate)) {
      candidate.focus()
      return
    }
    scope = scope.parentElement
  }
  if (active instanceof HTMLElement && isEditableTarget(active)) {
    return
  }
}

/**
 * Mic button: toggles the shared local dictation session. The app-level
 * controller inserts the finished transcript into the focused field.
 */
/** Tracks which mounted mic button owns the active in-app session. */
let activeVoiceOwner: symbol | null = null

export function VoiceButton() {
  const { t } = useTranslation()
  const dictation = useDictationState()
  const [owner] = useState(() => Symbol("voice-button"))
  const activeInApp = dictation.active && dictation.mode === "in_app"
  // Only the button that started the session shows the stop control; other
  // composers keep their idle mic while a recording is in progress elsewhere.
  const recording = activeInApp && activeVoiceOwner === owner
  const busyElsewhere = activeInApp && !recording

  const toggle = (origin: HTMLElement) => {
    if (recording) {
      void dictation.stop().then(
        () => {
          if (activeVoiceOwner === owner) {
            activeVoiceOwner = null
          }
        },
        (failure: unknown) => {
          toast.error(String(failure).replace(/^RuntimeError:\s*/, ""))
        }
      )
      return
    }
    if (busyElsewhere) {
      return
    }
    ensureEditableTarget(origin)
    activeVoiceOwner = owner
    void dictation.start("in_app").catch((failure: unknown) => {
      if (activeVoiceOwner === owner) {
        activeVoiceOwner = null
      }
      toast.error(String(failure).replace(/^RuntimeError:\s*/, ""))
    })
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          aria-label={
            recording
              ? t("chat.stopDictation", { defaultValue: "Stop dictation" })
              : t("chat.voiceInput")
          }
          disabled={busyElsewhere}
          className={
            recording
              ? "text-destructive-foreground animate-pulse rounded-full bg-destructive"
              : `rounded-full bg-muted text-muted-foreground${busyElsewhere ? " opacity-40" : ""}`
          }
          onMouseDown={(event) => event.preventDefault()}
          onClick={(event) => toggle(event.currentTarget)}
        >
          {recording ? (
            <Square className="size-3.5" strokeWidth={1.75} />
          ) : (
            <Mic className="size-3.5" strokeWidth={1.75} />
          )}
        </Button>
      </TooltipTrigger>
      <TooltipContent>
        {recording ? (
          "Stop and save"
        ) : (
          <span className="inline-flex items-center gap-1.5">
            {t("chat.voiceInput")}
            <KbdGroup>
              {shortcutKeys(dictation.status?.shortcut ?? "").map(
                (key, index) => (
                  <Kbd key={`${key}-${index}`}>{key}</Kbd>
                )
              )}
            </KbdGroup>
          </span>
        )}
      </TooltipContent>
    </Tooltip>
  )
}

/** Source chips with popover detail and a missing-source catch. */
export function SourcesPopover({
  sources,
  onJump,
}: {
  sources: ChatSource[]
  onJump?: (meetingId: string, startMs: number | null) => void
}) {
  const { t } = useTranslation()
  const [missing, setMissing] = useState<ReadonlySet<string>>(new Set())
  useEffect(() => {
    let alive = true
    const ids = [...new Set(sources.map((source) => source.meetingId))]
    for (const id of ids) {
      void api.getMeeting(id).catch(() => {
        if (alive) {
          setMissing((prev) => new Set(prev).add(id))
        }
      })
    }
    return () => {
      alive = false
    }
  }, [sources])
  if (sources.length === 0) {
    return null
  }
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="text-2xs text-muted-foreground">
        {t("meeting.askSources")}
      </span>
      {sources.slice(0, 3).map((source) => {
        const gone = missing.has(source.meetingId)
        return (
          <Popover key={`${source.meetingId}-${source.startMs ?? 0}`}>
            <PopoverTrigger asChild>
              <button
                type="button"
                className="flex max-w-56 items-center gap-1.5 rounded-full border border-border/70 bg-muted/40 px-2.5 py-1 text-2xs transition-colors hover:border-primary/40 hover:bg-accent/60"
              >
                {gone ? (
                  <AlertCircle
                    className="size-3 shrink-0 text-destructive"
                    strokeWidth={2}
                  />
                ) : (
                  <FileText className="size-3 shrink-0" strokeWidth={1.75} />
                )}
                <span className="truncate">{source.title}</span>
                {source.startMs !== null ? (
                  <span className="shrink-0 font-mono text-muted-foreground tabular-nums">
                    {formatTimestamp(source.startMs)}
                  </span>
                ) : null}
              </button>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-72 space-y-2 p-3">
              <p className="text-sm font-medium break-words">{source.title}</p>
              <p className="truncate font-mono text-2xs text-muted-foreground">
                {source.meetingId}
              </p>
              {gone ? (
                <p className="text-xs break-words text-muted-foreground">
                  {t("meeting.sourceMissing")}
                </p>
              ) : onJump ? (
                <Button
                  size="sm"
                  className="rounded-full"
                  onClick={() => onJump(source.meetingId, source.startMs)}
                >
                  {t("meetings.open")}
                </Button>
              ) : null}
            </PopoverContent>
          </Popover>
        )
      })}
      {sources.length > 3 ? (
        <Popover>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label={t("meeting.askSources")}
              className="rounded-full border border-border/70 bg-muted/40 px-2 py-1 text-2xs transition-colors hover:border-primary/40 hover:bg-accent/60"
            >
              +{sources.length - 3}
            </button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-72 space-y-1.5 p-3">
            {sources.slice(3).map((source) => (
              <div
                key={`${source.meetingId}-${source.startMs ?? 0}`}
                className="flex items-center gap-2 text-xs"
              >
                <span className="min-w-0 flex-1 truncate">{source.title}</span>
                {missing.has(source.meetingId) ? (
                  <AlertCircle
                    className="size-3 shrink-0 text-destructive"
                    strokeWidth={2}
                  />
                ) : onJump ? (
                  <Button
                    size="sm"
                    className="rounded-full"
                    onClick={() => onJump(source.meetingId, source.startMs)}
                  >
                    {t("meetings.open")}
                  </Button>
                ) : null}
              </div>
            ))}
          </PopoverContent>
        </Popover>
      ) : null}
    </div>
  )
}
