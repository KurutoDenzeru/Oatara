import { NativeModules } from "react-native"

export type TranscriptSegment = {
  start_ms: number
  end_ms: number
  text: string
  speaker?: string
}

export type SpeakerTurn = {
  start_ms: number
  end_ms: number
  speaker: number
}

type TranscriberModule = {
  transcribeFile(
    path: string,
    language: string,
  ): Promise<{ segments: TranscriptSegment[] }>
  diarizeFile(path: string): Promise<{ turns: SpeakerTurn[] }>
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

/** Finds the speakers in one recording. */
export async function diarizeFile(path: string): Promise<SpeakerTurn[]> {
  if (!native) {
    throw new Error("MuesliTranscriber is not linked")
  }
  const result = await native.diarizeFile(path)
  return result.turns
}

/** The turn that covers the most of `[start, end]`. */
function dominantTurn(
  turns: SpeakerTurn[],
  start: number,
  end: number,
): SpeakerTurn | null {
  let best: { turn: SpeakerTurn; score: number } | null = null
  for (const turn of turns) {
    const score = Math.min(end, turn.end_ms) - Math.max(start, turn.start_ms)
    if (score <= 0) {
      continue
    }
    if (best === null || score > best.score) {
      best = { turn, score }
    }
  }
  return best?.turn ?? null
}

/**
 * Names the speakers in a transcript.
 *
 * Each source is diarized on its own, so a voice in the room never shares a
 * label with a voice on the call. The labels follow the first appearance.
 */
export function assignSpeakers(
  segments: TranscriptSegment[],
  micTurns: SpeakerTurn[],
  systemTurns: SpeakerTurn[],
): TranscriptSegment[] {
  const names = new Map<string, string>()
  let next = 1
  return segments.map((segment) => {
    const source = segment.speaker === "Speaker 2" ? systemTurns : micTurns
    if (source.length === 0) {
      return segment
    }
    const turn = dominantTurn(source, segment.start_ms, segment.end_ms)
    if (turn === null) {
      return segment
    }
    const key = `${segment.speaker ?? "Speaker 1"}:${turn.speaker}`
    let name = names.get(key)
    if (name === undefined) {
      name = `Speaker ${next}`
      next += 1
      names.set(key, name)
    }
    return { ...segment, speaker: name }
  })
}
