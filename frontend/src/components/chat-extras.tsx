import { Mic, Paperclip, Plus, Square, Trash2, X } from "lucide-react"
import { useCallback, useEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { useQuery } from "@/hooks/use-query"
import { api } from "@/lib/api"
import type { ChatRecipe } from "@/lib/types"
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

// Saved prompts for one scope mode: single meeting or multi-meeting.
export function useChatRecipes(mode: "single" | "multiple"): {
  recipes: ChatRecipe[]
  reload: () => void
} {
  const query = useQuery(api.listChatRecipes, [])
  return {
    recipes: (query.data ?? []).filter((recipe) => recipe.scopeMode === mode),
    reload: query.reload,
  }
}

/** Slash menu of saved prompts, rendered above the composer. */
export function ChatRecipeMenu({
  recipes,
  query,
  onPick,
  onCreate,
  onDelete,
}: {
  recipes: ChatRecipe[]
  query: string
  onPick: (recipe: ChatRecipe) => void
  onCreate: () => void
  onDelete: (id: string) => void
}) {
  const { t } = useTranslation()
  const needle = query.toLowerCase()
  const filtered = recipes.filter(
    (recipe) =>
      recipe.name.toLowerCase().includes(needle) ||
      recipe.prompt.toLowerCase().includes(needle)
  )
  return (
    <div className="absolute bottom-full left-0 z-30 mb-2 w-72 overflow-hidden rounded-lg border border-border bg-popover shadow-lg">
      {filtered.map((recipe) => (
        <div key={recipe.id} className="group flex items-center">
          <button
            type="button"
            className="min-w-0 flex-1 px-3 py-1.5 text-left hover:bg-accent"
            onMouseDown={(event) => {
              event.preventDefault()
              onPick(recipe)
            }}
          >
            <span className="block truncate text-xs font-medium">
              {recipe.name}
            </span>
            <span className="block truncate text-[11px] text-muted-foreground">
              {recipe.prompt}
            </span>
          </button>
          <button
            type="button"
            aria-label={t("chat.deleteRecipe")}
            className="px-2 text-muted-foreground opacity-0 group-hover:opacity-100"
            onMouseDown={(event) => {
              event.preventDefault()
              onDelete(recipe.id)
            }}
          >
            <Trash2 className="size-3.5" strokeWidth={1.75} />
          </button>
        </div>
      ))}
      <button
        type="button"
        className="flex w-full items-center gap-1.5 border-t border-border px-3 py-1.5 text-left text-xs text-muted-foreground hover:bg-accent"
        onMouseDown={(event) => {
          event.preventDefault()
          onCreate()
        }}
      >
        <Plus className="size-3.5" strokeWidth={1.75} />
        {t("chat.newRecipe")}
      </button>
    </div>
  )
}

/** Paperclip button with its hidden text-file picker. */
export function AttachButton({
  onFiles,
}: {
  onFiles: (files: FileList | null) => void
}) {
  const { t } = useTranslation()
  const inputRef = useRef<HTMLInputElement | null>(null)
  return (
    <>
      <Button
        type="button"
        size="icon-sm"
        variant="ghost"
        aria-label={t("chat.attach")}
        title={t("chat.attach")}
        onClick={() => inputRef.current?.click()}
      >
        <Paperclip className="size-3.5" strokeWidth={1.75} />
      </Button>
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
    const chunks: Blob[] = []
    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) {
        chunks.push(event.data)
      }
    }
    recorder.onstop = async () => {
      stopStream()
      setRecording(false)
      try {
        const blob = new Blob(chunks, { type: recorder.mimeType })
        const wav = await decodeToWav16k(blob)
        const text = await api.dictate(wav)
        if (text.trim()) {
          onText(text.trim())
        }
      } catch {
        toast.error(t("chat.voiceFailed"))
      }
    }
    recorderRef.current = recorder
    recorder.start()
    setRecording(true)
  }, [onText, recording, stopStream, t])

  return (
    <Button
      type="button"
      size="icon-sm"
      variant="ghost"
      aria-label={t("chat.voiceInput")}
      title={t("chat.voiceInput")}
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
  )
}
