import { beforeEach, describe, expect, it, vi } from "vitest"

import { api, events } from "@/lib/api"

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  listen: vi.fn(),
}))

vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }))
vi.mock("@tauri-apps/api/event", () => ({ listen: mocks.listen }))

describe("api", () => {
  beforeEach(() => {
    mocks.invoke.mockReset()
    mocks.invoke.mockResolvedValue(undefined)
  })

  it("calls every command by its Rust name", async () => {
    const calls: [Promise<unknown>, string, unknown?][] = [
      [api.getSettings(), "get_settings"],
      [api.platform(), "platform"],
      [api.saveSettings({} as never), "save_settings", { settings: {} }],
      [api.permissions(), "permissions"],
      [api.openScreenRecordingSettings(), "open_screen_recording_settings"],
      [api.openCalendarSettings(), "open_calendar_settings"],
      [api.openInternetAccounts(), "open_internet_accounts"],
      [api.calendarCalendars(), "calendar_calendars"],
      [api.calendarStatus(), "calendar_status"],
      [api.requestCalendarAccess(), "request_calendar_access"],
      [api.upcomingEvents(), "upcoming_events", { limit: 4 }],
      [api.upcomingEvents(2), "upcoming_events", { limit: 2 }],
      [api.detectMeeting(), "detect_meeting"],
      [api.languages(), "languages"],
      [api.listMeetings(), "list_meetings", { query: "", folder: null }],
      [
        api.listMeetings("legal"),
        "list_meetings",
        { query: "legal", folder: null },
      ],
      [api.getMeeting("m1"), "get_meeting", { id: "m1" }],
      [api.stats(), "dashboard_stats"],
      [api.recordingStatus(), "recording_status"],
      [
        api.startRecording({ mic: true }),
        "start_recording",
        { options: { mic: true } },
      ],
      [api.stopRecording(), "stop_recording"],
      [
        api.transcribe("m1"),
        "transcribe",
        { id: "m1", language: null, family: null },
      ],
      [
        api.transcribe("m1", "es"),
        "transcribe",
        { id: "m1", language: "es", family: null },
      ],
      [api.summarize("m1"), "summarize", { id: "m1", recipeId: null }],
      [
        api.summarize("m1", "actions"),
        "summarize",
        { id: "m1", recipeId: "actions" },
      ],
      [
        api.setMeetingNotes("m1", "Ask legal."),
        "set_meeting_notes",
        { id: "m1", notes: "Ask legal." },
      ],
      [
        api.setSpeakers("m1", { "Speaker 1": "Ana" }),
        "set_speakers",
        { id: "m1", speakers: { "Speaker 1": "Ana" } },
      ],
      [api.recipes(), "list_recipes"],
      [
        api.saveRecipe({
          id: "",
          name: "Sales",
          instructions: "Objections.",
          builtin: false,
        }),
        "save_recipe",
        {
          recipe: {
            id: "",
            name: "Sales",
            instructions: "Objections.",
            builtin: false,
          },
        },
      ],
      [api.deleteRecipe("abc"), "delete_recipe", { id: "abc" }],
      [
        api.chat("m1", "What?", []),
        "chat",
        {
          meetingId: "m1",
          question: "What?",
          history: [],
          folderId: null,
          conversation: null,
        },
      ],
      [
        api.chat(null, "All?", [], null, "c1"),
        "chat",
        {
          meetingId: null,
          question: "All?",
          history: [],
          folderId: null,
          conversation: "c1",
        },
      ],
      [
        api.chatStream(null, "All?", [], null, "c1"),
        "chat_stream",
        {
          meetingId: null,
          question: "All?",
          history: [],
          folderId: null,
          conversation: "c1",
          token: null,
        },
      ],
      [api.chatHistory("c1"), "chat_history", { conversation: "c1" }],
      [
        api.renameChatConversation("c1", "Launch"),
        "rename_chat_conversation",
        { id: "c1", title: "Launch" },
      ],
      [
        api.pinChatConversation("c1", true),
        "pin_chat_conversation",
        { id: "c1", pinned: true },
      ],
      [
        api.setChatFolder("c1", null),
        "set_chat_folder",
        { id: "c1", folderId: null },
      ],
      [
        api.renameNote("n1", "Pricing"),
        "rename_note",
        { id: "n1", title: "Pricing" },
      ],
      [api.pinNote("n1", true), "pin_note", { id: "n1", pinned: true }],
      [
        api.setNoteFolder("n1", "f1"),
        "set_note_folder",
        { id: "n1", folderId: "f1" },
      ],
      [
        api.chatTruncate("c1", 2),
        "chat_truncate",
        { conversation: "c1", keep: 2 },
      ],
      [
        api.chatConversations(null, null),
        "chat_conversations",
        { meetingId: null, folderId: null },
      ],
      [
        api.deleteChatConversation("c1"),
        "delete_chat_conversation",
        { conversation: "c1" },
      ],
      [api.deleteMeeting("m1"), "delete_meeting", { id: "m1" }],
      [
        api.renameMeeting("m1", "New title"),
        "rename_meeting",
        { id: "m1", title: "New title" },
      ],
      [
        api.setItemDone("m1", 3, true),
        "set_item_done",
        { id: "m1", itemId: 3, done: true },
      ],
      [api.recoverMeeting("m1"), "recover_meeting", { id: "m1" }],
      [api.microphones(), "list_microphones"],
      [api.exportMeeting("m1"), "export_meeting", { id: "m1" }],
      [api.models(), "models_status"],
      [api.modelsRootPath(), "models_root_path"],
      [api.installModel("whisper"), "install_model", { family: "whisper" }],
      [api.uninstallModel("whisper"), "uninstall_model", { family: "whisper" }],
      [api.ollamaStatus(), "ollama_status", { url: null }],
      [
        api.ollamaStatus("http://localhost:11434"),
        "ollama_status",
        { url: "http://localhost:11434" },
      ],
      [api.testAi({} as never), "test_ai", { settings: {} }],
      [api.listNotes(), "list_notes"],
      [api.saveNote({} as never), "save_note", { note: {} }],
      [api.deleteNote("n1"), "delete_note", { id: "n1" }],
      [api.meetingMarkdown("m1"), "meeting_markdown", { id: "m1" }],
      [api.noteMarkdown("n1"), "note_markdown", { id: "n1" }],
      [api.meetingAudio("m1"), "meeting_audio", { id: "m1" }],
      [api.backupFolders(), "backup_folders"],
      [api.backupNow({} as never), "backup_now", { settings: {} }],
      [
        api.restoreBackup("/tmp/a.zip"),
        "restore_backup",
        { path: "/tmp/a.zip", passphrase: null },
      ],
    ]

    await Promise.all(calls.map(([promise]) => promise))

    expect(mocks.invoke.mock.calls).toEqual(
      calls.map(([, command, args]) =>
        args === undefined ? [command] : [command, args]
      )
    )
  })
})

describe("events", () => {
  beforeEach(() => {
    mocks.listen.mockReset()
    mocks.listen.mockResolvedValue(() => {})
  })

  it("subscribes to transcription progress and forwards the payload", async () => {
    const handler = vi.fn()
    await events.transcriptionProgress(handler)

    expect(mocks.listen).toHaveBeenCalledWith(
      "transcription:progress",
      expect.any(Function)
    )
    const forward = mocks.listen.mock.calls[0][1] as (event: {
      payload: unknown
    }) => void
    forward({ payload: { meetingId: "m1", done: 1, total: 2 } })
    expect(handler).toHaveBeenCalledWith({ meetingId: "m1", done: 1, total: 2 })
  })

  it("subscribes to model progress", async () => {
    await events.modelProgress(vi.fn())
    expect(mocks.listen).toHaveBeenCalledWith(
      "model:progress",
      expect.any(Function)
    )
  })

  it("forwards live segments", async () => {
    const handler = vi.fn()
    await events.liveSegment(handler)

    expect(mocks.listen).toHaveBeenCalledWith(
      "live:segment",
      expect.any(Function)
    )
    const forward = mocks.listen.mock.calls[0][1] as (event: {
      payload: unknown
    }) => void
    const payload = {
      meetingId: "m1",
      startMs: 8_000,
      endMs: 16_000,
      text: "We ship Friday.",
    }
    forward({ payload })
    expect(handler).toHaveBeenCalledWith(payload)
  })
})
