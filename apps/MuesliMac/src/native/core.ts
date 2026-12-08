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
  dir: string
  seconds: number
  micPath: string
  systemPath: string
  mixedPath: string
}

export type SpeakerWindow = {
  start_ms: number
  end_ms: number
  speaker: string
}

type CoreModule = {
  permissions(): Promise<Permissions>
  requestMicrophone(): Promise<boolean>
  requestScreen(): Promise<boolean>
  inputDevices(): Promise<InputDevice[]>
  startRecording(): Promise<{ started: boolean; dir: string }>
  stopRecording(dir: string): Promise<SystemRecording>
  speakerTimeline(micPath: string, systemPath: string): Promise<SpeakerWindow[]>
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
  startRecording: unavailable,
  stopRecording: unavailable,
  speakerTimeline: unavailable,
}
