import { NativeEventEmitter, NativeModules } from "react-native"

export type LiveSegment = {
  start_ms: number
  end_ms: number
  text: string
  skipped_ms: number
}

type LiveModule = {
  startLive(
    micPath: string,
    systemPath: string,
    language: string,
  ): Promise<void>
  stopLive(): Promise<void>
}

const native = NativeModules.MuesliLive as LiveModule | undefined

export const liveAvailable = Boolean(native)

const unavailable = () => Promise.reject(new Error("MuesliLive is not linked"))

export const live: LiveModule = native ?? {
  startLive: unavailable,
  stopLive: unavailable,
}

const emitter =
  native === undefined
    ? null
    : new NativeEventEmitter(
        native as unknown as ConstructorParameters<
          typeof NativeEventEmitter
        >[0],
      )

/** Subscribes to the transcript that arrives while the meeting runs. */
export function onLiveSegment(
  handler: (segment: LiveSegment) => void,
): () => void {
  if (emitter === null) {
    return () => undefined
  }
  const subscription = emitter.addListener("muesli:live", handler)
  return () => subscription.remove()
}
