import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { AskDock } from "@/components/ask-dock"
import { TooltipProvider } from "@/components/ui/tooltip"

const BASE = {
  enabledAgents: ["pi", "codex", "claude", "omp", "deepseek", "opencode"],
  aiProvider: "openai",
  customProviders: [
    {
      id: "default",
      name: "Custom provider",
      baseUrl: "https://api.openai.com/v1",
      apiKey: "",
      shape: "openai",
    },
    {
      id: "lm-studio",
      name: "LM Studio",
      baseUrl: "http://127.0.0.1:1234/v1",
      apiKey: "",
      shape: "openai",
    },
  ],
  activeCustomProviderId: "default",
  ollamaUrl: "http://127.0.0.1:11434",
  ollamaModel: "llama3.2",
  aiModel: "gpt-4o-mini",
  thinkingEffort: "medium",
}

const mocks = vi.hoisted(() => ({
  chatStream: vi.fn(),
  cancelChat: vi.fn(),
  save: vi.fn(),
  settings: vi.fn(),
}))

const listeners = vi.hoisted(
  () => new Map<string, (event: { payload: string }) => void>()
)

vi.mock("@/lib/events", () => ({
  listen: async (name: string, handler: (event: unknown) => void) => {
    listeners.set(name, handler as (event: { payload: string }) => void)
    return () => listeners.delete(name)
  },
}))

vi.mock("@/lib/api", () => ({
  events: {
    settingsChanged: vi.fn(async () => () => {}),
  },
  api: {
    folders: vi.fn(async () => []),
    chatStream: mocks.chatStream,
    cancelChat: mocks.cancelChat,
    listChatRecipes: vi.fn(async () => []),
    saveChatRecipe: vi.fn(async () => []),
    deleteChatRecipe: vi.fn(async () => []),
    chatSelectedStream: vi.fn(async () => ({
      answer: "",
      sources: [],
      conversation: "c1",
    })),
    getSettings: mocks.settings,
    mcpConnections: vi.fn(async () => []),
    mcpConnect: vi.fn(async () => ({})),
    mcpDisconnect: vi.fn(async () => ({})),
    mcpSetEnabled: vi.fn(async () => {}),
    mcpTools: vi.fn(async () => []),
    ollamaStatus: vi.fn(async () => ({ models: ["llama3.2"] })),
    aiModels: vi.fn(async () => [
      { id: "llama3.2", name: "Llama 3.2" },
      { id: "qwen2.5:14b", name: "Qwen 2.5 14B" },
    ]),
    aiCatalog: vi.fn(async () => ({
      models: [
        { id: "llama3.2", name: "Llama 3.2" },
        { id: "qwen2.5:14b", name: "Qwen 2.5 14B" },
      ],
      efforts: ["low", "high", "max"],
      currentEffort: "high",
    })),
    aiModelsFor: vi.fn(async () => [
      { id: "llama3.2", name: "Llama 3.2" },
      { id: "qwen2.5:14b", name: "Qwen 2.5 14B" },
    ]),
    saveSettings: mocks.save,
  },
}))

describe("AskDock", () => {
  mocks.save.mockImplementation(async (settings: unknown) => settings)

  beforeEach(() => {
    mocks.save.mockClear()
    mocks.chatStream.mockReset()
    listeners.clear()
    mocks.settings.mockResolvedValue(BASE)
  })

  it("asks the library and shows the answer", async () => {
    mocks.chatStream.mockResolvedValue({
      answer: "You shipped the beta on Friday.",
      sources: [],
      conversation: "c1",
    })
    render(
      <TooltipProvider>
        <AskDock />
      </TooltipProvider>
    )

    await userEvent.type(
      screen.getByLabelText("Ask anything"),
      "When did we ship?"
    )
    await userEvent.click(screen.getByRole("button", { name: "Send" }))

    expect(mocks.chatStream).toHaveBeenCalledWith(
      null,
      "When did we ship?",
      [],
      null,
      null,
      expect.any(String)
    )
    expect(
      await screen.findByText("You shipped the beta on Friday.")
    ).toBeInTheDocument()
  })

  it("offers custom providers and agents, not API base shapes", async () => {
    render(
      <TooltipProvider>
        <AskDock />
      </TooltipProvider>
    )

    await userEvent.click(await screen.findByLabelText("Model"))

    expect(
      await screen.findByRole("button", { name: "Custom provider" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "LM Studio" })
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Oh My Pi" })).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Anthropic" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Google Gemini" })
    ).not.toBeInTheDocument()
  })

  it("switches provider from the source rail", async () => {
    render(
      <TooltipProvider>
        <AskDock />
      </TooltipProvider>
    )

    await userEvent.click(await screen.findByLabelText("Model"))
    await userEvent.click(
      await screen.findByRole("button", { name: "LM Studio" })
    )
    await userEvent.click(await screen.findByText("Qwen 2.5 14B"))

    await waitFor(() =>
      expect(mocks.save).toHaveBeenCalledWith(
        expect.objectContaining({
          aiProvider: "openai",
          activeCustomProviderId: "lm-studio",
          aiModel: "qwen2.5:14b",
        })
      )
    )
  })

  it("lists only the agents switched on in settings", async () => {
    mocks.settings.mockResolvedValue({ ...BASE, enabledAgents: ["omp"] })
    render(
      <TooltipProvider>
        <AskDock />
      </TooltipProvider>
    )

    await userEvent.click(await screen.findByLabelText("Model"))

    expect(
      await screen.findByRole("button", { name: "Oh My Pi" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "OpenCode" })
    ).not.toBeInTheDocument()
  })

  it("stars a model and lists it under favorites", async () => {
    render(
      <TooltipProvider>
        <AskDock />
      </TooltipProvider>
    )

    await userEvent.click(await screen.findByLabelText("Model"))
    const stars = await screen.findAllByLabelText("Add to favorites")
    await userEvent.click(stars[0])

    await waitFor(() =>
      expect(mocks.save).toHaveBeenCalledWith(
        expect.objectContaining({
          favoriteModels: [
            expect.objectContaining({ id: "llama3.2", name: "Llama 3.2" }),
          ],
        })
      )
    )

    await userEvent.click(screen.getByLabelText("Favorites"))
    expect(
      await screen.findByRole("button", { name: /Llama 3.2/ })
    ).toBeInTheDocument()
  })

  it("scopes the question to the open meeting", async () => {
    mocks.chatStream.mockResolvedValue({
      answer: "Friday.",
      sources: [],
      conversation: "c1",
    })
    render(
      <TooltipProvider>
        <AskDock meetingId="m1" />
      </TooltipProvider>
    )

    await userEvent.type(
      screen.getByLabelText("Ask about this meeting"),
      "When do we ship?"
    )
    await userEvent.click(screen.getByRole("button", { name: "Send" }))

    expect(mocks.chatStream).toHaveBeenCalledWith(
      "m1",
      "When do we ship?",
      [],
      null,
      null,
      expect.any(String)
    )
  })

  it("switches the scope to the whole library", async () => {
    mocks.chatStream.mockResolvedValue({
      answer: "Friday.",
      sources: [],
      conversation: "c1",
    })
    render(
      <TooltipProvider>
        <AskDock meetingId="m1" />
      </TooltipProvider>
    )

    await userEvent.click(screen.getByRole("button", { name: "Ask scope" }))
    await userEvent.click(await screen.findByText("All meetings"))
    await userEvent.type(screen.getByLabelText("Ask anything"), "When?")
    await userEvent.click(screen.getByRole("button", { name: "Send" }))

    expect(mocks.chatStream).toHaveBeenCalledWith(
      null,
      "When?",
      [],
      null,
      null,
      expect.any(String)
    )
  })

  it("scopes the question to a folder", async () => {
    mocks.chatStream.mockResolvedValue({ answer: "Ana.", sources: [] })
    render(
      <TooltipProvider>
        <AskDock folderId="f1" />
      </TooltipProvider>
    )

    await userEvent.type(
      screen.getByLabelText("Ask about this folder"),
      "Who is the owner?"
    )
    await userEvent.click(screen.getByRole("button", { name: "Send" }))

    expect(mocks.chatStream).toHaveBeenCalledWith(
      null,
      "Who is the owner?",
      [],
      "f1",
      null,
      expect.any(String)
    )
  })

  it("saves the chosen model in aiModel", async () => {
    render(
      <TooltipProvider>
        <AskDock />
      </TooltipProvider>
    )

    await userEvent.click(await screen.findByLabelText("Model"))
    await userEvent.click(await screen.findByText("Qwen 2.5 14B"))

    await waitFor(() =>
      expect(mocks.save).toHaveBeenCalledWith(
        expect.objectContaining({ aiModel: "qwen2.5:14b" })
      )
    )
    expect(mocks.save).not.toHaveBeenCalledWith(
      expect.objectContaining({ ollamaModel: "qwen2.5:14b" })
    )
  })

  it("switches to a named ACP agent", async () => {
    render(
      <TooltipProvider>
        <AskDock />
      </TooltipProvider>
    )

    await userEvent.click(await screen.findByLabelText("Model"))
    await userEvent.click(
      await screen.findByRole("button", { name: "OpenCode" })
    )
    await userEvent.click(await screen.findByText("Qwen 2.5 14B"))

    await waitFor(() =>
      expect(mocks.save).toHaveBeenCalledWith(
        expect.objectContaining({
          aiProvider: "acp",
          aiAcpCommand: "opencode acp",
          aiModel: "qwen2.5:14b",
        })
      )
    )
  })

  it("streams the answer before the request resolves", async () => {
    let resolveChat: (value: unknown) => void = () => {}
    mocks.chatStream.mockReturnValue(
      new Promise((resolve) => {
        resolveChat = resolve
      })
    )
    render(
      <TooltipProvider>
        <AskDock />
      </TooltipProvider>
    )

    await userEvent.type(
      screen.getByLabelText("Ask anything"),
      "Friday?{Enter}"
    )
    await waitFor(() => expect(listeners.get("chat:delta")).toBeTruthy())
    listeners.get("chat:delta")!({ payload: "Friday" })
    await waitFor(() => expect(document.body.textContent).toContain("Friday"))

    resolveChat({
      answer: "Friday stands.",
      sources: [],
      conversation: "c1",
    })
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument()
    )
  })

  it("stops a streaming answer from the send button", async () => {
    mocks.chatStream.mockReturnValue(new Promise(() => {}))
    mocks.cancelChat.mockResolvedValue(undefined)
    render(
      <TooltipProvider>
        <AskDock />
      </TooltipProvider>
    )

    await userEvent.type(
      screen.getByLabelText("Ask anything"),
      "Friday?{Enter}"
    )
    await waitFor(() => expect(mocks.chatStream).toHaveBeenCalledTimes(1))
    await userEvent.click(
      screen.getByRole("button", { name: "Stop generating" })
    )
    expect(mocks.cancelChat).toHaveBeenCalledWith(
      mocks.chatStream.mock.calls[0][5]
    )
  })
})
