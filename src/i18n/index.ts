import i18n from "i18next"
import { initReactI18next } from "react-i18next"

import en from "./locales/en.json"
import es from "./locales/es.json"

export const UI_LANGUAGES = [
  { code: "en", label: "English" },
  { code: "es", label: "Espanol" },
] as const

void i18n.use(initReactI18next).init({
  resources: {
    en: { translation: en },
    es: { translation: es },
  },
  lng: "en",
  fallbackLng: "en",
  interpolation: { escapeValue: false },
  returnNull: false,
})

export function setUiLanguage(language: string) {
  if (language !== i18n.language) {
    void i18n.changeLanguage(language)
  }
}

export default i18n
