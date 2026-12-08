/**
 * Note recipes: named instructions that shape the summary prompt.
 */

export type Recipe = {
  id: string
  name: string
  instructions: string
  builtin: boolean
}

/** The recipes that ship with the app. */
export const BUILTINS: Recipe[] = [
  { id: "standard", name: "Standard notes", instructions: "", builtin: true },
  {
    id: "actions",
    name: "Commitments and next steps",
    instructions:
      "Focus on who committed to what, by when, and what unblocks them. " +
      "Keep the summary to two or three sentences about the commitments.",
    builtin: true,
  },
  {
    id: "decisions",
    name: "Decisions and rationale",
    instructions:
      "Focus on what the group decided, the reason for each choice, and the " +
      "alternatives that were rejected. Keep the summary short.",
    builtin: true,
  },
  {
    id: "followup",
    name: "Follow-up email",
    instructions:
      "Write the summary field as a short, ready-to-send follow-up email to the " +
      "participants. Use a neutral greeting, no placeholders, and end with the " +
      "next steps. Keep it under 150 words.",
    builtin: true,
  },
  {
    id: "one_on_one",
    name: "One-on-one",
    instructions:
      "Write coaching-style notes: wins, concerns, growth areas, agreements, and " +
      "follow-ups for the next one-on-one.",
    builtin: true,
  },
  {
    id: "project",
    name: "Project status",
    instructions:
      "Write a project status note: progress, risks, blockers, decisions, and " +
      "next steps. Use short plain sentences.",
    builtin: true,
  },
]

/** The builtin recipes first, then the custom ones. */
export function listRecipes(custom: Recipe[]): Recipe[] {
  return [...BUILTINS, ...custom]
}

/** The instructions of a recipe id: a builtin or a custom saved recipe. */
export function recipeInstructions(id: string, custom: Recipe[]): string {
  const builtin = BUILTINS.find((entry) => entry.id === id)
  if (builtin !== undefined) {
    return builtin.instructions
  }
  return custom.find((entry) => entry.id === id)?.instructions ?? ""
}
