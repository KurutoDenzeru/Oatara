import type { FrameEmitter } from "@/lib/audio/frame-source"
import type { VisualFrame } from "@/lib/audio/types"

/** Ring buffer of poll levels for waveform visualizers. */
export function levelHistory() {
  return { ring: new Float32Array(120), pos: 0, count: 0 }
}

export type LevelHistory = ReturnType<typeof levelHistory>

/**
 * Push one poll level (0..1 linear RMS) as a visual frame. RMS is linear and
 * quiet speech sits near 0.02, so a dB curve moves the bar with the voice.
 */
export function pushLevel(
  state: LevelHistory,
  level: number,
  emitter: FrameEmitter<VisualFrame>,
  intervalMs: number
) {
  const db = 20 * Math.log10(Math.max(level, 1e-6))
  const scaled = Math.min(1, Math.max(0, (db + 60) / 48))
  state.ring[state.pos] = scaled
  state.pos = (state.pos + 1) % state.ring.length
  state.count = Math.min(state.count + 1, state.ring.length)
  emitter.emit({
    bands: new Float32Array(0),
    history: state.ring,
    historyStart: state.count < state.ring.length ? 0 : state.pos,
    historyLength: state.count,
    historyUpdatedAt: performance.now(),
    historyIntervalMs: intervalMs,
    peakDb: db,
  })
}
