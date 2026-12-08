import {
  mergeSummaries,
  parseSummary,
  splitTranscript,
  summaryPrompt,
  type Summary,
} from "../src/native/summary"

describe("parseSummary", () => {
  it("reads the model's JSON", () => {
    const parsed = parseSummary(
      '{"summary": "A short meeting.", "actions": [{"text": "Ship it"}], "decisions": []}',
    )
    expect(parsed?.summary).toBe("A short meeting.")
    expect(parsed?.actions).toHaveLength(1)
  })

  it("reads JSON wrapped in a code fence", () => {
    const parsed = parseSummary(
      '```json\n{"summary": "Inside a fence.", "actions": [], "decisions": []}\n```',
    )
    expect(parsed?.summary).toBe("Inside a fence.")
  })

  it("returns null when the model answered with prose", () => {
    expect(parseSummary("I cannot help with that.")).toBeNull()
  })
})

describe("splitTranscript", () => {
  it("keeps a short transcript whole", () => {
    expect(splitTranscript("one\ntwo", 100)).toEqual(["one\ntwo"])
  })

  it("splits at line boundaries", () => {
    const parts = splitTranscript("aaaa\nbbbb\ncccc", 10)
    expect(parts.length).toBeGreaterThan(1)
    expect(parts.join("")).toContain("bbbb")
  })
})

describe("mergeSummaries", () => {
  it("joins the summaries and drops the repeated items", () => {
    const parts: Summary[] = [
      {
        summary: "First part.",
        actions: [{ text: "Ship it" }],
        decisions: [{ text: "Use Rust" }],
      },
      {
        summary: "Second part.",
        actions: [{ text: "ship IT" }],
        decisions: [],
      },
    ]
    const merged = mergeSummaries(parts)
    expect(merged.summary).toBe("First part.\n\nSecond part.")
    expect(merged.actions).toHaveLength(1)
    expect(merged.decisions).toHaveLength(1)
  })
})

describe("summaryPrompt", () => {
  it("asks for the JSON shape the store expects", () => {
    const prompt = summaryPrompt("English", "", false)
    expect(prompt).toContain("Reply with JSON only")
    expect(prompt).toContain("Write in English.")
  })

  it("passes the meeting instructions on", () => {
    const prompt = summaryPrompt("English", "Focus on the budget", false)
    expect(prompt).toContain("Focus on the budget")
  })
})
