import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { ChatPanel } from "@/components/chat-panel"
import { TooltipProvider } from "@/components/ui/tooltip"
import type { ChatAnswer, Conversation, StoredTurn } from "@/lib/types"

const mocks = vi.hoisted(() => ({
  chatStream: vi.fn(),
  chatHistory: vi.fn(),
  chatConversations: vi.fn(),
  chatTruncate: vi.fn(),
  deleteChatConversation: vi.fn(),
}))

vi.mock("@/lib/api", () => ({
  api: {
    folders: vi.fn(async () => []),
    chatStream: mocks.chatStream,
    chatHistory: mocks.chatHistory,
    chatConversations: mocks.chatConversations,
    chatTruncate: mocks.chatTruncate,
    deleteChatConversation: mocks.deleteChatConversation,
    renameChatConversation: vi.fn(async () => undefined),
    pinChatConversation: vi.fn(async () => undefined),
    setChatFolder: vi.fn(async () => undefined),
    cancelChat: vi.fn(async () => undefined),
    dictate: vi.fn(async () => ""),
  },
}))

// The panel subscribes to streamed deltas; this test drives them directly.
const listeners = vi.hoisted(
  () => new Map<string, (payload: unknown) => void>()
)
vi.mock("@/lib/events", () => ({
  listen: async (
    name: string,
    handler: (event: { payload: string }) => void
  ) => {
    listeners.set(name, (payload) => handler({ payload: payload as string }))
    return () => listeners.delete(name)
  },
}))

const created: Conversation = {
  id: "c1",
  scope: "library",
  title: "What did we ship?",
  updatedAt: "2026-12-06T01:00:00Z",
  pinned: false,
  folderId: null,
}

function answer(text: string, conversation: string): ChatAnswer {
  return { answer: text, sources: [], conversation }
}

function renderPanel() {
  render(
    <TooltipProvider>
      <ChatPanel />
    </TooltipProvider>
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  listeners.clear()
  mocks.chatConversations.mockResolvedValue([])
  mocks.chatHistory.mockResolvedValue([] as StoredTurn[])
  mocks.deleteChatConversation.mockResolvedValue(undefined)
  mocks.chatTruncate.mockResolvedValue(undefined)
})

describe("ChatPanel conversations", () => {
  it("adopts the minted conversation so the second ask appends to it", async () => {
    mocks.chatStream
      .mockResolvedValueOnce(answer("First reply.", "c1"))
      .mockResolvedValueOnce(answer("Second reply.", "c1"))
    renderPanel()

    await userEvent.click(
      await screen.findByRole("button", { name: "New chat" })
    )
    const input = await screen.findByLabelText(
      "What did we decide about the launch?"
    )
    await userEvent.type(input, "First question{Enter}")
    await waitFor(() => expect(mocks.chatStream).toHaveBeenCalledTimes(1))
    // The first ask starts a conversation.
    expect(mocks.chatStream.mock.calls[0][4]).toBeNull()

    await waitFor(() =>
      expect(screen.getByText("First reply.")).toBeInTheDocument()
    )
    await userEvent.type(input, "Second question{Enter}")
    await waitFor(() => expect(mocks.chatStream).toHaveBeenCalledTimes(2))
    // The adopted id rides on the second call; without it history fragments.
    expect(mocks.chatStream.mock.calls[1][4]).toBe("c1")
  })

  it("toggles ghost mode into a private in-memory thread", async () => {
    mocks.chatStream
      .mockResolvedValueOnce(answer("Temp reply.", "private-1"))
      .mockResolvedValueOnce(answer("Temp follow-up.", "private-1"))
    renderPanel()

    await userEvent.click(
      await screen.findByRole("button", { name: "Ghost mode" })
    )
    expect(
      await screen.findByRole("button", { name: "Ghost mode" })
    ).toHaveAttribute("aria-pressed", "true")
    expect(
      await screen.findByText(
        "Private mode. Chats stay in memory and are not saved."
      )
    ).toBeInTheDocument()
    const input = screen.getByLabelText("What did we decide about the launch?")
    await userEvent.type(input, "Temporary question{Enter}")
    await waitFor(() => expect(mocks.chatStream).toHaveBeenCalledTimes(1))
    expect(mocks.chatStream.mock.calls[0][4]).toBe("private-new")
    expect(await screen.findByText("Temp reply.")).toBeInTheDocument()

    await userEvent.type(input, "Follow up{Enter}")
    await waitFor(() => expect(mocks.chatStream).toHaveBeenCalledTimes(2))
    expect(mocks.chatStream.mock.calls[1][4]).toBe("private-1")
  })

  it("replays a saved thread chosen from the history list", async () => {
    mocks.chatConversations.mockResolvedValue([
      created,
      { ...created, id: "c2", title: "Older question" },
    ])
    mocks.chatHistory.mockResolvedValue([
      {
        id: 1,
        thread: "c1",
        role: "user",
        content: "What did we ship?",
        sources: null,
        createdAt: "2026-12-06T01:00:00Z",
      },
      {
        id: 2,
        thread: "c1",
        role: "assistant",
        content: "The beta shipped Friday.",
        sources: "[]",
        createdAt: "2026-12-06T01:00:05Z",
      },
    ])
    renderPanel()

    await userEvent.click(
      await screen.findByRole("button", { name: /What did we ship\?/ })
    )
    expect(
      await screen.findByText("The beta shipped Friday.")
    ).toBeInTheDocument()
    expect(mocks.chatHistory).toHaveBeenCalledWith("c1")
    expect(mocks.chatHistory).not.toHaveBeenCalledWith("c2")
  })

  it("keeps the saved thread visible on the first new question", async () => {
    mocks.chatConversations.mockResolvedValue([created])
    mocks.chatHistory.mockResolvedValue([
      {
        id: 1,
        thread: "c1",
        role: "user",
        content: "What did we ship?",
        sources: null,
        createdAt: "2026-12-06T01:00:00Z",
      },
      {
        id: 2,
        thread: "c1",
        role: "assistant",
        content: "The beta shipped Friday.",
        sources: "[]",
        createdAt: "2026-12-06T01:00:05Z",
      },
    ])
    mocks.chatStream.mockResolvedValue(answer("Next answer.", "c1"))
    renderPanel()

    await userEvent.click(
      await screen.findByRole("button", { name: /What did we ship\?/ })
    )
    expect(
      await screen.findByText("The beta shipped Friday.")
    ).toBeInTheDocument()
    const input = screen.getByLabelText("What did we decide about the launch?")
    await userEvent.type(input, "And this week?{Enter}")
    await waitFor(() => expect(mocks.chatStream).toHaveBeenCalledTimes(1))
    // Seeding from `thread` is what keeps the reloaded turns on screen and in
    // the history sent upstream; seeding from `current` alone drops both.
    expect(screen.getByText("The beta shipped Friday.")).toBeInTheDocument()
    const history = mocks.chatStream.mock.calls[0][2] as { content: string }[]
    expect(history.map((turn) => turn.content)).toContain(
      "The beta shipped Friday."
    )
  })

  it("does not open the previous thread when starting a new chat", async () => {
    mocks.chatConversations.mockResolvedValue([created])
    mocks.chatHistory.mockResolvedValue([
      {
        id: 1,
        thread: "c1",
        role: "user",
        content: "Old question",
        sources: null,
        createdAt: "2026-12-06T01:00:00Z",
      },
    ])
    renderPanel()

    await userEvent.click(
      await screen.findByRole("button", { name: /What did we ship\?/ })
    )
    expect(await screen.findByText("Old question")).toBeInTheDocument()
    await userEvent.click(screen.getByRole("button", { name: /New chat/ }))
    // Draft mode is empty, even though a conversation exists to fall back to.
    await waitFor(() => expect(screen.queryByText("Old question")).toBeNull())
  })

  it("retries a question by dropping the old answer and asking again", async () => {
    mocks.chatConversations.mockResolvedValue([created])
    mocks.chatHistory.mockResolvedValue([
      {
        id: 1,
        thread: "c1",
        role: "user",
        content: "What did we ship?",
        sources: null,
        createdAt: "2026-12-06T01:00:00Z",
      },
      {
        id: 2,
        thread: "c1",
        role: "assistant",
        content: "The beta shipped Friday.",
        sources: "[]",
        createdAt: "2026-12-06T01:00:05Z",
      },
    ])
    mocks.chatStream.mockResolvedValue(answer("Fresh answer.", "c1"))
    renderPanel()

    await userEvent.click(
      await screen.findByRole("button", { name: /What did we ship\?/ })
    )
    await screen.findByText("The beta shipped Friday.")
    // Both turns carry a retry button; the first belongs to the question.
    await userEvent.click(screen.getAllByRole("button", { name: "Retry" })[0])

    // The question is dropped as well; the stream stores it again.
    await waitFor(() =>
      expect(mocks.chatTruncate).toHaveBeenCalledWith("c1", 0)
    )
    await waitFor(() =>
      expect(screen.getByText("Fresh answer.")).toBeInTheDocument()
    )
    // The stored turn is dropped before the ask, so the thread has one branch.
    expect(mocks.chatStream).toHaveBeenCalledTimes(1)
    expect(mocks.chatStream.mock.calls[0][1]).toBe("What did we ship?")
    expect(mocks.chatStream.mock.calls[0][2]).toEqual([])
  })

  it("edits a question in place and drops the turns after it", async () => {
    mocks.chatConversations.mockResolvedValue([created])
    mocks.chatHistory.mockResolvedValue([
      {
        id: 1,
        thread: "c1",
        role: "user",
        content: "What did we ship?",
        sources: null,
        createdAt: "2026-12-06T01:00:00Z",
      },
      {
        id: 2,
        thread: "c1",
        role: "assistant",
        content: "The beta shipped Friday.",
        sources: "[]",
        createdAt: "2026-12-06T01:00:05Z",
      },
    ])
    renderPanel()

    await userEvent.click(
      await screen.findByRole("button", { name: /What did we ship\?/ })
    )
    await screen.findByText("The beta shipped Friday.")
    await userEvent.click(screen.getByRole("button", { name: "Edit" }))

    const editor = screen.getByLabelText("Edit") as HTMLTextAreaElement
    expect(editor.value).toBe("What did we ship?")
    // Nothing is deleted until the edit is saved.
    expect(mocks.chatTruncate).not.toHaveBeenCalled()
    expect(screen.getByText("The beta shipped Friday.")).toBeInTheDocument()

    mocks.chatStream.mockResolvedValue(answer("Edited answer.", "c1"))
    await userEvent.click(screen.getByRole("button", { name: "Save now" }))

    await waitFor(() =>
      expect(mocks.chatTruncate).toHaveBeenCalledWith("c1", 0)
    )
    await waitFor(() =>
      expect(mocks.chatStream.mock.calls[0][1]).toBe("What did we ship?")
    )
    await waitFor(() =>
      expect(screen.getByText("Edited answer.")).toBeInTheDocument()
    )
  })

  it("keeps the stored turns when an edit is abandoned", async () => {
    mocks.chatConversations.mockResolvedValue([created])
    mocks.chatHistory.mockResolvedValue([
      {
        id: 1,
        thread: "c1",
        role: "user",
        content: "What did we ship?",
        sources: null,
        createdAt: "2026-12-06T01:00:00Z",
      },
      {
        id: 2,
        thread: "c1",
        role: "assistant",
        content: "The beta shipped Friday.",
        sources: "[]",
        createdAt: "2026-12-06T01:00:05Z",
      },
    ])
    renderPanel()

    await userEvent.click(
      await screen.findByRole("button", { name: /What did we ship\?/ })
    )
    await screen.findByText("The beta shipped Friday.")
    await userEvent.click(screen.getByRole("button", { name: "Edit" }))
    await userEvent.click(screen.getByRole("button", { name: /New chat/ }))

    expect(mocks.chatTruncate).not.toHaveBeenCalled()
  })

  it("lists saved chats on the page without a History button", async () => {
    mocks.chatConversations.mockResolvedValue([created])
    renderPanel()

    expect(
      await screen.findByRole("heading", { name: "Chat" })
    ).toBeInTheDocument()
    expect(
      await screen.findByRole("button", { name: /What did we ship\?/ })
    ).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /^History/ })).toBeNull()

    await userEvent.click(
      screen.getByRole("button", { name: /What did we ship\?/ })
    )
    expect(
      await screen.findByLabelText("What did we decide about the launch?")
    ).toBeInTheDocument()
  })
})
