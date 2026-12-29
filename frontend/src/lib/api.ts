import * as AppState from "./bindings/com.oatara.app/internal/app/appstate"
// Generated model types are the wire truth. Local types keep optional
// fields the UI relies on, so this module casts once at the boundary.
import type {
  Family as GeneratedFamily,
  Settings as GeneratedSettings,
  StartOptions as GeneratedStartOptions,
} from "./bindings/com.oatara.app/internal/app/models"
import { listen } from "./events"
import type {
  AgentCatalog,
  AiModel,
  LiveSegment,
  CalendarEvent,
  CalendarInfo,
  ICSCalendar,
  ICSFeedStatus,
  BackupFolder,
  BackupResult,
  CalendarStatus,
  ChatGPTStatus,
  EventEdit,
  NewCalendarEvent,
  ChatAnswer,
  DictationEvent,
  TrashedItem,
  ChatTurn,
  StoredTurn,
  Conversation,
  DashboardStats,
  CrashInput,
  CrashReportInfo,
  CustomModel,
  DetectedMeeting,
  AsrMarketModel,
  AsrModelDetails,
  AsrRecommendation,
  AudioModelStatus,
  ScreenRecordingStatus,
  DictationHistoryItem,
  DictationRecovery,
  DictationResult,
  DictationStatus,
  DictationTelemetry,
  Family,
  FamilyStatus,
  Folder,
  GranolaImportResult,
  Language,
  LinkPreview,
  MeetingDetail,
  MeetingImage,
  MeetingListItem,
  ModelProgress,
  OcrModelStatus,
  OcrProgress,
  SemanticProgress,
  Note,
  Permissions,
  Template,
  RecordingStatus,
  RestoreOutcome,
  Settings,
  StartOptions,
  StopResult,
  TranscriptionProgress,
  UpdateCheck,
} from "./types"

// SAFETY: Local types mirror the Go structs field for field. Generated
// types only mark wire fields required, so the payloads already match.
const asSettings = (value: Settings) => value as unknown as GeneratedSettings
// SAFETY: Same mirror invariant as asSettings; the start payload matches.
const asStartOptions = (value: StartOptions) =>
  value as unknown as GeneratedStartOptions
// SAFETY: Generated Family is a string enum over the same Go values the
// local Family union and call-site strings already carry.
const asFamily = (value: string) => value as unknown as GeneratedFamily
// SAFETY: Same enum mirror as asFamily, with null preserved.
const asFamilyOrNull = (value: string | null) =>
  value as unknown as GeneratedFamily | null

/** Wails carries Go byte slices as base64 strings on the wire. */
function bytesToBase64(bytes: Uint8Array): string {
  let binary = ""
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

/** Every command the Wails shell offers, in one place. */
export const api = {
  getSettings: () => AppState.GetSettings() as Promise<Settings>,
  platform: () => AppState.Platform() as Promise<string>,
  saveSettings: (settings: Settings) =>
    AppState.SaveSettings(asSettings(settings)) as Promise<Settings>,
  permissions: () => AppState.Permissions() as Promise<Permissions>,
  openScreenRecordingSettings: () =>
    AppState.OpenScreenRecordingSettings() as Promise<Permissions>,
  openCalendarSettings: () => AppState.OpenCalendarSettings() as Promise<void>,
  openInternetAccounts: () => AppState.OpenInternetAccounts() as Promise<void>,
  calendarStatus: () => AppState.CalendarStatus() as Promise<CalendarStatus>,
  requestCalendarAccess: () =>
    AppState.RequestCalendarAccess() as Promise<CalendarStatus>,
  upcomingEvents: (limit = 4) =>
    AppState.UpcomingEvents(limit) as Promise<CalendarEvent[]>,
  calendarCalendars: () =>
    AppState.CalendarCalendars() as Promise<CalendarInfo[]>,
  addICSCalendar: (name: string, url: string) =>
    AppState.AddICSCalendarCmd(name, url) as Promise<ICSCalendar[]>,
  removeICSCalendar: (id: string) =>
    AppState.RemoveICSCalendarCmd(id) as Promise<ICSCalendar[]>,
  icsFeedStatuses: () =>
    AppState.ICSFeedStatusesCmd() as Promise<ICSFeedStatus[]>,
  createCalendarEvent: (event: NewCalendarEvent) =>
    AppState.CreateCalendarEvent(event) as Promise<CalendarEvent>,
  updateCalendarEvent: (id: string, edit: EventEdit) =>
    AppState.UpdateCalendarEvent(id, edit) as Promise<CalendarEvent>,
  deleteCalendarEvent: (id: string) =>
    AppState.DeleteCalendarEvent(id) as Promise<void>,
  detectMeeting: () =>
    AppState.DetectMeeting() as Promise<DetectedMeeting | null>,
  languages: () => AppState.LanguagesCmd() as Promise<Language[]>,
  appVersion: () => AppState.AppVersion() as Promise<string>,
  openUrl: (url: string) => AppState.OpenURL(url) as Promise<void>,
  linkPreview: (url: string) =>
    AppState.LinkPreviewCmd(url) as Promise<LinkPreview>,
  checkUpdate: () => AppState.CheckUpdate() as Promise<UpdateCheck>,
  listMeetings: (query = "", folder?: string | null) =>
    AppState.ListMeetingsCmd(query, folder ?? null) as Promise<
      MeetingListItem[]
    >,
  folders: () => AppState.ListFoldersCmd() as Promise<Folder[]>,
  createFolder: (name: string, icon = "", parent: string | null = null) =>
    AppState.CreateFolderCmd(name, icon, parent) as Promise<Folder>,
  setFolderParent: (id: string, parent: string | null) =>
    AppState.SetFolderParentCmd(id, parent) as Promise<void>,
  setFolderIcon: (id: string, icon: string) =>
    AppState.SetFolderIconCmd(id, icon) as Promise<void>,
  moveFolder: (id: string, up: boolean) =>
    AppState.MoveFolderCmd(id, up) as Promise<void>,
  reorderFolders: (ids: string[]) =>
    AppState.ReorderFoldersCmd(ids) as Promise<void>,
  renameFolder: (id: string, name: string) =>
    AppState.RenameFolderCmd(id, name) as Promise<void>,
  deleteFolder: (id: string) => AppState.DeleteFolderCmd(id) as Promise<void>,
  clearDownloadBadge: () => AppState.ClearDownloadBadge() as Promise<void>,
  setMeetingFolder: (id: string, folder: string | null) =>
    AppState.SetMeetingFolderCmd(id, folder) as Promise<MeetingDetail>,
  getMeeting: (id: string) =>
    AppState.GetMeetingCmd(id) as Promise<MeetingDetail>,
  stats: () => AppState.DashboardStatsCmd() as Promise<DashboardStats>,
  saveCrashReport: (input: CrashInput) =>
    AppState.SaveCrashReportCmd(input) as Promise<void>,
  listCrashReports: () =>
    AppState.ListCrashReportsCmd() as Promise<CrashReportInfo[]>,
  indexSemantics: () => AppState.IndexSemanticsCmd() as Promise<void>,
  clearSemanticIndex: () => AppState.ClearSemanticIndexCmd() as Promise<void>,
  rebuildSemanticIndex: () =>
    AppState.RebuildSemanticIndexCmd() as Promise<void>,
  semanticProgress: () =>
    AppState.SemanticProgressNow() as Promise<SemanticProgress>,
  recordingStatus: () =>
    AppState.RecordingStatusCmd() as Promise<RecordingStatus>,
  setRecordingSources: (mic: boolean, system: boolean) =>
    AppState.SetRecordingSources(mic, system) as Promise<void>,
  setRecordingPaused: (paused: boolean) =>
    AppState.SetRecordingPausedCmd(paused) as Promise<void>,
  startRecording: (options: StartOptions) =>
    AppState.StartRecordingCmd(
      asStartOptions(options)
    ) as Promise<RecordingStatus>,
  stopRecording: () => AppState.StopRecordingCmd() as Promise<StopResult>,
  transcribe: (id: string, language?: string, family?: string | null) =>
    AppState.TranscribeCmd(
      id,
      language ?? null,
      asFamilyOrNull(family ?? null)
    ) as Promise<MeetingDetail>,
  summarize: (id: string, templateId?: string) =>
    AppState.SummarizeCmd(id, templateId ?? null) as Promise<MeetingDetail>,
  enhanceNotes: (id: string, templateId?: string) =>
    AppState.EnhanceNotesCmd(id, templateId ?? null) as Promise<MeetingDetail>,
  reviseEnhanced: (id: string, instruction: string, passage: string = "") =>
    AppState.ReviseEnhancedCmd(
      id,
      instruction,
      passage
    ) as Promise<MeetingDetail>,
  reviseSummary: (id: string, instruction: string, passage: string = "") =>
    AppState.ReviseSummaryCmd(
      id,
      instruction,
      passage
    ) as Promise<MeetingDetail>,
  reviseNotes: (id: string, instruction: string, passage: string = "") =>
    AppState.ReviseNotesCmd(id, instruction, passage) as Promise<MeetingDetail>,
  setMeetingSummary: (id: string, summary: string) =>
    AppState.SetMeetingSummaryCmd(id, summary) as Promise<void>,
  setEnhancedSummary: (id: string, summary: string) =>
    AppState.SetEnhancedSummaryCmd(id, summary) as Promise<void>,
  importTranscript: (title: string, text: string) =>
    AppState.ImportTranscriptCmd(title, text) as Promise<MeetingDetail>,
  importAudio: (path: string) =>
    AppState.ImportAudioCmd(path) as Promise<MeetingDetail>,
  importGranola: (paths: string[]) =>
    AppState.ImportGranolaCmd(paths) as Promise<GranolaImportResult>,
  dictationStatus: () =>
    AppState.DictationStatusCmd() as Promise<DictationStatus>,
  startDictation: (mode: "in_app" | "system") =>
    AppState.StartDictationCmd(mode) as Promise<DictationStatus>,
  stopDictation: () => AppState.StopDictationCmd() as Promise<DictationResult>,
  cancelDictation: () => AppState.CancelDictationCmd() as Promise<void>,
  requestAccessibilityAccess: () =>
    AppState.RequestAccessibilityAccessCmd() as Promise<boolean>,
  openAccessibilitySettings: () =>
    AppState.OpenAccessibilitySettingsCmd() as Promise<void>,
  dictationHistory: () =>
    AppState.ListDictationHistoryCmd() as Promise<DictationHistoryItem[]>,
  deleteDictationHistory: (id: string) =>
    AppState.DeleteDictationHistoryCmd(id) as Promise<void>,
  clearDictationHistory: () =>
    AppState.ClearDictationHistoryCmd() as Promise<void>,
  dictationRecoveries: () =>
    AppState.ListDictationRecoveriesCmd() as Promise<DictationRecovery[]>,
  retryDictationRecovery: (id: string) =>
    AppState.RetryDictationRecoveryCmd(id) as Promise<DictationHistoryItem>,
  discardDictationRecovery: (id: string) =>
    AppState.DiscardDictationRecoveryCmd(id) as Promise<void>,
  retranscribeDictation: (id: string) =>
    AppState.RetranscribeDictationCmd(id) as Promise<DictationHistoryItem>,
  dictationTelemetry: () =>
    AppState.DictationTelemetryCmd() as Promise<DictationTelemetry>,
  transformText: (text: string, action: string, option = "") =>
    AppState.TransformTextCmd(text, action, option) as Promise<string>,
  setMeetingTemplate: (id: string, templateId: string) =>
    AppState.SetMeetingTemplateCmd(id, templateId) as Promise<void>,
  setMeetingNotes: (id: string, notes: string) =>
    AppState.SetMeetingNotesCmd(id, notes) as Promise<void>,
  setSpeakers: (id: string, speakers: Record<string, string>) =>
    AppState.SetSpeakersCmd(id, speakers) as Promise<MeetingDetail>,
  templates: () => AppState.ListTemplatesCmd() as Promise<Template[]>,
  saveTemplate: (template: Template) =>
    AppState.SaveTemplateCmd({
      ...template,
      favorite: template.favorite ?? false,
    }) as Promise<Template[]>,
  deleteTemplate: (id: string) =>
    AppState.DeleteTemplateCmd(id) as Promise<Template[]>,
  setTemplateFavorite: (id: string, favorite: boolean) =>
    AppState.SetTemplateFavoriteCmd(id, favorite) as Promise<Template[]>,
  chat: (
    meetingId: string | null,
    question: string,
    history: ChatTurn[],
    folderId?: string | null,
    conversation?: string | null
  ) =>
    AppState.ChatCmd(
      meetingId,
      question,
      history,
      folderId ?? null,
      conversation ?? null
    ) as Promise<ChatAnswer>,
  chatStream: (
    meetingId: string | null,
    question: string,
    history: ChatTurn[],
    folderId?: string | null,
    conversation?: string | null,
    token?: string | null
  ) =>
    AppState.ChatStreamCmd(
      meetingId,
      question,
      history,
      folderId ?? null,
      conversation ?? null,
      token ?? null
    ) as Promise<ChatAnswer>,
  chatSelected: (
    ids: string[],
    question: string,
    history: ChatTurn[],
    conversation?: string | null
  ) =>
    AppState.ChatSelectedCmd(
      ids,
      question,
      history,
      conversation ?? null
    ) as Promise<ChatAnswer>,
  chatSelectedStream: (
    ids: string[],
    question: string,
    history: ChatTurn[],
    conversation?: string | null,
    token?: string | null
  ) =>
    AppState.ChatSelectedStreamCmd(
      ids,
      question,
      history,
      conversation ?? null,
      token ?? null
    ) as Promise<ChatAnswer>,
  cancelChat: (token: string) => AppState.CancelChatCmd(token) as Promise<void>,
  chatSQLQuery: (query: string) =>
    AppState.ChatSQLQueryCmd(query) as Promise<string>,
  chatSetting: (command: string) =>
    AppState.ChatSettingCmd(command) as Promise<string>,
  /** Save a file the webview produced; returns the chosen path or null. */
  saveText: (fileName: string, contents: string, extension: string) =>
    AppState.SaveTextCmd(fileName, contents, extension) as Promise<
      string | null
    >,
  chatHistory: (conversation: string) =>
    AppState.ChatHistoryCmd(conversation) as Promise<StoredTurn[]>,
  /** Drop turns from `keep` on, so an edit or a retry leaves one branch. */
  chatTruncate: (conversation: string, keep: number) =>
    AppState.ChatTruncateCmd(conversation, keep) as Promise<void>,
  chatConversations: (meetingId: string | null, folderId?: string | null) =>
    AppState.ChatConversationsCmd(meetingId, folderId ?? null) as Promise<
      Conversation[]
    >,
  renameChatConversation: (id: string, title: string) =>
    AppState.RenameChatConversationCmd(id, title) as Promise<void>,
  pinChatConversation: (id: string, pinned: boolean) =>
    AppState.PinChatConversationCmd(id, pinned) as Promise<void>,
  setChatFolder: (id: string, folderId: string | null) =>
    AppState.SetChatFolderCmd(id, folderId) as Promise<void>,
  renameNote: (id: string, title: string) =>
    AppState.RenameNoteCmd(id, title) as Promise<void>,
  pinNote: (id: string, pinned: boolean) =>
    AppState.PinNoteCmd(id, pinned) as Promise<void>,
  setNoteFolder: (id: string, folderId: string | null) =>
    AppState.SetNoteFolderCmd(id, folderId) as Promise<void>,
  deleteChatConversation: (conversation: string) =>
    AppState.DeleteChatConversationCmd(conversation) as Promise<void>,
  deleteMeeting: (id: string) => AppState.DeleteMeetingCmd(id) as Promise<void>,
  renameMeeting: (id: string, title: string) =>
    AppState.RenameMeetingCmd(id, title) as Promise<MeetingDetail>,
  setItemDone: (id: string, itemId: number, done: boolean) =>
    AppState.SetItemDoneCmd(id, itemId, done) as Promise<MeetingDetail>,
  recoverMeeting: (id: string) =>
    AppState.RecoverMeetingCmd(id) as Promise<MeetingDetail>,
  enrollSpeaker: (meetingId: string, name: string, consent: boolean) =>
    AppState.EnrollSpeakerCmd(meetingId, name, consent) as Promise<void>,
  diarizeMeeting: (id: string) =>
    AppState.DiarizeMeetingCmd(id) as Promise<MeetingDetail>,
  enrolledSpeakers: () => AppState.EnrolledSpeakersCmd() as Promise<string[]>,
  microphones: () => AppState.ListMicrophones() as Promise<string[]>,
  deleteEnrolledSpeaker: (name: string) =>
    AppState.DeleteEnrolledSpeakerCmd(name) as Promise<void>,
  switchMic: (device: string | null) =>
    AppState.SwitchMicCmd(device) as Promise<void>,
  exportMeeting: (id: string) =>
    AppState.ExportMeetingCmd(id) as Promise<string | null>,
  exportMeetingPDF: (id: string) =>
    AppState.ExportMeetingPDFCmd(id) as Promise<string | null>,
  exportNotePDF: (id: string) =>
    AppState.ExportNotePDFCmd(id) as Promise<string | null>,
  exportAnswerPDF: (question: string, answer: string) =>
    AppState.ExportAnswerPDFCmd(question, answer) as Promise<string | null>,
  exportMeetingAudio: (id: string) =>
    AppState.ExportMeetingAudioCmd(id) as Promise<string | null>,
  models: () => AppState.ModelsStatusCmd() as Promise<FamilyStatus[]>,
  modelsRootPath: () => AppState.ModelsRootPath() as Promise<string>,
  installModel: (family: Family) =>
    AppState.InstallModelCmd(asFamily(family)) as Promise<FamilyStatus[]>,
  uninstallModel: (family: Family) =>
    AppState.UninstallModelCmd(asFamily(family)) as Promise<FamilyStatus[]>,
  asrMarket: (source = "huggingface", query?: string) =>
    AppState.AsrMarketCmd(query ?? null, source) as Promise<AsrMarketModel[]>,
  refreshAsrMarket: (source = "huggingface") =>
    AppState.RefreshAsrMarketCmd(source) as Promise<AsrMarketModel[]>,
  asrRecommendation: (language?: string) =>
    AppState.AsrRecommendationCmd(
      language ?? null
    ) as Promise<AsrRecommendation | null>,
  ocrCatalog: () => AppState.OcrCatalogCmd() as Promise<OcrModelStatus[]>,
  refreshOcrCatalog: () =>
    AppState.RefreshOcrCatalogCmd() as Promise<OcrModelStatus[]>,
  downloadOcrModel: (generation: string, tier: string) =>
    AppState.DownloadOcrModelCmd(generation, tier) as Promise<void>,
  pauseOcrDownload: (key: string, paused: boolean) =>
    AppState.PauseOcrDownloadCmd(key, paused) as Promise<void>,
  cancelOcrDownload: (key: string) =>
    AppState.CancelOcrDownloadCmd(key) as Promise<void>,
  removeOcrModel: (generation: string, tier: string) =>
    AppState.RemoveOcrModelCmd(generation, tier) as Promise<void>,
  ocrProgress: (handler: (payload: OcrProgress) => void) =>
    listen<OcrProgress>("ocr:progress", (event) => handler(event.payload)),
  asrRecommendations: (language?: string) =>
    AppState.AsrRecommendationsCmd(language ?? null) as Promise<
      AsrRecommendation[]
    >,
  asrModelDetails: (id: string, source = "huggingface") =>
    AppState.AsrModelDetailsCmd(id, source) as Promise<AsrModelDetails | null>,
  completeOnboarding: () => AppState.CompleteOnboardingCmd() as Promise<void>,
  openOnboarding: () => AppState.OpenOnboardingCmd() as Promise<void>,
  downloadedMarketModels: () =>
    AppState.DownloadedMarketModelsCmd() as Promise<string[]>,
  downloadMarketModel: (id: string, source = "huggingface") =>
    AppState.DownloadMarketModelCmd(id, source) as Promise<string[]>,
  removeMarketModel: (id: string) =>
    AppState.RemoveMarketModelCmd(id) as Promise<string[]>,
  pauseMarketDownload: (id: string) =>
    AppState.PauseMarketDownloadCmd(id) as Promise<void>,
  resumeMarketDownload: (id: string) =>
    AppState.ResumeMarketDownloadCmd(id) as Promise<void>,
  cancelMarketDownload: (id: string) =>
    AppState.CancelMarketDownloadCmd(id) as Promise<void>,
  pauseModelInstall: (family: string) =>
    AppState.PauseModelInstallCmd(asFamily(family)) as Promise<void>,
  resumeModelInstall: (family: string) =>
    AppState.ResumeModelInstallCmd(asFamily(family)) as Promise<void>,
  cancelModelInstall: (family: string) =>
    AppState.CancelModelInstallCmd(asFamily(family)) as Promise<void>,
  chatGPTStatus: () => AppState.ChatGPTStatusCmd() as Promise<ChatGPTStatus>,
  chatGPTSignIn: () => AppState.ChatGPTSignInCmd() as Promise<ChatGPTStatus>,
  chatGPTSignOut: () => AppState.ChatGPTSignOutCmd() as Promise<void>,
  aiModels: () => AppState.AiModelsCmd() as Promise<AiModel[]>,
  aiModelsFor: (settings: Settings) =>
    AppState.AiModelsForCmd(asSettings(settings)) as Promise<AiModel[]>,
  aiCatalog: (settings: Settings) =>
    AppState.AiCatalogCmd(asSettings(settings)) as Promise<AgentCatalog>,
  detectAgents: (commands: string[]) =>
    AppState.InstalledAgents(commands) as Promise<boolean[]>,
  testAi: (settings: Settings) =>
    AppState.TestAiCmd(asSettings(settings)) as Promise<string>,
  testAsr: (settings: Settings, wavBase64: string) =>
    AppState.TestAsrCmd(asSettings(settings), wavBase64) as Promise<string>,
  listNotes: () => AppState.ListNotesCmd() as Promise<Note[]>,
  saveNote: (note: Note) => AppState.SaveNoteCmd(note) as Promise<Note>,
  saveNoteAsset: (bytes: Uint8Array, ext: string) =>
    AppState.SaveNoteAssetCmd(bytesToBase64(bytes), ext) as Promise<string>,
  extractAttachmentText: (name: string, bytes: Uint8Array) =>
    AppState.ExtractAttachmentTextCmd(
      name,
      bytesToBase64(bytes)
    ) as Promise<string>,
  listMeetingImages: (id: string) =>
    AppState.ListMeetingImagesCmd(id) as Promise<MeetingImage[]>,
  captureMeetingImage: (id: string) =>
    AppState.CaptureMeetingImageCmd(id) as Promise<MeetingImage>,
  hashDictationScript: (path: string) =>
    AppState.HashDictationScriptCmd(path) as Promise<string>,
  inspectCustomModel: (path: string) =>
    AppState.InspectCustomModelCmd(path) as Promise<CustomModel>,
  audioModelsStatus: () =>
    AppState.AudioModelsStatusCmd() as Promise<AudioModelStatus[]>,
  refreshAudioModels: () =>
    AppState.RefreshAudioModelsCmd() as Promise<AudioModelStatus[]>,
  downloadAudioModel: (role: string) =>
    AppState.DownloadAudioModelCmd(role) as Promise<void>,
  pauseAudioModelDownload: (role: string) =>
    AppState.PauseAudioModelDownloadCmd(role) as Promise<void>,
  resumeAudioModelDownload: (role: string) =>
    AppState.ResumeAudioModelDownloadCmd(role) as Promise<void>,
  cancelAudioModelDownload: (role: string) =>
    AppState.CancelAudioModelDownloadCmd(role) as Promise<void>,
  removeAudioModel: (role: string) =>
    AppState.RemoveAudioModelCmd(role) as Promise<void>,
  screenRecordingStatus: () =>
    AppState.ScreenRecordingStatusCmd() as Promise<ScreenRecordingStatus>,
  startScreenRecording: () =>
    AppState.StartScreenRecordingCmd() as Promise<ScreenRecordingStatus>,
  stopScreenRecording: () =>
    AppState.StopScreenRecordingCmd() as Promise<ScreenRecordingStatus>,
  setCaptureScreens: (on: boolean) =>
    AppState.SetCaptureScreensCmd(on) as Promise<void>,
  deleteMeetingImage: (id: string) =>
    AppState.DeleteMeetingImageCmd(id) as Promise<void>,
  deleteNote: (id: string) => AppState.DeleteNoteCmd(id) as Promise<void>,
  meetingMarkdown: (id: string) =>
    AppState.MeetingMarkdownCmd(id) as Promise<string>,
  noteMarkdown: (id: string) => AppState.NoteMarkdownCmd(id) as Promise<string>,
  searchNotes: (query: string) =>
    AppState.SearchNotesCmd(query) as Promise<Note[]>,
  meetingEnhancedNotes: (id: string) =>
    AppState.MeetingEnhancedNotesCmd(id) as Promise<string>,
  meetingTranscript: (id: string) =>
    AppState.MeetingTranscriptCmd(id) as Promise<string>,
  exportMeetingsCsv: () =>
    AppState.ExportMeetingsCsvCmd() as Promise<string | null>,
  exportNotesCsv: () => AppState.ExportNotesCsvCmd() as Promise<string | null>,
  meetingAudio: async (id: string) => {
    const path = (await AppState.MeetingAudioCmd(id)) as string | null
    return path ? `/meeting-audio/${id}` : null
  },
  backupFolders: () => AppState.BackupFoldersCmd() as Promise<BackupFolder[]>,
  backupNow: (settings: Settings) =>
    AppState.BackupNowCmd(asSettings(settings)) as Promise<BackupResult>,
  restoreBackup: (path: string, passphrase?: string) =>
    AppState.RestoreBackupCmd(
      path,
      passphrase ?? null
    ) as Promise<RestoreOutcome>,
  exportAll: () => AppState.ExportAllCmd() as Promise<string | null>,
  importAll: (path: string, passphrase?: string) =>
    AppState.ImportAllCmd(path, passphrase ?? null) as Promise<RestoreOutcome>,
  listTrash: (query = "") =>
    AppState.ListTrashCmd(query) as Promise<TrashedItem[]>,
  emptyTrash: () => AppState.EmptyTrashCmd() as Promise<void>,
  focusMainWindow: () => AppState.FocusMainWindowCmd() as Promise<void>,
  expandPill: (expanded: boolean) =>
    AppState.ExpandPillCmd(expanded) as Promise<void>,
  setPanelHeight: (height: number) =>
    AppState.SetPanelHeightCmd(height) as Promise<void>,
  trashMeeting: (id: string) => AppState.TrashMeetingCmd(id) as Promise<void>,
  restoreMeeting: (id: string) =>
    AppState.RestoreMeetingCmd(id) as Promise<void>,
  deleteMeetingForever: (id: string) =>
    AppState.DeleteMeetingForeverCmd(id) as Promise<void>,
  trashNote: (id: string) => AppState.TrashNoteCmd(id) as Promise<void>,
  restoreNote: (id: string) => AppState.RestoreNoteCmd(id) as Promise<void>,
  deleteNoteForever: (id: string) =>
    AppState.DeleteNoteForeverCmd(id) as Promise<void>,
  restoreMeetingImage: (id: string) =>
    AppState.RestoreMeetingImageCmd(id) as Promise<void>,
  deleteMeetingImageForever: (id: string) =>
    AppState.DeleteMeetingImageForeverCmd(id) as Promise<void>,
  requestMicrophoneAccess: () =>
    AppState.RequestMicrophoneAccess() as Promise<boolean>,
}

export const events = {
  summaryDone: (handler: (payload: { meetingId: string }) => void) =>
    listen<{ meetingId: string }>("summary:done", (event) =>
      handler(event.payload)
    ),
  summaryDelta: (
    handler: (payload: {
      meetingId: string
      kind: string
      text: string
    }) => void
  ) =>
    listen<{ meetingId: string; kind: string; text: string }>(
      "summary:delta",
      (event) => handler(event.payload)
    ),
  settingsChanged: (handler: (settings: Settings) => void) =>
    listen<Settings>("settings:changed", (event) => handler(event.payload)),
  transcriptionDone: (handler: (payload: { meetingId: string }) => void) =>
    listen<{ meetingId: string }>("transcription:done", (event) =>
      handler(event.payload)
    ),
  transcriptionProgress: (handler: (payload: TranscriptionProgress) => void) =>
    listen<TranscriptionProgress>("transcription:progress", (event) =>
      handler(event.payload)
    ),
  semanticProgress: (handler: (payload: SemanticProgress) => void) =>
    listen<SemanticProgress>("semantic:progress", (event) =>
      handler(event.payload)
    ),
  modelProgress: (handler: (payload: ModelProgress) => void) => {
    const lastByFamily = new Map<string, number>()
    const phaseByFamily = new Map<string, string>()
    return listen<ModelProgress>("model:progress", (event) => {
      const { family, done, total, phase = "download" } = event.payload
      const now = performance.now()
      const finished = total > 0 && done >= total
      const phaseChanged = phaseByFamily.get(family) !== phase
      if (
        !finished &&
        !phaseChanged &&
        now - (lastByFamily.get(family) ?? 0) < 200
      ) {
        return
      }
      lastByFamily.set(family, now)
      phaseByFamily.set(family, phase)
      handler(event.payload)
    })
  },
  modelDone: (handler: (payload: { name: string; count: number }) => void) =>
    listen<{ name: string; count: number }>("model:done", (event) =>
      handler(event.payload)
    ),
  liveSegment: (handler: (payload: LiveSegment) => void) =>
    listen<LiveSegment>("live:segment", (event) => handler(event.payload)),
  dictationEvent: (handler: (payload: DictationEvent) => void) =>
    listen<DictationEvent>("dictation:event", (event) =>
      handler(event.payload)
    ),
}
