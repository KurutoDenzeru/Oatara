import { core, type SpeakerWindow } from "./core"
import { store } from "./store"
import {
  assignSpeakers,
  diarizeFile,
  transcribeFile,
  type TranscriptSegment,
} from "./transcriber"

export type TranscriptionResult = {
  segments: TranscriptSegment[]
  speakers: boolean
}

/**
 * Labels every segment with the source that carried the speech.
 *
 * The louder source wins whenever both are active, so a person in the room
 * and a person on the call stay apart.
 */
function labelSources(
  segments: TranscriptSegment[],
  timeline: SpeakerWindow[]
): TranscriptSegment[] {
  return segments.map((segment) => {
    let best: { speaker: string; score: number } | null = null
    for (const window of timeline) {
      const low = Math.max(window.start_ms, segment.start_ms)
      const high = Math.min(window.end_ms, segment.end_ms)
      if (high <= low) {
        continue
      }
      const score = high - low
      if (best === null) {
        best = { speaker: window.speaker, score }
      } else if (best.speaker === window.speaker) {
        best = { speaker: best.speaker, score: best.score + score }
      } else if (score > best.score) {
        best = { speaker: window.speaker, score }
      }
    }
    return { ...segment, speaker: best?.speaker ?? "Speaker 1" }
  })
}

/**
 * Transcribes a finished recording and writes the segments to the library.
 *
 * The speaker models are optional: without them the segments keep the source
 * label, which still tells the room apart from the call.
 */
export async function transcribeMeeting(
  meetingId: string,
  paths: { mixed: string; mic: string; system: string },
  language = "en"
): Promise<TranscriptionResult> {
  const raw = await transcribeFile(paths.mixed, language)
  let segments = raw
  let speakers = false

  const timeline = await core
    .speakerTimeline(paths.mic, paths.system)
    .catch(() => [] as SpeakerWindow[])
  if (timeline.length > 0) {
    segments = labelSources(segments, timeline)
  }

  const [micTurns, systemTurns] = await Promise.all([
    paths.mic ? diarizeFile(paths.mic).catch(() => []) : Promise.resolve([]),
    paths.system
      ? diarizeFile(paths.system).catch(() => [])
      : Promise.resolve([]),
  ])
  if (micTurns.length > 0 || systemTurns.length > 0) {
    segments = assignSpeakers(segments, micTurns, systemTurns)
    speakers = true
  }

  await store.saveSegments(meetingId, segments)
  return { segments, speakers }
}
