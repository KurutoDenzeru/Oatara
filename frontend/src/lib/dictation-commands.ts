export type DictationCommand =
  | { kind: "new_note"; title: string; body: string }
  | { kind: "new_meeting_note" }
  | { kind: "append_note"; text: string }
  | { kind: "save_note" }
  | { kind: "discard_note" }
  | { kind: "create_template"; name: string }

export const DICTATION_COMMAND_EVENT = "oatara:dictation-command"

/**
 * Parse a spoken command from a finished in-app dictation transcript.
 * Ordinary prose returns null so it is inserted as text.
 */
export function parseDictationCommand(raw: string): DictationCommand | null {
  const text = raw.trim()
  if (!text) {
    return null
  }
  const stripped = text.replace(/^please[\s,]+/i, "").trim()
  if (/^(?:new|create)\s+meeting(?:\s+note)?\s*[.!]?$/i.test(stripped)) {
    return { kind: "new_meeting_note" }
  }
  const note = /^(?:new|create)\s+(?:standalone\s+)?note\b/i.exec(stripped)
  if (note) {
    const rawRest = stripped.slice(note[0].length)
    if (/^\s*[.!?]*\s*$/.test(rawRest)) {
      return { kind: "new_note", title: "", body: "" }
    }
    const titled = /^\s+(?:titled|called)\s+(.+)$/i.exec(rawRest)
    const delimited = /^\s*[:-]\s*(.+)$/s.exec(rawRest)
    if (!titled && !delimited) {
      return null
    }
    const value = (titled ? titled[1] : delimited![1]).trim()
    const colon = value.indexOf(":")
    if (colon > 0) {
      return {
        kind: "new_note",
        title: value.slice(0, colon).trim(),
        body: value.slice(colon + 1).trim(),
      }
    }
    if (titled) {
      const sentence = /^(.+?[.!?])\s+(.+)$/.exec(value)
      if (sentence) {
        return {
          kind: "new_note",
          title: sentence[1].replace(/[.!?]+$/, "").trim(),
          body: sentence[2].trim(),
        }
      }
      return { kind: "new_note", title: value, body: "" }
    }
    return { kind: "new_note", title: "", body: value }
  }
  const append =
    /^(?:append(?:\s+this)?\s+(?:to\s+)?(?:the\s+)?(?:current\s+)?note|add\s+to\s+note)\b[\s,:;-]*(.*)$/i.exec(
      stripped
    )
  if (append?.[1].trim()) {
    return { kind: "append_note", text: append[1].trim() }
  }
  if (
    /^(?:save\s+(?:the\s+|this\s+)?note|save\s+changes)\s*[.!]?$/i.test(
      stripped
    )
  ) {
    return { kind: "save_note" }
  }
  if (
    /^(?:discard\s+(?:the\s+|this\s+)?(?:note\s+)?changes|discard\s+(?:the\s+|this\s+)?note)\s*[.!]?$/i.test(
      stripped
    )
  ) {
    return { kind: "discard_note" }
  }
  const template = /^(?:new|create)\s+template\b[\s,:;-]*(.*)$/i.exec(stripped)
  if (template) {
    const name = template[1].replace(/[.!?]+$/, "").trim()
    return { kind: "create_template", name: name || "Untitled template" }
  }
  return null
}
