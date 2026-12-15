import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { AudioPlayer } from "@/components/audio-player"
import { TooltipProvider } from "@/components/ui/tooltip"

const mocks = vi.hoisted(() => ({ meetingAudio: vi.fn() }))

vi.mock("@/lib/api", () => ({ api: { meetingAudio: mocks.meetingAudio } }))

describe("AudioPlayer", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("stays hidden when a meeting has no recording", async () => {
    mocks.meetingAudio.mockResolvedValue(null)
    const { container } = render(
      <TooltipProvider>
        <AudioPlayer meetingId="m1" seekMs={0} seekKey={0} />
      </TooltipProvider>
    )
    await waitFor(() => expect(mocks.meetingAudio).toHaveBeenCalledWith("m1"))
    expect(container.querySelector("audio")).toBeNull()
  })

  it("loads the recording and exposes transport controls", async () => {
    mocks.meetingAudio.mockResolvedValue("/meeting-audio/m1")
    render(
      <TooltipProvider>
        <AudioPlayer meetingId="m1" seekMs={0} seekKey={0} />
      </TooltipProvider>
    )

    const play = await screen.findByRole("button", { name: "Play recording" })
    expect(play).toBeInTheDocument()
    expect(screen.getByLabelText("Recording position")).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Download audio" })
    ).toBeInTheDocument()
    await userEvent.click(play)
    expect(screen.getByLabelText("Recording position")).toBeInTheDocument()
  })
})
