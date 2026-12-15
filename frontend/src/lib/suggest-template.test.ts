import { describe, expect, it } from "vitest"

import { favoriteFirst, suggestTemplateId } from "./suggest-template"

const TEMPLATES = [
  { id: "standard", name: "Standard" },
  { id: "standup", name: "Stand-up" },
  { id: "interview", name: "Interview" },
  { id: "hiring_debrief", name: "Debrief" },
  { id: "discovery", name: "Discovery" },
  { id: "sales_call", name: "Sales" },
  { id: "one_on_one", name: "1:1" },
]

describe("suggestTemplateId", () => {
  it("matches standup titles", () => {
    expect(suggestTemplateId("Daily standup notes", TEMPLATES)).toBe("standup")
  })

  it("prefers debrief over interview", () => {
    expect(suggestTemplateId("Interview debrief for Ana", TEMPLATES)).toBe(
      "hiring_debrief"
    )
  })

  it("matches 1:1 titles", () => {
    expect(suggestTemplateId("Weekly 1:1 with Ana", TEMPLATES)).toBe(
      "one_on_one"
    )
  })

  it("returns null without a keyword hit", () => {
    expect(
      suggestTemplateId("Quarterly offsite planning", TEMPLATES)
    ).toBeNull()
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
