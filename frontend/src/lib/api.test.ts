import { beforeEach, describe, expect, it, vi } from "vitest"

import { api, events } from "@/lib/api"

const mocks = vi.hoisted(() => {
  const record =
    (name: string) =>
    (...args: unknown[]) => {
      calls.push([name, ...args])
      return Promise.resolve(undefined)
    }
  const calls: unknown[][] = []
  return { calls, on: vi.fn(), record }
})

vi.mock("@/lib/bindings/com.oatara.app/internal/app/appstate", () => {
  const { record } = mocks
  const names = [
    "AiCatalogCmd",
    "AiModelsCmd",
    "AiModelsForCmd",
    "AppVersion",
    "AsrMarketCmd",
    "BackupFoldersCmd",
    "BackupNowCmd",
    "CalendarCalendars",
    "CalendarStatus",
    "CancelChatCmd",
    "ChatCmd",
    "ChatConversationsCmd",
    "ChatHistoryCmd",
    "ChatStreamCmd",
    "ChatTruncateCmd",
    "CheckUpdate",
    "CreateCalendarEvent",
    "CreateFolderCmd",
    "DashboardStatsCmd",
    "DeleteCalendarEvent",
    "DeleteChatConversationCmd",
    "DeleteFolderCmd",
    "DeleteMeetingCmd",
    "DeleteNoteCmd",
    "DeleteTemplateCmd",
    "DetectMeeting",
    "DownloadMarketModelCmd",
    "DownloadedMarketModelsCmd",
    "EnhanceNotesCmd",
    "ExportMeetingCmd",
    "ExportMeetingPDFCmd",
    "ExportNotePDFCmd",
    "ExportAnswerPDFCmd",
    "ExtractAttachmentTextCmd",
    "DictationTelemetryCmd",
    "ExpandPillCmd",
    "FocusMainWindowCmd",
    "GetMeetingCmd",
    "GetSettings",
    "HidePanel",
    "IndexSemanticsCmd",
    "InstallModelCmd",
    "InstalledAgents",
    "LanguagesCmd",
    "ListFoldersCmd",
    "ListMeetingsCmd",
    "ListCrashReportsCmd",
    "ListMicrophones",
    "ListNotesCmd",
    "ListTemplatesCmd",
    "MeetingAudioCmd",
    "MeetingMarkdownCmd",
    "ModelsRootPath",
    "ModelsStatusCmd",
    "MoveFolderCmd",
    "OpenCalendarSettings",
    "OpenInternetAccounts",
    "OpenScreenRecordingSettings",
    "OpenURL",
    "PanelCommand",
    "PauseMarketDownloadCmd",
    "PauseModelInstallCmd",
    "Permissions",
    "PinChatConversationCmd",
    "PinNoteCmd",
    "Platform",
    "RecordingStatusCmd",
    "RecoverMeetingCmd",
    "RemoveMarketModelCmd",
    "RenameChatConversationCmd",
    "RenameFolderCmd",
    "RenameMeetingCmd",
    "RenameNoteCmd",
    "ReorderFoldersCmd",
    "RequestCalendarAccess",
    "RestoreBackupCmd",
    "ResumeMarketDownloadCmd",
    "ResumeModelInstallCmd",
    "SaveNoteCmd",
    "SaveTemplateCmd",
    "SaveSettings",
    "SaveCrashReportCmd",
    "SaveTextCmd",
    "SemanticProgressNow",
    "SendNotification",
    "SetChatFolderCmd",
    "SetFolderIconCmd",
    "SetFolderParentCmd",
    "SetItemDoneCmd",
    "SetMeetingFolderCmd",
    "SetMeetingNotesCmd",
    "SetMeetingTemplateCmd",
    "SetRecordingPausedCmd",
    "SetNoteFolderCmd",
    "SetTemplateFavoriteCmd",
    "SetSpeakersCmd",
    "StartRecordingCmd",
    "StopRecordingCmd",
    "SummarizeCmd",
    "TestAiCmd",
    "TestAsrCmd",
    "TranscribeCmd",
    "UninstallModelCmd",
    "UpcomingEvents",
    "UpdateCalendarEvent",
    "CreateCalendarEvent",
    "DeleteCalendarEvent",
    "NoteMarkdownCmd",
  ]
  return Object.fromEntries(names.map((name) => [name, record(name)]))
})

vi.mock("@wailsio/runtime", () => ({
  Events: { On: mocks.on },
}))

describe("api", () => {
  beforeEach(() => {
    mocks.calls.length = 0
  })

  it("calls every command through its Wails binding", async () => {
    const calls: [Promise<unknown>, string, unknown[]?][] = [
      [api.getSettings(), "GetSettings"],
      [api.platform(), "Platform"],
      [api.saveSettings({} as never), "SaveSettings", [{}]],
      [api.permissions(), "Permissions"],
      [api.openScreenRecordingSettings(), "OpenScreenRecordingSettings"],
      [api.openCalendarSettings(), "OpenCalendarSettings"],
      [api.openInternetAccounts(), "OpenInternetAccounts"],
      [api.calendarCalendars(), "CalendarCalendars"],
      [api.calendarStatus(), "CalendarStatus"],
      [api.requestCalendarAccess(), "RequestCalendarAccess"],
      [api.upcomingEvents(), "UpcomingEvents", [4]],
      [api.upcomingEvents(2), "UpcomingEvents", [2]],
      [api.detectMeeting(), "DetectMeeting"],
      [api.languages(), "LanguagesCmd"],
      [api.listMeetings(), "ListMeetingsCmd", ["", null]],
      [api.listMeetings("legal"), "ListMeetingsCmd", ["legal", null]],
      [api.getMeeting("m1"), "GetMeetingCmd", ["m1"]],
      [api.stats(), "DashboardStatsCmd"],
      [
        api.saveCrashReport({ source: "test", message: "boom", stack: "" }),
        "SaveCrashReportCmd",
        [{ source: "test", message: "boom", stack: "" }],
      ],
      [api.listCrashReports(), "ListCrashReportsCmd"],
      [api.recordingStatus(), "RecordingStatusCmd"],
      [api.setRecordingPaused(true), "SetRecordingPausedCmd", [true]],
      [api.startRecording({ mic: true }), "StartRecordingCmd", [{ mic: true }]],
      [api.stopRecording(), "StopRecordingCmd"],
      [api.transcribe("m1"), "TranscribeCmd", ["m1", null, null]],
      [api.transcribe("m1", "es"), "TranscribeCmd", ["m1", "es", null]],
      [api.summarize("m1"), "SummarizeCmd", ["m1", null]],
      [
        api.setMeetingNotes("m1", "Ask legal."),
        "SetMeetingNotesCmd",
        ["m1", "Ask legal."],
      ],
      [
        api.setSpeakers("m1", { "Speaker 1": "Ana" }),
        "SetSpeakersCmd",
        ["m1", { "Speaker 1": "Ana" }],
      ],
      [api.templates(), "ListTemplatesCmd"],
      [
        api.saveTemplate({
          id: "",
          name: "Sales",
          instructions: "Objections.",
          builtin: false,
        }),
        "SaveTemplateCmd",
        [
          {
            id: "",
            name: "Sales",
            instructions: "Objections.",
            builtin: false,
            favorite: false,
          },
        ],
      ],
      [api.deleteTemplate("abc"), "DeleteTemplateCmd", ["abc"]],
      [
        api.setMeetingTemplate("m1", "standard"),
        "SetMeetingTemplateCmd",
        ["m1", "standard"],
      ],
      [api.chat("m1", "What?", []), "ChatCmd", ["m1", "What?", [], null, null]],
      [
        api.chat(null, "All?", [], null, "c1"),
        "ChatCmd",
        [null, "All?", [], null, "c1"],
      ],
      [
        api.chatStream(null, "All?", [], null, "c1"),
        "ChatStreamCmd",
        [null, "All?", [], null, "c1", null],
      ],
      [api.chatHistory("c1"), "ChatHistoryCmd", ["c1"]],
      [
        api.renameChatConversation("c1", "Launch"),
        "RenameChatConversationCmd",
        ["c1", "Launch"],
      ],
      [
        api.pinChatConversation("c1", true),
        "PinChatConversationCmd",
        ["c1", true],
      ],
      [api.setChatFolder("c1", null), "SetChatFolderCmd", ["c1", null]],
      [api.renameNote("n1", "Pricing"), "RenameNoteCmd", ["n1", "Pricing"]],
      [api.pinNote("n1", true), "PinNoteCmd", ["n1", true]],
      [api.setNoteFolder("n1", "f1"), "SetNoteFolderCmd", ["n1", "f1"]],
      [api.chatTruncate("c1", 2), "ChatTruncateCmd", ["c1", 2]],
      [api.chatConversations(null, null), "ChatConversationsCmd", [null, null]],
      [api.deleteChatConversation("c1"), "DeleteChatConversationCmd", ["c1"]],
      [api.deleteMeeting("m1"), "DeleteMeetingCmd", ["m1"]],
      [
        api.renameMeeting("m1", "New title"),
        "RenameMeetingCmd",
        ["m1", "New title"],
      ],
      [api.setItemDone("m1", 3, true), "SetItemDoneCmd", ["m1", 3, true]],
      [api.recoverMeeting("m1"), "RecoverMeetingCmd", ["m1"]],
      [api.microphones(), "ListMicrophones"],
      [api.exportMeeting("m1"), "ExportMeetingCmd", ["m1"]],
      [api.exportMeetingPDF("m1"), "ExportMeetingPDFCmd", ["m1"]],
      [api.exportNotePDF("n1"), "ExportNotePDFCmd", ["n1"]],
      [
        api.exportAnswerPDF("What?", "Answer."),
        "ExportAnswerPDFCmd",
        ["What?", "Answer."],
      ],
      [
        api.extractAttachmentText("a.txt", new Uint8Array([104, 105])),
        "ExtractAttachmentTextCmd",
        ["a.txt", "aGk="],
      ],
      [api.dictationTelemetry(), "DictationTelemetryCmd"],
      [api.models(), "ModelsStatusCmd"],
      [api.modelsRootPath(), "ModelsRootPath"],
      [api.installModel("whisper"), "InstallModelCmd", ["whisper"]],
      [api.uninstallModel("whisper"), "UninstallModelCmd", ["whisper"]],
      [api.testAi({} as never), "TestAiCmd", [{}]],
      [api.testAsr({} as never, "eA=="), "TestAsrCmd", [{}, "eA=="]],
      [api.listNotes(), "ListNotesCmd"],
      [api.saveNote({} as never), "SaveNoteCmd", [{}]],
      [api.deleteNote("n1"), "DeleteNoteCmd", ["n1"]],
      [api.meetingMarkdown("m1"), "MeetingMarkdownCmd", ["m1"]],
      [api.noteMarkdown("n1"), "NoteMarkdownCmd", ["n1"]],
      [api.meetingAudio("m1"), "MeetingAudioCmd", ["m1"]],
      [api.backupFolders(), "BackupFoldersCmd"],
      [api.backupNow({} as never), "BackupNowCmd", [{}]],
      [
        api.restoreBackup("/tmp/a.zip"),
        "RestoreBackupCmd",
        ["/tmp/a.zip", null],
      ],
    ]

    await Promise.all(calls.map(([promise]) => promise))

    expect(mocks.calls).toEqual(
      calls.map(([, command, args]) =>
        args === undefined ? [command] : [command, ...args]
      )
    )
  })
})

describe("events", () => {
  beforeEach(() => {
    mocks.on.mockReset()
    mocks.on.mockImplementation(() => () => {})
  })

  it("subscribes to transcription progress and forwards the payload", async () => {
    const handler = vi.fn()
    await events.transcriptionProgress(handler)

    expect(mocks.on).toHaveBeenCalledWith(
      "transcription:progress",
      expect.any(Function)
    )
    const forward = mocks.on.mock.calls[0][1] as (event: {
      data: unknown
    }) => void
    forward({ data: { meetingId: "m1", done: 1, total: 2 } })
    expect(handler).toHaveBeenCalledWith({ meetingId: "m1", done: 1, total: 2 })
  })

  it("subscribes to model progress", async () => {
    await events.modelProgress(vi.fn())
    expect(mocks.on).toHaveBeenCalledWith(
      "model:progress",
      expect.any(Function)
    )
  })

  it("forwards live segments", async () => {
    const handler = vi.fn()
    await events.liveSegment(handler)

    expect(mocks.on).toHaveBeenCalledWith("live:segment", expect.any(Function))
    const forward = mocks.on.mock.calls[0][1] as (event: {
      data: unknown
    }) => void
    const payload = {
      meetingId: "m1",
      startMs: 8_000,
      endMs: 16_000,
      text: "We ship Friday.",
    }
    forward({ data: payload })
    expect(handler).toHaveBeenCalledWith(payload)
  })
})
