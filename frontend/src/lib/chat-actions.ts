import type { ChatAttachment } from "@/components/chat-extras"
import { api } from "@/lib/api"

/**
 * Deterministic chat actions. Typed commands and answer buttons share one
 * executor, so chat gains Granola-style note operations without trusting a
 * model to emit tool calls.
 */
export type ChatAction =
  | { kind: "renameMeeting"; title: string }
  | { kind: "createFolder"; name: string }
  | { kind: "renameFolder"; from: string; to: string }
  | { kind: "moveToFolder"; folder: string }
  | { kind: "regenerate"; target: "summary" | "enhanced" | "notes" }
  | { kind: "importTranscript" }
  | { kind: "createNote"; text?: string }
  | { kind: "chatSettings"; command: string }
  | { kind: "chatSQL"; query: string }

function unquote(value: string): string {
  return value
    .trim()
    .replace(/^["“”']|["“”']$/g, "")
    .trim()
}

export function parseChatAction(text: string): ChatAction | null {
  const message = text.trim()
  if (/^@(?:note|notes|scratchpad)\s*(?:save|create)?\.?$/i.test(message)) {
    return { kind: "createNote" }
  }
  const noteMatch = message.match(/^@(?:note|notes|scratchpad)\s+(.+)$/is)
  if (noteMatch) {
    return { kind: "createNote", text: noteMatch[1].trim() }
  }
  let match = message.match(/^rename folder (.+?)\s+to\s+(.+)$/i)
  if (match) {
    return {
      kind: "renameFolder",
      from: unquote(match[1]),
      to: unquote(match[2]),
    }
  }
  match = message.match(/^rename (?:this|it|meeting)(?:\s+to)?\s+(.+)$/i)
  if (match) {
    return { kind: "renameMeeting", title: unquote(match[1]) }
  }
  match = message.match(/^(?:create|new) folder (.+)$/i)
  if (match) {
    return { kind: "createFolder", name: unquote(match[1]) }
  }
  match =
    message.match(/^move (?:this|it)\s+(?:to\s+)?(?:folder\s+)?(.+)$/i) ??
    message.match(/^move to folder (.+)$/i)
  if (match) {
    return { kind: "moveToFolder", folder: unquote(match[1]) }
  }
  match = message.match(/^regenerate(?:\s+(summary|enhanced|notes))?\.?$/i)
  if (match) {
    return {
      kind: "regenerate",
      target:
        (match[1]?.toLowerCase() as "summary" | "enhanced" | "notes") ??
        "summary",
    }
  }
  if (/^import transcript\.?$/i.test(message)) {
    return { kind: "importTranscript" }
  }
  const settingsMatch = message.match(/^\/settings\s+(.+)$/is)
  if (settingsMatch) {
    return { kind: "chatSettings", command: settingsMatch[1].trim() }
  }
  const sqlMatch = message.match(/^\/sql\s+(.+)$/is)
  if (sqlMatch) {
    return { kind: "chatSQL", query: sqlMatch[1].trim() }
  }
  return null
}

export interface ChatActionContext {
  meetingId?: string | null
  attachments: ChatAttachment[]
  t: (key: string, options?: Record<string, unknown>) => string
  lastAnswer?: string
  onNoteCreated?: (noteId: string) => void
  onImported?: (meetingId: string) => void
  onChanged?: (meetingId: string) => void
}

async function findFolder(name: string) {
  const folders = await api.folders()
  const needle = name.trim().toLowerCase()
  return folders.find((folder) => folder.name.toLowerCase() === needle)
}

export function noteTitleFromBody(body: string): string {
  for (const line of body.split("\n")) {
    const plain = line.replace(/[#>*`-]/g, "").trim()
    if (plain) {
      return plain.slice(0, 80)
    }
  }
  return ""
}

// createStandaloneNote saves text as one standalone note and returns it.
export async function createStandaloneNote(text: string) {
  const now = new Date().toISOString()
  return api.saveNote({
    id: crypto.randomUUID(),
    title: noteTitleFromBody(text),
    body: text,
    createdAt: now,
    updatedAt: now,
    pinned: false,
    folderId: null,
  })
}

export async function applyAnswerToNotes(
  kind: "summary" | "enhanced" | "notes",
  meetingId: string,
  question: string,
  answer: string
): Promise<void> {
  const instruction = [
    `Apply this exchange to the ${kind}. Keep the existing structure.`,
    `Question: ${question}`,
    `Answer: ${answer}`,
  ].join("\n")
  if (kind === "summary") {
    await api.reviseSummary(meetingId, instruction)
  } else if (kind === "enhanced") {
    await api.reviseEnhanced(meetingId, instruction)
  } else {
    await api.reviseNotes(meetingId, instruction)
  }
}

export async function executeChatAction(
  action: ChatAction,
  ctx: ChatActionContext
): Promise<string> {
  const needMeeting = (): string => {
    if (!ctx.meetingId) {
      throw new Error(ctx.t("chat.actionNeedsMeeting"))
    }
    return ctx.meetingId
  }
  switch (action.kind) {
    case "renameMeeting": {
      const id = needMeeting()
      await api.renameMeeting(id, action.title)
      ctx.onChanged?.(id)
      return ctx.t("chat.renameMeetingDone", { title: action.title })
    }
    case "createFolder": {
      await api.createFolder(action.name)
      return ctx.t("chat.folderCreated", { name: action.name })
    }
    case "renameFolder": {
      const folder = await findFolder(action.from)
      if (!folder) {
        throw new Error(ctx.t("chat.folderNotFound", { name: action.from }))
      }
      await api.renameFolder(folder.id, action.to)
      return ctx.t("chat.folderRenamed", { name: action.to })
    }
    case "moveToFolder": {
      const id = needMeeting()
      const folder = await findFolder(action.folder)
      if (!folder) {
        throw new Error(ctx.t("chat.folderNotFound", { name: action.folder }))
      }
      await api.setMeetingFolder(id, folder.id)
      ctx.onChanged?.(id)
      return ctx.t("chat.movedToFolder", { name: folder.name })
    }
    case "regenerate": {
      const id = needMeeting()
      if (action.target === "summary") {
        await api.summarize(id)
      } else if (action.target === "enhanced") {
        await api.enhanceNotes(id)
      } else {
        await api.reviseNotes(
          id,
          "Regenerate the private notes from the transcript and summary."
        )
      }
      ctx.onChanged?.(id)
      return ctx.t("chat.regenerated", { target: action.target })
    }
    case "importTranscript": {
      const file = ctx.attachments[0]
      if (!file?.text.trim()) {
        throw new Error(ctx.t("chat.actionNeedsAttachment"))
      }
      const title = file.name.replace(/\.[^.]+$/, "") || file.name
      const detail = await api.importTranscript(title, file.text)
      ctx.onImported?.(detail.id)
      return ctx.t("chat.importedTranscript", { title: detail.title })
    }
    case "createNote": {
      const body = (action.text ?? ctx.lastAnswer ?? "").trim()
      if (!body) {
        throw new Error(ctx.t("chat.noteNeedsContent"))
      }
      const note = await createStandaloneNote(body)
      ctx.onNoteCreated?.(note.id)
      return ctx.t("chat.noteCreated", { title: note.title })
    }
    case "chatSettings": {
      return api.chatSetting(action.command)
    }
    case "chatSQL": {
      return api.chatSQLQuery(action.query)
    }
  }
}
