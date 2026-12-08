import { NativeModules } from "react-native"

type AppModule = {
  version(): Promise<string>
  platform(): Promise<string>
  openUrl(url: string): Promise<void>
  openSettingsPane(pane: string): Promise<void>
  saveText(
    fileName: string,
    contents: string,
    fileExtension: string,
  ): Promise<string | null>
}

const native = NativeModules.MuesliApp as AppModule | undefined

export const appAvailable = Boolean(native)

const unavailable = () => Promise.reject(new Error("MuesliApp is not linked"))

export const app: AppModule = native ?? {
  version: unavailable,
  platform: unavailable,
  openUrl: unavailable,
  openSettingsPane: unavailable,
  saveText: unavailable,
}
