import { describe, expect, it, vi } from "vitest"

vi.mock("@/lib/api", () => ({ api: {} }))

import { parseChatAction } from "@/lib/chat-actions"

describe("parseChatAction", () => {
  it("parses meeting rename commands", () => {
    expect(parseChatAction("rename this to Weekly Sync")).toEqual({
      kind: "renameMeeting",
      title: "Weekly Sync",
    })
    expect(parseChatAction("Rename meeting Quarterly Review")).toEqual({
      kind: "renameMeeting",
      title: "Quarterly Review",
    })
  })

  it("parses folder commands before meeting rename", () => {
    expect(parseChatAction("rename folder Old to New")).toEqual({
      kind: "renameFolder",
      from: "Old",
      to: "New",
    })
    expect(parseChatAction("create folder Clients")).toEqual({
      kind: "createFolder",
      name: "Clients",
    })
    expect(parseChatAction("new folder Internal")).toEqual({
      kind: "createFolder",
      name: "Internal",
    })
  })

  it("parses move commands without matching normal speech", () => {
    expect(parseChatAction("move this to folder Clients")).toEqual({
      kind: "moveToFolder",
      folder: "Clients",
    })
    expect(parseChatAction("move to folder Internal")).toEqual({
      kind: "moveToFolder",
      folder: "Internal",
    })
    expect(parseChatAction("move on to the next topic")).toBeNull()
  })

  it("parses @note commands", () => {
    expect(parseChatAction("@note ship Friday and tell Alek")).toEqual({
      kind: "createNote",
      text: "ship Friday and tell Alek",
    })
    expect(parseChatAction("@scratchpad")).toEqual({ kind: "createNote" })
    expect(parseChatAction("@notes save")).toEqual({ kind: "createNote" })
    expect(parseChatAction("@Weekly Sync what shipped?")).toBeNull()
  })

  it("parses regenerate and import commands", () => {
    expect(parseChatAction("regenerate")).toEqual({
      kind: "regenerate",
      target: "summary",
    })
    expect(parseChatAction("Regenerate enhanced")).toEqual({
      kind: "regenerate",
      target: "enhanced",
    })
    expect(parseChatAction("import transcript")).toEqual({
      kind: "importTranscript",
    })
  })

  it("leaves normal questions alone", () => {
    expect(parseChatAction("what did we decide?")).toBeNull()
    expect(parseChatAction("how do we regenerate access tokens?")).toBeNull()
    expect(parseChatAction("rename the summary please")).toBeNull()
  })
})
