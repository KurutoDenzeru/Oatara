import { describe, expect, it } from "vitest"

import { favoriteFirst, suggestRecipeId } from "./suggest-recipe"

const RECIPES = [
  { id: "standard", name: "Standard" },
  { id: "standup", name: "Stand-up" },
  { id: "interview", name: "Interview" },
  { id: "hiring_debrief", name: "Debrief" },
  { id: "discovery", name: "Discovery" },
  { id: "sales_call", name: "Sales" },
  { id: "one_on_one", name: "1:1" },
]

describe("suggestRecipeId", () => {
  it("matches standup titles", () => {
    expect(suggestRecipeId("Daily standup notes", RECIPES)).toBe("standup")
  })

  it("prefers debrief over interview", () => {
    expect(suggestRecipeId("Interview debrief for Ana", RECIPES)).toBe(
      "hiring_debrief"
    )
  })

  it("matches 1:1 titles", () => {
    expect(suggestRecipeId("Weekly 1:1 with Ana", RECIPES)).toBe("one_on_one")
  })

  it("returns null without a keyword hit", () => {
    expect(suggestRecipeId("Quarterly offsite planning", RECIPES)).toBeNull()
  })
})

describe("favoriteFirst", () => {
  it("moves favorites ahead and keeps the rest stable", () => {
    const sorted = favoriteFirst([
      { id: "a", name: "A" },
      { id: "b", name: "B", favorite: true },
      { id: "c", name: "C" },
    ])
    expect(sorted.map((entry) => entry.id)).toEqual(["b", "a", "c"])
  })
})
