import { NativeModules } from "react-native"

export type Permissions = {
  microphone: "granted" | "denied" | "undetermined"
  screen: boolean
}

export type InputDevice = {
  id: string
  name: string
}

export type SystemRecording = {
  path: string
  seconds: number
}

type CoreModule = {
  permissions(): Promise<Permissions>
  requestMicrophone(): Promise<boolean>
  requestScreen(): Promise<boolean>
  inputDevices(): Promise<InputDevice[]>
  startSystemAudio(): Promise<{ started: boolean; path: string }>
  stopSystemAudio(): Promise<SystemRecording | null>
}

const native = NativeModules.MuesliCore as CoreModule | undefined

/** True when the native core linked; false in tests and on unsupported hosts. */
export const coreAvailable = Boolean(native)

const unavailable = () => Promise.reject(new Error("MuesliCore is not linked"))

export const core: CoreModule = native ?? {
  permissions: unavailable,
  requestMicrophone: unavailable,
  requestScreen: unavailable,
  inputDevices: unavailable,
  startSystemAudio: unavailable,
  stopSystemAudio: unavailable,
}
