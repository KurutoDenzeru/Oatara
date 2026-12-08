import { NativeModules } from "react-native"

export type AppSettings = {
  ui_language?: string
  meeting_language?: string
  ollama_url?: string
  ollama_model?: string
  ai_provider?: string
  ai_base_url?: string
  lm_studio_url?: string
  ai_model?: string
  ai_acp_command?: string
  accent?: string
  appearance?: string
  [key: string]: unknown
}

type SettingsModule = {
  load(): Promise<AppSettings>
  save(values: Record<string, unknown>): Promise<void>
}

const native = NativeModules.MuesliSettings as SettingsModule | undefined

export const settingsAvailable = Boolean(native)

const unavailable = () =>
  Promise.reject(new Error("MuesliSettings is not linked"))

export const settings: SettingsModule = native ?? {
  load: unavailable,
  save: unavailable,
}
