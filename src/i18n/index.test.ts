import { describe, expect, it } from "vitest"

import i18n, { UI_LANGUAGES, supportedUiLanguage } from "./index"

type Bundle = Record<string, unknown>

/** Flatten a nested locale bundle into dotted keys. */
function flatten(bundle: Bundle, prefix = ""): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(bundle)) {
    const path = prefix ? `${prefix}.${key}` : key
    if (value !== null && typeof value === "object") {
      Object.assign(out, flatten(value as Bundle, path))
    } else {
      out[path] = String(value)
    }
  }
  return out
}

/** Sorted placeholder names, so {{a}} {{b}} counts as [a, b]. */
function placeholders(text: string): string[] {
  return [...text.matchAll(/\{\{(\w+)\}\}/g)].map((match) => match[1]).sort()
}

/** The resource bundle i18next registered for one UI language. */
function bundle(code: string): Record<string, string> {
  const found = i18n.getResourceBundle(code, "translation") as
    | Bundle
    | undefined
  expect(found, `locale ${code}`).toBeDefined()
  return flatten(found ?? {})
}

describe("UI locales", () => {
  const english = bundle("en")

  it("ships twenty-two languages", () => {
    expect(UI_LANGUAGES.map((language) => language.code)).toEqual([
      "en",
      "es",
      "pt",
      "fr",
      "de",
      "it",
      "ja",
      "ko",
      "zh",
      "hi",
      "id",
      "ru",
      "vi",
      "tr",
      "pl",
      "uk",
      "tl",
      "bn",
      "ar",
      "fa",
      "he",
      "ur",
    ])
  })

  it("keeps every locale at key and placeholder parity with English", () => {
    for (const { code } of UI_LANGUAGES) {
      const locale = bundle(code)
      expect(Object.keys(locale).sort(), code).toEqual(
        Object.keys(english).sort()
      )
      for (const key of Object.keys(english)) {
        expect(placeholders(locale[key] ?? ""), `${code} ${key}`).toEqual(
          placeholders(english[key])
        )
      }
    }
  })

  it("maps region tags to the shipped base language", () => {
    expect(supportedUiLanguage("pt-BR")).toBe("pt")
    expect(supportedUiLanguage("ES-es")).toBe("es")
    expect(supportedUiLanguage("zh-CN")).toBe("zh")
    expect(supportedUiLanguage("fil-PH")).toBe("tl")
    expect(supportedUiLanguage("xx-YY")).toBe("en")
  })
})
