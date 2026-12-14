import { useCallback, useEffect, useRef, useState } from "react"

import { api } from "@/lib/api"
import type { RecordingStatus, StartOptions, StopResult } from "@/lib/types"

const IDLE: RecordingStatus = {
  active: false,
  meetingId: null,
  elapsedMs: 0,
  micLevel: 0,
  systemLevel: 0,
  micStarted: false,
  micOn: false,
  systemStarted: false,
  systemOn: false,
  paused: false,
}

const POLL_TIMEOUT_MS = 3000
const START_SETTLE_MS = 5000

/** One status poll. A wedged native call must not stall the poll chain. */
async function pollStatus(): Promise<RecordingStatus> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      api.recordingStatus(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error("recording status timed out")),
          POLL_TIMEOUT_MS
        )
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

export interface RecordingController {
  status: RecordingStatus
  busy: boolean
  error: string | null
  start: (options: StartOptions) => Promise<boolean>
  stop: () => Promise<StopResult | null>
  setPaused: (paused: boolean) => Promise<void>
  clearError: () => void
}

/** Live recording state. Polls the Rust side so a crash or an outside stop shows up. */
export function useRecording(): RecordingController {
  const [status, setStatus] = useState<RecordingStatus>(IDLE)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const pendingRef = useRef<{
    op: "start" | "stop"
    at: number
    seq: number
  } | null>(null)
  const pollSeqRef = useRef(0)

  // The poll reports backend truth. If a start or stop call wedges, the
  // poll still lands the state and frees the buttons.
  const settleFrom = useCallback((next: RecordingStatus, pollSeq: number) => {
    const pending = pendingRef.current
    if (!pending) {
      return
    }
    if (pollSeq <= pending.seq) {
      return
    }
    const landed =
      (pending.op === "stop" && !next.active) ||
      (pending.op === "start" && next.active) ||
      (pending.op === "start" &&
        !next.active &&
        Date.now() - pending.at > START_SETTLE_MS)
    if (landed) {
      pendingRef.current = null
      setBusy(false)
    }
  }, [])
  useEffect(() => {
    let alive = true
    let timer: ReturnType<typeof setTimeout>
    const poll = async () => {
      const seq = ++pollSeqRef.current
      try {
        const next = await pollStatus()
        if (alive) {
          setStatus(next)
          settleFrom(next, seq)
        }
      } catch {
        // A failed poll is not worth an error banner; the next tick retries.
      }
      if (alive) {
        timer = setTimeout(poll, 800)
      }
    }
    void poll()
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [settleFrom])

  const start = useCallback(async (options: StartOptions) => {
    const pending = {
      op: "start" as const,
      at: Date.now(),
      seq: pollSeqRef.current,
    }
    pendingRef.current = pending
    setBusy(true)
    setError(null)
    try {
      setStatus(await api.startRecording(options))
      return true
    } catch (failure) {
      setError(String(failure))
      return false
    } finally {
      if (pendingRef.current === pending) {
        pendingRef.current = null
        setBusy(false)
      }
    }
  }, [])

  const stop = useCallback(async (): Promise<StopResult | null> => {
    const pending = {
      op: "stop" as const,
      at: Date.now(),
      seq: pollSeqRef.current,
    }
    pendingRef.current = pending
    setBusy(true)
    setError(null)
    try {
      const result = await api.stopRecording()
      setStatus(IDLE)
      return result
    } catch (failure) {
      setError(String(failure))
      return null
    } finally {
      if (pendingRef.current === pending) {
        pendingRef.current = null
        setBusy(false)
      }
    }
  }, [])

  const setPaused = useCallback(
    async (paused: boolean) => {
      try {
        await api.setRecordingPaused(paused)
      } catch (failure) {
        setError(String(failure))
        return
      }
      try {
        const seq = ++pollSeqRef.current
        settleFrom(await pollStatus(), seq)
      } catch {
        // The next poll tick lands the fresh state.
      }
    },
    [settleFrom]
  )

  const clearError = useCallback(() => setError(null), [])

  return { status, busy, error, start, stop, setPaused, clearError }
}
