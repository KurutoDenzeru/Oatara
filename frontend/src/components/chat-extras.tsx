import { AlertCircle, FileText, Mic, Plus, Square, X } from "lucide-react"
import { useCallback, useEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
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
import { formatTimestamp } from "@/lib/format"
import { api } from "@/lib/api"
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

/** Encode mono samples as a 16-bit PCM WAV at 16 kHz. */
function encodeWav(samples: Float32Array): Uint8Array {
  const buffer = new ArrayBuffer(44 + samples.length * 2)
  const view = new DataView(buffer)
  const writeText = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) {
      view.setUint8(offset + i, text.charCodeAt(i))
    }
  }
  writeText(0, "RIFF")
  view.setUint32(4, 36 + samples.length * 2, true)
  writeText(8, "WAVE")
  writeText(12, "fmt ")
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, 16000, true)
  view.setUint32(28, 32000, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  writeText(36, "data")
  view.setUint32(40, samples.length * 2, true)
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]))
    view.setInt16(44 + i * 2, clamped * 0x7fff, true)
  }
  return new Uint8Array(buffer)
}

async function decodeToWav16k(blob: Blob): Promise<Uint8Array> {
  const context = new AudioContext({ sampleRate: 16000 })
  try {
    const decoded = await context.decodeAudioData(await blob.arrayBuffer())
    const channel = decoded.getChannelData(0)
    if (decoded.numberOfChannels === 1) {
      return encodeWav(channel)
    }
    const mixed = new Float32Array(channel.length)
    for (let ch = 1; ch < decoded.numberOfChannels; ch++) {
      const data = decoded.getChannelData(ch)
      for (let i = 0; i < channel.length; i++) {
        mixed[i] += data[i]
      }
    }
    for (let i = 0; i < channel.length; i++) {
      mixed[i] =
        channel[i] / decoded.numberOfChannels +
        mixed[i] / decoded.numberOfChannels
    }
    return encodeWav(mixed)
  } finally {
    void context.close()
  }
}

/**
 * Mic button: records a short clip, transcribes it with the local
 * STT engine, and hands the text back through onText.
 */
export function VoiceButton({ onText }: { onText: (text: string) => void }) {
  const { t } = useTranslation()
  const [recording, setRecording] = useState(false)
  const recorderRef = useRef<MediaRecorder | null>(null)
  const streamRef = useRef<MediaStream | null>(null)

  const stopStream = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop())
    streamRef.current = null
  }, [])

  useEffect(
    () => () => {
      stopStream()
    },
    [stopStream]
  )

  const chunksRef = useRef<Blob[]>([])
  const emittedWordsRef = useRef<string[]>([])
  const busyRef = useRef(false)
  const pendingRef = useRef(false)
  const recordingRef = useRef(false)

  const emitDelta = useCallback(
    (text: string) => {
      const words = text.split(/\s+/).filter(Boolean)
      const prev = emittedWordsRef.current
      let common = 0
      while (
        common < prev.length &&
        common < words.length &&
        prev[common] === words[common]
      ) {
        common += 1
      }
      const delta = words.slice(common).join(" ")
      if (delta) {
        onText(delta)
      }
      emittedWordsRef.current = words
    },
    [onText]
  )

  const streamPartial = useCallback(async () => {
    if (busyRef.current) {
      pendingRef.current = true
      return
    }
    busyRef.current = true
    try {
      do {
        pendingRef.current = false
        const blob = new Blob(chunksRef.current, {
          type: recorderRef.current?.mimeType ?? "",
        })
        if (blob.size === 0) {
          break
        }
        const wav = await decodeToWav16k(blob)
        const text = await api.dictate(wav)
        if (text.trim()) {
          emitDelta(text.trim())
        }
      } while (pendingRef.current && recordingRef.current)
    } catch {
      // Partial failures stay quiet. The final pass reports real errors.
    } finally {
      busyRef.current = false
    }
  }, [emitDelta])

  const toggle = useCallback(async () => {
    if (recording) {
      recorderRef.current?.stop()
      return
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      toast.error(t("chat.voiceUnavailable"))
      return
    }
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    } catch {
      toast.error(t("chat.voiceUnavailable"))
      return
    }
    streamRef.current = stream
    const recorder = new MediaRecorder(stream)
    chunksRef.current = []
    emittedWordsRef.current = []
    busyRef.current = false
    pendingRef.current = false
    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) {
        chunksRef.current.push(event.data)
        if (recordingRef.current) {
          void streamPartial()
        }
      }
    }
    recorder.onstop = async () => {
      recordingRef.current = false
      stopStream()
      setRecording(false)
      try {
        const blob = new Blob(chunksRef.current, {
          type: recorder.mimeType,
        })
        const wav = await decodeToWav16k(blob)
        const text = await api.dictate(wav)
        if (text.trim()) {
          emitDelta(text.trim())
        }
      } catch {
        if (emittedWordsRef.current.length === 0) {
          toast.error(t("chat.voiceFailed"))
        }
      } finally {
        chunksRef.current = []
        emittedWordsRef.current = []
      }
    }
    recorderRef.current = recorder
    recorder.start(1200)
    recordingRef.current = true
    setRecording(true)
  }, [emitDelta, recording, stopStream, streamPartial, t])

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          aria-label={t("chat.voiceInput")}
          className={
            recording
              ? "text-destructive-foreground animate-pulse rounded-full bg-destructive"
              : "rounded-full bg-muted text-muted-foreground"
          }
          onClick={() => void toggle()}
        >
          {recording ? (
            <Square className="size-3.5" strokeWidth={1.75} />
          ) : (
            <Mic className="size-3.5" strokeWidth={1.75} />
          )}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{t("chat.voiceInput")}</TooltipContent>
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
