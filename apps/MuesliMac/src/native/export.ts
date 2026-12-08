import type { MeetingDetail, Note } from "./store"

/** `h:mm:ss` or `m:ss`. */
export function timestamp(ms: number): string {
  const totalSeconds = Math.floor(Math.max(ms, 0) / 1000)
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`
  }
  return `${minutes}:${String(seconds).padStart(2, "0")}`
}

/** A duration in minutes, or hours and minutes. */
export function humanDuration(ms: number): string {
  const minutes = Math.floor(ms / 60_000)
  if (minutes < 60) {
    return `${minutes} min`
  }
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`
}

/** The name the user gave a speaker, or its label. */
function displayName(detail: MeetingDetail, label: string): string {
  // The column holds a JSON object of label to name.
  let speakers: Record<string, string> = {}
  try {
    speakers = JSON.parse(detail.speakers) as Record<string, string>
  } catch {
    speakers = {}
  }
  const name = speakers[label]?.trim()
  return name !== undefined && name !== "" ? name : label
}

/** The language of a meeting, in words. */
function languageLabel(code: string): string {
  if (code === "auto") {
    return "Auto-detect"
  }
  return code
}

/** Markdown export of a meeting: the note plus the transcript. */
export function meetingMarkdown(detail: MeetingDetail): string {
  let out = `# ${detail.title}\n\n`
  out += `**Date:** ${detail.started_at}\n\n`
  out += `**Duration:** ${humanDuration(detail.duration_ms)}\n\n`
  out += `**Language:** ${languageLabel(detail.language)}\n\n`

  if (detail.segments.length > 0) {
    const speakers = [
      ...new Set(detail.segments.map((segment) => segment.speaker)),
    ].sort((a, b) => a.localeCompare(b))
    out += `**Speakers:** ${speakers.join(", ")}\n\n`
  }

  if (detail.summary !== null && detail.summary.trim() !== "") {
    out += `## Summary\n\n${detail.summary.trim()}\n\n`
  } else {
    out += "## Summary\n\n_Not generated yet._\n\n"
  }

  const notes = detail.user_notes ?? ""
  if (notes.trim() !== "") {
    out += `## Your notes\n\n${notes.trim()}\n\n`
  }

  const actions = detail.items.filter((item) => item.kind === "action")
  out += "## Action items\n\n"
  if (actions.length === 0) {
    out += "_None._\n\n"
  } else {
    for (const item of actions) {
      const owner = item.owner.trim() === "" ? "" : ` - ${item.owner}`
      out += `- [ ] ${item.text.trim()}${owner}\n`
    }
    out += "\n"
  }

  const decisions = detail.items.filter((item) => item.kind === "decision")
  out += "## Decisions\n\n"
  if (decisions.length === 0) {
    out += "_None._\n\n"
  } else {
    for (const item of decisions) {
      out += `- ${item.text.trim()}\n`
    }
    out += "\n"
  }

  if (detail.segments.length > 0) {
    out += "## Transcript\n\n"
    for (const segment of detail.segments) {
      out += `**[${timestamp(segment.start_ms)}] ${displayName(detail, segment.speaker)}:** ${segment.text.trim()}\n\n`
    }
  }

  if (detail.status === "failed" && detail.error !== null) {
    out += `---\n\n_Last error: ${detail.error}_\n`
  }
  return out
}

/** Markdown export of a standalone note. */
export function noteMarkdown(note: Note): string {
  const title = note.title.trim() === "" ? "Quick note" : note.title.trim()
  let out = `# ${title}\n\n`
  out += `**Created:** ${note.created_at}\n\n`
  if (note.body.trim() !== "") {
    out += `${note.body.trim()}\n`
  }
  return out
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
}

/** HTML export of a meeting. */
export function meetingHtml(detail: MeetingDetail): string {
  let body = `<h1>${escapeHtml(detail.title)}</h1>`
  body += `<p class="meta">${escapeHtml(detail.started_at)} · ${escapeHtml(
    humanDuration(detail.duration_ms)
  )} · ${escapeHtml(languageLabel(detail.language))}</p>`
  if (detail.summary !== null && detail.summary.trim() !== "") {
    body += `<h2>Summary</h2><p>${escapeHtml(detail.summary.trim())}</p>`
  }
  const notes = detail.user_notes ?? ""
  if (notes.trim() !== "") {
    body += `<h2>Your notes</h2><p>${escapeHtml(notes.trim())}</p>`
  }
  const actions = detail.items.filter((item) => item.kind === "action")
  body += "<h2>Action items</h2>"
  body +=
    actions.length === 0
      ? "<p>None.</p>"
      : `<ul>${actions
          .map((item) => `<li>${escapeHtml(item.text.trim())}</li>`)
          .join("")}</ul>`
  const decisions = detail.items.filter((item) => item.kind === "decision")
  body += "<h2>Decisions</h2>"
  body +=
    decisions.length === 0
      ? "<p>None.</p>"
      : `<ul>${decisions
          .map((item) => `<li>${escapeHtml(item.text.trim())}</li>`)
          .join("")}</ul>`
  if (detail.segments.length > 0) {
    body += "<h2>Transcript</h2>"
    for (const segment of detail.segments) {
      body += `<p><strong>[${timestamp(segment.start_ms)}] ${escapeHtml(
        displayName(detail, segment.speaker)
      )}:</strong> ${escapeHtml(segment.text.trim())}</p>`
    }
  }
  return `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(
    detail.title
  )}</title><style>
body { font-family: -apple-system, system-ui, sans-serif; margin: 40px auto; max-width: 720px; line-height: 1.55; color: #1c1c1e; }
h1 { font-size: 28px; } h2 { font-size: 18px; margin-top: 28px; }
.meta { color: #6b6b70; font-size: 13px; }
</style></head><body>${body}</body></html>`
}

/** HTML export of a standalone note. */
export function noteHtml(note: Note): string {
  const title = note.title.trim() === "" ? "Quick note" : note.title.trim()
  return `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(
    title
  )}</title><style>
body { font-family: -apple-system, system-ui, sans-serif; margin: 40px auto; max-width: 720px; line-height: 1.55; color: #1c1c1e; }
</style></head><body><h1>${escapeHtml(title)}</h1><p>${escapeHtml(
    note.body
  )}</p></body></html>`
}
