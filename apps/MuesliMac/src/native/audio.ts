import { NativeModules } from "react-native"

export type AudioState = {
  playing: boolean
  position: number
  duration: number
}

type AudioModule = {
  play(path: string): Promise<AudioState>
  pause(): Promise<AudioState>
  resume(): Promise<AudioState>
  stop(): Promise<AudioState>
  seek(seconds: number): Promise<AudioState>
  status(): Promise<AudioState>
}

const native = NativeModules.MuesliAudio as AudioModule | undefined

export const audioAvailable = Boolean(native)

const unavailable = () => Promise.reject(new Error("MuesliAudio is not linked"))

export const audio: AudioModule = native ?? {
  play: unavailable,
  pause: unavailable,
  resume: unavailable,
  stop: unavailable,
  seek: unavailable,
  status: unavailable,
}
