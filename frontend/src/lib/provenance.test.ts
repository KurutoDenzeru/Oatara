import { describe, expect, it } from "vitest"

import { bestSourceForParagraph, splitParagraphs } from "./provenance"

const SEGMENTS = [
  {
    index: 0,
    startMs: 0,
    text: "We reviewed the migration timeline and the database cutover plan.",
  },
  {
    index: 1,
    startMs: 30000,
    text: "Ana raised concerns about pricing for enterprise customers.",
  },
  {
    index: 2,
    startMs: 75000,
    text: "The launch moved to March because of staffing gaps.",
  },
]

describe("bestSourceForParagraph", () => {
  it("picks the segment with the strongest word overlap", () => {
    const hit = bestSourceForParagraph(
      "Pricing for enterprise customers raised concerns in the pricing discussion.",
      SEGMENTS
    )
    expect(hit?.index).toBe(1)
  })

  it("returns null when no segment shares enough words", () => {
    const hit = bestSourceForParagraph(
      "Unrelated note about gardening tomatoes and soil acidity levels.",
      SEGMENTS
    )
    expect(hit).toBeNull()
  })

  it("returns null for very short paragraphs", () => {
    expect(bestSourceForParagraph("Next steps:", SEGMENTS)).toBeNull()
  })
})

describe("splitParagraphs", () => {
  it("splits blocks on blank lines and trims empties", () => {
    expect(splitParagraphs("One.\n\n\nTwo.\n")).toEqual(["One.", "Two."])
  })
})
