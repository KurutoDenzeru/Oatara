import { NativeModules } from "react-native"

export type DetectedMeeting = {
  app: string
  window: string
}

type DetectModule = {
  detect(): Promise<DetectedMeeting | null>
}

const native = NativeModules.MuesliDetect as DetectModule | undefined

export const detectAvailable = Boolean(native)

const unavailable = () =>
  Promise.reject(new Error("MuesliDetect is not linked"))

export const detect: DetectModule = native ?? {
  detect: unavailable,
}
