import { NativeEventEmitter, NativeModules } from "react-native"

type ShellModule = {
  openSection(section: string): void
  openSettings(): void
  currentSection(): Promise<string>
  addListener(eventName: string): void
  removeListeners(count: number): void
}

const native = NativeModules.MuesliShell as ShellModule | undefined

const emitter = native ? new NativeEventEmitter(native) : null

/**
 * The native sidebar and the React Native content talk through this module.
 * The sidebar owns navigation, so the screens only render what it selects.
 */
export const shell = {
  available: Boolean(native),
  openSection(section: string) {
    native?.openSection(section)
  },
  openSettings() {
    native?.openSettings()
  },
  currentSection(): Promise<string> {
    return native ? native.currentSection() : Promise.resolve("home")
  },
  listen(onSection: (section: string) => void) {
    const subscription = emitter?.addListener(
      "muesli:section",
      (event: { section: string }) => onSection(event.section)
    )
    return {
      remove() {
        subscription?.remove()
      },
    }
  },
}
