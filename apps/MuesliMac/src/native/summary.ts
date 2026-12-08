import { settings } from "./settings"

/** Transcripts longer than this are cut for the prompt. */
const MAX_TRANSCRIPT_CHARS = 48_000

export type SummaryItem = {
  text: string
  owner?: string
  quote?: string
}

export type Summary = {
  summary: string
  actions: SummaryItem[]
  decisions: SummaryItem[]
}

type ChatMessage = { role: "system" | "user" | "assistant"; content: string }

/** One line describing how much reasoning to ask for. */
function effortNote(effort: string): string {
  if (effort === "low") {
    return "Answer directly. Keep the reasoning short."
  }
  if (effort === "high") {
    return "Think carefully before answering. Check each claim against the source."
  }
  return "Reason at a normal depth."
}

/** The prompt that produces the summary, the action items, and the decisions. */
export function summaryPrompt(
  language: string,
  instructions: string,
  hasNotes: boolean,
): string {
  let text =
    `You are a meeting note taker. The meeting transcript uses labels such as "Speaker 1" and "Speaker 2".\n` +
    `Write in ${language}.\n` +
    `Reply with JSON only, using this exact shape:\n` +
    `{"summary": string, "actions": [{"text": string, "owner": string, "quote": string}], "decisions": [{"text": string, "owner": string, "quote": string}]}\n` +
    `Rules:\n` +
    `- summary: 3 to 6 sentences about what the meeting covered and what was agreed.\n` +
    `- actions: concrete tasks someone accepted. owner is the speaker label or empty.\n` +
    `- decisions: choices the group settled. Leave both arrays empty when there is nothing.\n` +
    `- quote: the transcript sentence that supports the item, copied exactly.\n` +
    `- Do not invent owners, dates, or facts.`
  if (instructions.trim() !== "") {
    text += `\nAdditional instructions for this meeting:\n${instructions.trim()}`
  }
  if (hasNotes) {
    text +=
      "\nThe user typed their own notes during the meeting. They appear after the " +
      "transcript. Keep their wording and their emphasis."
  }
  return text
}

/** The prompt that rewrites the first note into the formatted variant. */
export function enhancePrompt(language: string, instructions: string): string {
  let text =
    `You are an editor turning meeting notes into a clean document.\n` +
    `Write in ${language}.\n` +
    `Use Markdown only, with no code fences and no preamble:\n` +
    `- Open with one short paragraph that says what the meeting was for and what was decided.\n` +
    `- Then \`## Key points\`, as a bulleted list of the facts that mattered.\n` +
    `- Then \`## Decisions\`, one bullet each, only real decisions.\n` +
    `- Then \`## Action items\`, one bullet each, in the form \`Owner: task\`. Omit the section when there are none.\n` +
    `- Close with \`## Open questions\` when the meeting left something unresolved.\n` +
    `Rules:\n` +
    `- Keep every name, number, and date exactly as it appears in the source.\n` +
    `- Never invent a fact, an owner, or a deadline.\n` +
    `- Prefer short sentences and plain words. No filler.`
  if (instructions.trim() !== "") {
    text += `\nAdditional instructions for this meeting:\n${instructions.trim()}`
  }
  return text
}

/** Split at line boundaries so a speaker turn is not cut in half. */
export function splitTranscript(text: string, max: number): string[] {
  if (text.length <= max) {
    return [text]
  }
  const parts: string[] = []
  let current = ""
  for (const line of text.split("\n")) {
    if (current.length + line.length + 1 > max && current !== "") {
      parts.push(current)
      current = ""
    }
    current += `${line}\n`
  }
  if (current.trim() !== "") {
    parts.push(current)
  }
  return parts
}

/** Drops the items that repeat an earlier one. */
function dedupeItems(items: SummaryItem[]): SummaryItem[] {
  const seen = new Set<string>()
  const out: SummaryItem[] = []
  for (const item of items) {
    const key = item.text.trim().toLowerCase()
    if (key === "" || seen.has(key)) {
      continue
    }
    seen.add(key)
    out.push(item)
  }
  return out
}

/** Reads the model's JSON, tolerating the code fences some models add. */
export function parseSummary(content: string): Summary | null {
  const trimmed = content.trim()
  const start = trimmed.indexOf("{")
  const end = trimmed.lastIndexOf("}")
  if (start < 0 || end <= start) {
    return null
  }
  try {
    const parsed = JSON.parse(trimmed.slice(start, end + 1)) as Partial<Summary>
    return {
      summary: typeof parsed.summary === "string" ? parsed.summary : "",
      actions: Array.isArray(parsed.actions) ? parsed.actions : [],
      decisions: Array.isArray(parsed.decisions) ? parsed.decisions : [],
    }
  } catch {
    return null
  }
}

/** One chat call to the configured provider. */
async function complete(
  messages: ChatMessage[],
  json: boolean,
): Promise<string> {
  const values = await settings.load()
  const baseUrl = String(
    values.ollama_url ?? "http://127.0.0.1:11434",
  ).replace(/\/+$/, "")
  const model = String(values.ai_model ?? values.ollama_model ?? "")
  if (model === "") {
    throw new Error("Set an AI model in Settings first.")
  }
  const body: Record<string, unknown> = {
    model,
    stream: false,
    options: { temperature: 0.2 },
    messages,
  }
  if (json) {
    body.format = "json"
  }
  const response = await fetch(`${baseUrl}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
  if (!response.ok) {
    throw new Error(`Ollama answered HTTP ${response.status}`)
  }
  const payload = (await response.json()) as {
    message?: { content?: string }
  }
  return payload.message?.content ?? ""
}

/**
 * Produces the summary, the action items, and the decisions of a meeting.
 *
 * Long meetings are summarized in parts and then merged, so the tail of a
 * two-hour recording is not silently dropped.
 */
export async function summarize(
  transcript: string,
  options: {
    language: string
    notes?: string
    instructions?: string
    effort?: string
  },
): Promise<Summary> {
  if (transcript.trim() === "") {
    throw new Error("Transcript is empty")
  }
  const notes = (options.notes ?? "").trim()
  const hasNotes = notes !== ""
  const effort = effortNote(options.effort ?? "medium")
  const parts = splitTranscript(transcript, MAX_TRANSCRIPT_CHARS)

  if (parts.length === 1) {
    let text = parts[0]
    if (hasNotes) {
      text += `\n\nUser notes:\n${notes}`
    }
    const content = await complete(
      [
        {
          role: "system",
          content: `${summaryPrompt(
            options.language,
            options.instructions ?? "",
            hasNotes,
          )}\n${effort}`,
        },
        { role: "user", content: text },
      ],
      true,
    )
    const parsed = parseSummary(content)
    if (parsed === null) {
      throw new Error("The model did not return a usable summary")
    }
    return parsed
  }

  const partials: Summary[] = []
  for (const [index, part] of parts.entries()) {
    let text = part
    if (index === 0 && hasNotes) {
      text += `\n\nUser notes:\n${notes}`
    }
    const content = await complete(
      [
        {
          role: "system",
          content:
            `${summaryPrompt(options.language, options.instructions ?? "", hasNotes && index === 0)}\n` +
            `This transcript is part ${index + 1} of ${parts.length}. Cover only this part.\n${effort}`,
        },
        { role: "user", content: text },
      ],
      true,
    )
    const parsed = parseSummary(content)
    if (parsed !== null) {
      partials.push(parsed)
    }
  }

  const merged = mergeSummaries(partials)
  const mergePrompt =
    `You merge partial meeting notes into one final note.\n` +
    `Write in ${options.language}.\n` +
    `Reply with JSON only, using this exact shape:\n` +
    `{"summary": string, "actions": [{"text": string, "owner": string, "quote": string}], "decisions": [{"text": string, "owner": string, "quote": string}]}\n` +
    `Rules:\n` +
    `- summary: 3 to 6 sentences over the whole meeting.\n` +
    `- Keep every distinct action and decision. Remove duplicates.\n` +
    `- Never invent an owner, a date, or a fact.\n` +
    `- Keep the original quote when one exists.`
  try {
    const content = await complete(
      [
        { role: "system", content: `${mergePrompt}\n${effort}` },
        { role: "user", content: JSON.stringify(merged) },
      ],
      true,
    )
    return parseSummary(content) ?? merged
  } catch {
    return merged
  }
}

/** Merges the partial notes into one. */
export function mergeSummaries(parts: Summary[]): Summary {
  let summary = ""
  const actions: SummaryItem[] = []
  const decisions: SummaryItem[] = []
  for (const part of parts) {
    const text = part.summary.trim()
    if (text !== "") {
      summary = summary === "" ? text : `${summary}\n\n${text}`
    }
    actions.push(...part.actions)
    decisions.push(...part.decisions)
  }
  return {
    summary,
    actions: dedupeItems(actions),
    decisions: dedupeItems(decisions),
  }
}

/** Rewrites the first note into the formatted variant. */
export async function enhance(
  transcript: string,
  baseSummary: string,
  options: {
    language: string
    notes?: string
    instructions?: string
    effort?: string
  },
): Promise<string> {
  if (transcript.trim() === "") {
    throw new Error("Transcript is empty")
  }
  const notes = (options.notes ?? "").trim()
  const effort = effortNote(options.effort ?? "medium")
  const parts = splitTranscript(transcript, MAX_TRANSCRIPT_CHARS)

  const body = (part: string, suffix: string) =>
    `${part}\n\nFirst note:\n${baseSummary.trim()}` +
    (notes === "" ? "" : `\n\nUser notes:\n${notes}`) +
    suffix

  const messages = (text: string): ChatMessage[] => [
    {
      role: "system",
      content: `${enhancePrompt(options.language, options.instructions ?? "")}\n${effort}`,
    },
    { role: "user", content: text },
  ]

  if (parts.length === 1) {
    const content = await complete(messages(body(parts[0], "")), false)
    if (content.trim() === "") {
      throw new Error("The model returned an empty note")
    }
    return content.trim()
  }

  const drafts: string[] = []
  for (const [index, part] of parts.entries()) {
    const suffix = `\n\nThis is part ${index + 1} of ${parts.length}. Draft only this part; the parts are merged afterwards.`
    const content = await complete(messages(body(part, suffix)), false)
    if (content.trim() === "") {
      throw new Error("The model returned an empty note")
    }
    drafts.push(content.trim())
  }

  const combined = drafts.join("\n\n---\n\n")
  const reduceSystem =
    `You merge section drafts into one clean meeting document.\n` +
    `Write in ${options.language}.\n` +
    `Keep every name, number, and date exactly as it appears in the drafts.\n` +
    `Remove duplicated headings and repeated points, and keep the order of the meeting.\n` +
    `Use Markdown only, with no code fences and no preamble.\n` +
    effort
  try {
    const content = await complete(
      [
        { role: "system", content: reduceSystem },
        { role: "user", content: combined.slice(0, MAX_TRANSCRIPT_CHARS) },
      ],
      false,
    )
    return content.trim() === "" ? combined : content.trim()
  } catch {
    return combined
  }
}
