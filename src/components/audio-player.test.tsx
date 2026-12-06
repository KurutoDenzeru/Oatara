import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { AudioPlayer } from "@/components/audio-player"

const mocks = vi.hoisted(() => ({ meetingAudio: vi.fn() }))

vi.mock("@tauri-apps/api/core", () => ({
  convertFileSrc: (path: string) => `asset://${path}`,
}))

vi.mock("@/lib/api", () => ({ api: { meetingAudio: mocks.meetingAudio } }))

describe("AudioPlayer", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("stays hidden when a meeting has no recording", async () => {
    mocks.meetingAudio.mockResolvedValue(null)
    const { container } = render(
      <AudioPlayer meetingId="m1" seekMs={0} seekKey={0} />
    )
    await waitFor(() => expect(mocks.meetingAudio).toHaveBeenCalledWith("m1"))
    expect(container.querySelector("audio")).toBeNull()
  })

  it("loads the recording and exposes transport controls", async () => {
    mocks.meetingAudio.mockResolvedValue("/tmp/m1/mixed.wav")
    const { container } = render(
      <AudioPlayer meetingId="m1" seekMs={0} seekKey={0} />
    )

    await waitFor(() =>
      expect(container.querySelector("audio")).toHaveAttribute(
        "src",
        "asset:///tmp/m1/mixed.wav"
      )
    )
    const play = screen.getByRole("button", { name: "Play recording" })
    expect(play).toBeInTheDocument()
    await userEvent.click(play)
    expect(screen.getByLabelText("Recording position")).toBeInTheDocument()
  })
})
