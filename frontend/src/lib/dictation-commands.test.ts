import { describe, expect, it } from "vitest"

import { parseDictationCommand } from "@/lib/dictation-commands"

describe("parseDictationCommand", () => {
  it("parses quick new note commands", () => {
    expect(parseDictationCommand("New note.")).toEqual({
      kind: "new_note",
      title: "",
      body: "",
    })
    expect(
      parseDictationCommand("create note: Groceries: milk and eggs")
    ).toEqual({
      kind: "new_note",
      title: "Groceries",
      body: "milk and eggs",
    })
    expect(
      parseDictationCommand("new note titled Launch plan: ship Friday")
    ).toEqual({
      kind: "new_note",
      title: "Launch plan",
      body: "ship Friday",
    })
  })

  it("parses note editing and template commands", () => {
    expect(
      parseDictationCommand("Please append this to note: final decision")
    ).toEqual({ kind: "append_note", text: "final decision" })
    expect(parseDictationCommand("save changes.")).toEqual({
      kind: "save_note",
    })
    expect(parseDictationCommand("discard changes")).toEqual({
      kind: "discard_note",
    })
    expect(parseDictationCommand("new meeting note")).toEqual({
      kind: "new_meeting_note",
    })
    expect(parseDictationCommand("create template Weekly review")).toEqual({
      kind: "create_template",
      name: "Weekly review",
    })
  })

  it("leaves normal prose as text", () => {
    expect(
      parseDictationCommand("We should create a note for the launch")
    ).toBeNull()
    expect(parseDictationCommand("New note templates are useful")).toBeNull()
    expect(parseDictationCommand("Save the date for Friday")).toBeNull()
    expect(parseDictationCommand("discard")).toBeNull()
    expect(parseDictationCommand("   ")).toBeNull()
  })
})
