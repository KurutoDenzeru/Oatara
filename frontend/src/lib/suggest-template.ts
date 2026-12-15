/**
 * Template ordering and title-based suggestions for note templates.
 *
 * Favorites sort first in every picker. Suggestions stay a local
 * keyword scan over the meeting title: the first matching rule wins,
 * and no match renders no suggestion.
 */

export interface TemplateLike {
  id: string
  name: string
  favorite?: boolean
}

/** Stable sort with favorites ahead, preserving list order otherwise. */
export function favoriteFirst<T extends TemplateLike>(templates: T[]): T[] {
  return templates.toSorted(
    (a, b) => Number(b.favorite ?? false) - Number(a.favorite ?? false)
  )
}

const RULES: [string, string[]][] = [
  ["hiring_debrief", ["debrief"]],
  ["ic_memo", ["ic memo", "investment committee"]],
  ["board_update", ["board"]],
  ["investor_update", ["investor"]],
  ["prd_review", ["prd"]],
  ["sprint_planning", ["sprint planning", "sprint"]],
  ["retrospective", ["retro", "retrospective"]],
  ["standup", ["standup", "stand-up", "daily sync"]],
  ["discovery", ["discovery", "prospect"]],
  ["sales_call", ["sales"]],
  [
    "customer_interview",
    ["customer interview", "user research", "user interview"],
  ],
  ["design_crit", ["design crit", "design review"]],
  ["project_kickoff", ["kickoff", "kick-off"]],
  ["one_on_one", ["1:1", "1-1", "one-on-one", "one on one"]],
  ["interview", ["interview"]],
  ["weekly_team", ["weekly"]],
]

/** Best builtin template id for a meeting title, or null. */
export function suggestTemplateId(
  title: string,
  templates: TemplateLike[]
): string | null {
  const lower = title.toLowerCase()
  const known = new Set(templates.map((template) => template.id))
  for (const [id, keywords] of RULES) {
    if (!known.has(id)) {
      continue
    }
    if (keywords.some((keyword) => lower.includes(keyword))) {
      return id
    }
  }
  return null
}
