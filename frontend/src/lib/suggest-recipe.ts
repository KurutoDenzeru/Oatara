/**
 * Template ordering and title-based suggestions for note recipes.
 *
 * Favorites sort first in every picker. Suggestions stay a local
 * keyword scan over the meeting title: the first matching rule wins,
 * and no match renders no suggestion.
 */

export interface RecipeLike {
  id: string
  name: string
  favorite?: boolean
}

/** Stable sort with favorites ahead, preserving list order otherwise. */
export function favoriteFirst<T extends RecipeLike>(recipes: T[]): T[] {
  return [...recipes].sort(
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

/** Best builtin recipe id for a meeting title, or null. */
export function suggestRecipeId(
  title: string,
  recipes: RecipeLike[]
): string | null {
  const lower = title.toLowerCase()
  const known = new Set(recipes.map((recipe) => recipe.id))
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
