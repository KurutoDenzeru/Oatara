import i18n from "i18next"
import { initReactI18next } from "react-i18next"

import ar from "./locales/ar.json"
import bn from "./locales/bn.json"
import de from "./locales/de.json"
import en from "./locales/en.json"
import es from "./locales/es.json"
import fr from "./locales/fr.json"
import fa from "./locales/fa.json"
import he from "./locales/he.json"
import hi from "./locales/hi.json"
import id from "./locales/id.json"
import it from "./locales/it.json"
import ja from "./locales/ja.json"
import ko from "./locales/ko.json"
import pl from "./locales/pl.json"
import pt from "./locales/pt.json"
import ru from "./locales/ru.json"
import tl from "./locales/tl.json"
import tr from "./locales/tr.json"
import uk from "./locales/uk.json"
import vi from "./locales/vi.json"
import zh from "./locales/zh.json"
import ur from "./locales/ur.json"

export const UI_LANGUAGES = [
  { code: "en", label: "English" },
  { code: "es", label: "Español" },
  { code: "pt", label: "Português" },
  { code: "fr", label: "Français" },
  { code: "de", label: "Deutsch" },
  { code: "it", label: "Italiano" },
  { code: "ja", label: "日本語" },
  { code: "ko", label: "한국어" },
  { code: "zh", label: "简体中文" },
  { code: "hi", label: "हिन्दी" },
  { code: "id", label: "Bahasa Indonesia" },
  { code: "ru", label: "Русский" },
  { code: "vi", label: "Tiếng Việt" },
  { code: "tr", label: "Türkçe" },
  { code: "pl", label: "Polski" },
  { code: "uk", label: "Українська" },
  { code: "tl", label: "Tagalog" },
  { code: "bn", label: "বাংলা" },
  { code: "ar", label: "العربية" },
  { code: "fa", label: "فارسی" },
  { code: "he", label: "עברית" },
  { code: "ur", label: "اردو" },
] as const

export type UiLanguageCode = (typeof UI_LANGUAGES)[number]["code"]

/** Base language of a BCP 47 tag when a UI catalog exists, else English. */
export function supportedUiLanguage(tag: string): UiLanguageCode {
  const base = tag.toLowerCase().split("-")[0]
  if (base === "fil") {
    return "tl"
  }
  return UI_LANGUAGES.some((language) => language.code === base)
    ? (base as UiLanguageCode)
    : "en"
}

void i18n.use(initReactI18next).init({
  resources: {
    en: { translation: en },
    es: { translation: es },
    pt: { translation: pt },
    fr: { translation: fr },
    de: { translation: de },
    it: { translation: it },
    ja: { translation: ja },
    ko: { translation: ko },
    zh: { translation: zh },
    hi: { translation: hi },
    id: { translation: id },
    ru: { translation: ru },
    vi: { translation: vi },
    tr: { translation: tr },
    pl: { translation: pl },
    uk: { translation: uk },
    tl: { translation: tl },
    bn: { translation: bn },
    ar: { translation: ar },
    fa: { translation: fa },
    he: { translation: he },
    ur: { translation: ur },
  },
  lng: "en",
  fallbackLng: "en",
  interpolation: { escapeValue: false },
  returnNull: false,
})

const RTL_LANGUAGES: Record<string, true> = {
  ar: true,
  fa: true,
  he: true,
  ur: true,
}

export function setUiLanguage(language: string) {
  const next = supportedUiLanguage(language)
  document.documentElement.lang = next
  document.documentElement.dir = RTL_LANGUAGES[next] ? "rtl" : "ltr"
  if (next !== i18n.language) {
    void i18n.changeLanguage(next)
  }
}

export default i18n
