import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import { ActionFlow } from "@/components/action-flow"
import type { MeetingItem } from "@/lib/types"

const ITEMS: MeetingItem[] = [
  {
    id: 1,
    kind: "decision",
    text: "Ship the beta on Friday",
    owner: null,
    quote: "Let's ship the beta on Friday.",
    done: false,
  },
  {
    id: 2,
    kind: "action",
    text: "Write the release note",
    owner: "Speaker 2",
    quote: "I will write the release note.",
    done: false,
  },
  {
    id: 3,
    kind: "action",
    text: "Book the demo room",
    owner: null,
    quote: null,
    done: false,
  },
]

describe("ActionFlow", () => {
  it("explains the empty state", () => {
    render(<ActionFlow items={[]} />)
    expect(
      screen.getByText("No action items or decisions in this meeting.")
    ).toBeInTheDocument()
  })

  it("renders one node per item", () => {
    const { container } = render(<ActionFlow items={ITEMS} />)
    expect(screen.getByText("Action items and decisions")).toBeInTheDocument()
    expect(container.querySelectorAll(".react-flow__node")).toHaveLength(3)
    expect(screen.getByText("Ship the beta on Friday")).toBeInTheDocument()
  })

  it("opens the source quote when a node is clicked", async () => {
    render(<ActionFlow items={ITEMS} />)
    const node = screen.getByText("Write the release note")
    fireEvent.click(node)

    expect(await screen.findByText("Source quote")).toBeInTheDocument()
    expect(
      screen.getByText("I will write the release note.")
    ).toBeInTheDocument()
    expect(screen.getByText("Owner: Speaker 2")).toBeInTheDocument()
  })

  it("says when a node has no quote", async () => {
    render(<ActionFlow items={ITEMS} />)
    fireEvent.click(screen.getByText("Book the demo room"))
    expect(
      await screen.findByText("No quote was captured for this item.")
    ).toBeInTheDocument()
  })
})
