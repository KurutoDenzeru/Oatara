import { useCallback, useEffect, useState } from "react"

import { api } from "@/lib/api"
import type { RecordingStatus, StartOptions, StopResult } from "@/lib/types"

const IDLE: RecordingStatus = {
  active: false,
  meetingId: null,
  elapsedMs: 0,
  micLevel: 0,
  systemLevel: 0,
}

export interface RecordingController {
  status: RecordingStatus
  busy: boolean
  error: string | null
  start: (options: StartOptions) => Promise<boolean>
  stop: () => Promise<StopResult | null>
  clearError: () => void
}

/** Live recording state. Polls the Rust side so a crash or an outside stop shows up. */
export function useRecording(): RecordingController {
  const [status, setStatus] = useState<RecordingStatus>(IDLE)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    let timer: ReturnType<typeof setTimeout>
    const poll = async () => {
      try {
        const next = await api.recordingStatus()
        if (alive) {
          setStatus(next)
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
  }, [])

  const start = useCallback(async (options: StartOptions) => {
    setBusy(true)
    setError(null)
    try {
      setStatus(await api.startRecording(options))
      return true
    } catch (failure) {
      setError(String(failure))
      return false
    } finally {
      setBusy(false)
    }
  }, [])

  const stop = useCallback(async (): Promise<StopResult | null> => {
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
      setBusy(false)
    }
  }, [])

  const clearError = useCallback(() => setError(null), [])

  return { status, busy, error, start, stop, clearError }
}
