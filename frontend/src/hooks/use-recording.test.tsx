import { act, renderHook, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { useRecording } from "@/hooks/use-recording"
import type { MeetingDetail, StopResult } from "@/lib/types"

const mocks = vi.hoisted(() => ({
  recordingStatus: vi.fn(),
  startRecording: vi.fn(),
  stopRecording: vi.fn(),
}))

vi.mock("@/lib/api", () => ({
  api: {
    folders: vi.fn(async () => []),
    recordingStatus: mocks.recordingStatus,
    startRecording: mocks.startRecording,
    stopRecording: mocks.stopRecording,
  },
  events: {
    transcriptionProgress: vi.fn(async () => () => {}),
    modelProgress: vi.fn(async () => () => {}),
  },
}))

const IDLE = {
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

function meeting(): MeetingDetail {
  return {
    id: "m1",
    folderId: null,
    title: "Weekly sync",
    startedAt: "2026-03-04T09:30:00Z",
    endedAt: null,
    durationMs: 60_000,
    language: "en",
    model: null,
    status: "recorded",
    summary: null,
    enhancedSummary: null,
    error: null,
    app: null,
    userNotes: "",
    speakers: {},
    audioPresent: true,
    canRecover: false,
    diarizationStatus: "",
    platformSpeakers: [],
    segments: [],
    chapters: [],
    items: [],
  }
}

describe("useRecording", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.recordingStatus.mockResolvedValue(IDLE)
  })

  it("polls the status on mount", async () => {
    renderHook(() => useRecording())
    await waitFor(() => expect(mocks.recordingStatus).toHaveBeenCalled())
  })

  it("starts a recording and reports success", async () => {
    mocks.startRecording.mockResolvedValue({
      ...IDLE,
      active: true,
      meetingId: "m1",
    })
    const { result } = renderHook(() => useRecording())

    let started = false
    await act(async () => {
      started = await result.current.start({ mic: true, system: true })
    })

    expect(started).toBe(true)
    expect(mocks.startRecording).toHaveBeenCalledWith({
      mic: true,
      system: true,
    })
    expect(result.current.busy).toBe(false)
  })

  it("surfaces a start failure", async () => {
    mocks.startRecording.mockRejectedValue(
      "Screen Recording permission is required"
    )
    const { result } = renderHook(() => useRecording())

    let started = true
    await act(async () => {
      started = await result.current.start({ mic: true })
    })

    expect(started).toBe(false)
    expect(result.current.error).toContain("Screen Recording permission")
  })

  it("returns the saved meeting on stop", async () => {
    const stop: StopResult = { meeting: meeting(), warnings: [] }
    mocks.stopRecording.mockResolvedValue(stop)
    const { result } = renderHook(() => useRecording())

    let received: StopResult | null = null
    await act(async () => {
      received = await result.current.stop()
    })

    expect(received).toEqual(stop)
    expect(result.current.status.active).toBe(false)
  })

  it("surfaces a stop failure and keeps the error", async () => {
    mocks.stopRecording.mockRejectedValue("Capture thread stopped unexpectedly")
    const { result } = renderHook(() => useRecording())

    let received: StopResult | null = { meeting: meeting(), warnings: [] }
    await act(async () => {
      received = await result.current.stop()
    })

    expect(received).toBeNull()
    expect(result.current.error).toContain("Capture thread stopped")
  })

  it("clears the error on request", async () => {
    mocks.startRecording.mockRejectedValue("nope")
    const { result } = renderHook(() => useRecording())

    await act(async () => {
      await result.current.start({})
    })
    expect(result.current.error).toBe("nope")

    act(() => result.current.clearError())
    expect(result.current.error).toBeNull()
  })

  it("frees busy from the poll when a start call never settles", async () => {
    mocks.startRecording.mockReturnValue(new Promise(() => {}))
    const { result } = renderHook(() => useRecording())
    await act(async () => {
      void result.current.start({ mic: true })
    })
    expect(result.current.busy).toBe(true)

    mocks.recordingStatus.mockResolvedValue({
      ...IDLE,
      active: true,
      meetingId: "m1",
    })
    await waitFor(() => expect(result.current.busy).toBe(false), {
      timeout: 3000,
    })
    expect(result.current.status.active).toBe(true)
  })

  it("frees busy from the poll when a stop call never settles", async () => {
    mocks.stopRecording.mockReturnValue(new Promise(() => {}))
    const { result } = renderHook(() => useRecording())
    await act(async () => {
      void result.current.stop()
    })
    expect(result.current.busy).toBe(true)

    await waitFor(() => expect(result.current.busy).toBe(false), {
      timeout: 3000,
    })
  })
})
