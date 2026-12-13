/**
 * Source matching for summary paragraphs.
 *
 * Each enhanced-note paragraph gets the transcript segment with the
 * strongest word overlap, so a reader can jump from a claim back to
 * the spoken line behind it. Matching stays local and lexical: no
 * extra model call, and a miss simply renders no chip.
 */

export interface SourceSegment {
  index: number
  startMs: number
  text: string
}

const STOP_WORDS: Record<string, boolean> = {
  the: true,
  and: true,
  for: true,
  with: true,
  that: true,
  this: true,
  from: true,
  are: true,
  was: true,
  were: true,
  will: true,
  would: true,
  about: true,
  into: true,
  over: true,
  after: true,
  before: true,
  their: true,
  they: true,
  them: true,
  then: true,
  than: true,
  when: true,
  what: true,
  which: true,
  while: true,
  team: true,
  meeting: true,
}

function tokens(text: string): Set<string> {
  const found = new Set<string>()
  const words = text.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}'-]*/gu) ?? []
  for (const word of words) {
    const clean = word.replace(/^-+|-+$/g, "")
    if (clean.length >= 3 && !STOP_WORDS[clean]) {
      found.add(clean)
    }
  }
  return found
}

/**
 * Best segment for one paragraph, or null when no segment shares
 * enough content words to claim a source.
 */
export function bestSourceForParagraph(
  text: string,
  segments: SourceSegment[]
): SourceSegment | null {
  const wanted = tokens(text)
  if (wanted.size < 2 || segments.length === 0) {
    return null
  }
  let best: SourceSegment | null = null
  let bestScore = 0
  let bestShared = 0
  for (const segment of segments) {
    const own = tokens(segment.text)
    if (own.size === 0) {
      continue
    }
    let shared = 0
    for (const word of wanted) {
      if (own.has(word)) {
        shared++
      }
    }
    if (shared < 2) {
      continue
    }
    const score = shared / Math.sqrt(wanted.size * own.size)
    if (score > bestScore || (score === bestScore && shared > bestShared)) {
      best = segment
      bestScore = score
      bestShared = shared
    }
  }
  return bestScore >= 0.15 ? best : null
}

/** Split note Markdown into blank-line-separated blocks. */
export function splitParagraphs(source: string): string[] {
  return source
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter((block) => block.length > 0)
}
