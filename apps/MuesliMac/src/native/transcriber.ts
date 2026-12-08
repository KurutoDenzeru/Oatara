import { NativeModules } from "react-native"

export type TranscriptSegment = {
  start_ms: number
  end_ms: number
  text: string
  speaker?: string
}

type TranscriberModule = {
  transcribeFile(
    path: string,
    language: string,
  ): Promise<{ segments: TranscriptSegment[] }>
}

const native = NativeModules.MuesliTranscriber as TranscriberModule | undefined

export const transcriberAvailable = Boolean(native)

/** Transcribes a WAV file with the bundled sherpa-onnx Whisper model. */
export async function transcribeFile(
  path: string,
  language = "en",
): Promise<TranscriptSegment[]> {
  if (!native) {
    throw new Error("MuesliTranscriber is not linked")
  }
  const result = await native.transcribeFile(path, language)
  return result.segments
}
