import {
  AUTO,
  familyFor,
  language,
  LANGUAGES,
  model,
  models,
  senseVoiceLanguage,
  supports,
  whisperLanguage,
} from "../src/native/registry"

describe("the language catalog", () => {
  it("covers the version-1 languages", () => {
    expect(LANGUAGES).toHaveLength(20)
  })

  it("has no duplicate codes", () => {
    const codes = new Set(LANGUAGES.map((entry) => entry.code))
    expect(codes.size).toBe(LANGUAGES.length)
  })

  it("holds every planned language", () => {
    const planned = [
      "en",
      "es",
      "fr",
      "de",
      "pt",
      "it",
      "nl",
      "zh",
      "yue",
      "ja",
      "ko",
      "ru",
      "th",
      "hi",
      "fil",
      "ar",
      "vi",
      "id",
      "bn",
      "tr",
    ]
    for (const code of planned) {
      expect(language(code)).toBeDefined()
    }
  })
})

describe("familyFor", () => {
  it("uses the language's own model", () => {
    expect(familyFor("en")).toBe("parakeet")
    expect(familyFor("ja")).toBe("sense_voice")
    expect(familyFor("ru")).toBe("whisper")
  })

  it("uses Whisper for auto-detect", () => {
    expect(familyFor(AUTO)).toBe("whisper")
  })

  it("honors the forced model", () => {
    expect(familyFor("en", "whisper")).toBe("whisper")
  })

  it("falls back to Whisper for an unknown language", () => {
    expect(familyFor("xx")).toBe("whisper")
  })
})

describe("supports", () => {
  it("lets Whisper cover every language", () => {
    expect(supports("whisper", "ja")).toBe(true)
  })

  it("keeps the other families to their own languages", () => {
    expect(supports("sense_voice", "ja")).toBe(true)
    expect(supports("parakeet", "ja")).toBe(false)
    expect(supports("parakeet", "en")).toBe(true)
  })
})

describe("the model values", () => {
  it("passes no language for auto-detect", () => {
    expect(whisperLanguage(AUTO)).toBeNull()
    expect(whisperLanguage("es")).toBe("es")
  })

  it("passes auto for a language SenseVoice does not know", () => {
    expect(senseVoiceLanguage("ja")).toBe("ja")
    expect(senseVoiceLanguage("ru")).toBe("auto")
  })

  it("gives every model a download address and a license", () => {
    for (const entry of models()) {
      expect(entry.archiveUrl.startsWith("https://")).toBe(true)
      expect(entry.license.length).toBeGreaterThan(0)
      expect(entry.sizeBytes).toBeGreaterThan(100 * 1024 * 1024)
    }
  })

  it("groups the languages per model", () => {
    const total = models().reduce(
      (sum, entry) => sum + entry.languages.length,
      0
    )
    expect(total).toBe(LANGUAGES.length)
  })

  it("keeps the slow Whisper out of the language list", () => {
    expect(model("whisper_medium").languages).toHaveLength(0)
  })
})
