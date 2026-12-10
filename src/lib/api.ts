import { invoke } from "@tauri-apps/api/core"
import { listen } from "@tauri-apps/api/event"

import type {
  AgentCatalog,
  AiModel,
  CalendarEvent,
  CalendarInfo,
  BackupFolder,
  BackupResult,
  CalendarStatus,
  EventEdit,
  NewCalendarEvent,
  ChatAnswer,
  ChatTurn,
  StoredTurn,
  Conversation,
  DashboardStats,
  DetectedMeeting,
  AsrMarketModel,
  Family,
  FamilyStatus,
  Folder,
  Language,
  LiveSegment,
  MeetingDetail,
  MeetingListItem,
  ModelProgress,
  SemanticProgress,
  Note,
  OllamaStatus,
  Permissions,
  Recipe,
  RecordingStatus,
  RestoreOutcome,
  Settings,
  StartOptions,
  StopResult,
  TranscriptionProgress,
  UpdateCheck,
} from "./types"

/** Every Rust command the UI can call, in one place. */
export const api = {
  getSettings: () => invoke<Settings>("get_settings"),
  platform: () => invoke<string>("platform"),
  saveSettings: (settings: Settings) =>
    invoke<Settings>("save_settings", { settings }),
  permissions: () => invoke<Permissions>("permissions"),
  openScreenRecordingSettings: () =>
    invoke<Permissions>("open_screen_recording_settings"),
  openCalendarSettings: () => invoke<void>("open_calendar_settings"),
  openInternetAccounts: () => invoke<void>("open_internet_accounts"),
  calendarStatus: () => invoke<CalendarStatus>("calendar_status"),
  requestCalendarAccess: () =>
    invoke<CalendarStatus>("request_calendar_access"),
  upcomingEvents: (limit = 4) =>
    invoke<CalendarEvent[]>("upcoming_events", { limit }),
  calendarCalendars: () => invoke<CalendarInfo[]>("calendar_calendars"),
  createCalendarEvent: (event: NewCalendarEvent) =>
    invoke<CalendarEvent>("create_calendar_event", { event }),
  updateCalendarEvent: (id: string, edit: EventEdit) =>
    invoke<CalendarEvent>("update_calendar_event", { id, edit }),
  deleteCalendarEvent: (id: string) =>
    invoke<void>("delete_calendar_event", { id }),
  detectMeeting: () => invoke<DetectedMeeting | null>("detect_meeting"),
  languages: () => invoke<Language[]>("languages"),
  appVersion: () => invoke<string>("app_version"),
  openUrl: (url: string) => invoke<void>("open_url", { url }),
  checkUpdate: () => invoke<UpdateCheck>("check_update"),
  listMeetings: (query = "", folder?: string | null) =>
    invoke<MeetingListItem[]>("list_meetings", {
      query,
      folder: folder ?? null,
    }),
  folders: () => invoke<Folder[]>("list_folders"),
  createFolder: (name: string, color = "", parent: string | null = null) =>
    invoke<Folder>("create_folder", { name, color, parent }),
  setFolderParent: (id: string, parent: string | null) =>
    invoke<void>("set_folder_parent", { id, parent }),
  setFolderColor: (id: string, color: string) =>
    invoke<void>("set_folder_color", { id, color }),
  moveFolder: (id: string, up: boolean) =>
    invoke<void>("move_folder", { id, up }),
  reorderFolders: (ids: string[]) => invoke<void>("reorder_folders", { ids }),
  renameFolder: (id: string, name: string) =>
    invoke<void>("rename_folder", { id, name }),
  deleteFolder: (id: string) => invoke<void>("delete_folder", { id }),
  setMeetingFolder: (id: string, folder: string | null) =>
    invoke<MeetingDetail>("set_meeting_folder", { id, folder }),
  getMeeting: (id: string) => invoke<MeetingDetail>("get_meeting", { id }),
  stats: () => invoke<DashboardStats>("dashboard_stats"),
  indexSemantics: () => invoke<void>("index_semantics"),
  semanticProgress: () => invoke<SemanticProgress>("semantic_progress"),
  recordingStatus: () => invoke<RecordingStatus>("recording_status"),
  hidePanel: () => invoke<void>("hide_panel"),
  panelCommand: (command: string) => invoke<void>("panel_command", { command }),
  startRecording: (options: StartOptions) =>
    invoke<RecordingStatus>("start_recording", { options }),
  stopRecording: () => invoke<StopResult>("stop_recording"),
  transcribe: (id: string, language?: string, family?: string | null) =>
    invoke<MeetingDetail>("transcribe", {
      id,
      language: language ?? null,
      family: family ?? null,
    }),
  summarize: (id: string, recipeId?: string) =>
    invoke<MeetingDetail>("summarize", { id, recipeId: recipeId ?? null }),
  draftEmail: (meetingId: string) =>
    invoke<string>("draft_email", { meetingId }),
  enhanceNotes: (id: string, recipeId?: string) =>
    invoke<MeetingDetail>("enhance_notes", {
      id,
      recipeId: recipeId ?? null,
    }),
  setMeetingNotes: (id: string, notes: string) =>
    invoke<void>("set_meeting_notes", { id, notes }),
  setSpeakers: (id: string, speakers: Record<string, string>) =>
    invoke<MeetingDetail>("set_speakers", { id, speakers }),
  recipes: () => invoke<Recipe[]>("list_recipes"),
  saveRecipe: (recipe: Recipe) => invoke<Recipe[]>("save_recipe", { recipe }),
  deleteRecipe: (id: string) => invoke<Recipe[]>("delete_recipe", { id }),
  chat: (
    meetingId: string | null,
    question: string,
    history: ChatTurn[],
    folderId?: string | null,
    conversation?: string | null
  ) =>
    invoke<ChatAnswer>("chat", {
      meetingId,
      question,
      history,
      folderId: folderId ?? null,
      conversation: conversation ?? null,
    }),
  chatStream: (
    meetingId: string | null,
    question: string,
    history: ChatTurn[],
    folderId?: string | null,
    conversation?: string | null,
    token?: string | null
  ) =>
    invoke<ChatAnswer>("chat_stream", {
      meetingId,
      question,
      history,
      folderId: folderId ?? null,
      conversation: conversation ?? null,
      token: token ?? null,
    }),
  cancelChat: (token: string) => invoke<void>("cancel_chat", { token }),
  /** Save a file the webview produced; returns the chosen path or null. */
  saveText: (fileName: string, contents: string, extension: string) =>
    invoke<string | null>("save_text", { fileName, contents, extension }),
  chatHistory: (conversation: string) =>
    invoke<StoredTurn[]>("chat_history", { conversation }),
  /** Drop turns from `keep` on, so an edit or a retry leaves one branch. */
  chatTruncate: (conversation: string, keep: number) =>
    invoke<void>("chat_truncate", { conversation, keep }),
  chatConversations: (meetingId: string | null, folderId?: string | null) =>
    invoke<Conversation[]>("chat_conversations", {
      meetingId,
      folderId: folderId ?? null,
    }),
  renameChatConversation: (id: string, title: string) =>
    invoke<void>("rename_chat_conversation", { id, title }),
  pinChatConversation: (id: string, pinned: boolean) =>
    invoke<void>("pin_chat_conversation", { id, pinned }),
  setChatFolder: (id: string, folderId: string | null) =>
    invoke<void>("set_chat_folder", { id, folderId }),
  renameNote: (id: string, title: string) =>
    invoke<void>("rename_note", { id, title }),
  pinNote: (id: string, pinned: boolean) =>
    invoke<void>("pin_note", { id, pinned }),
  setNoteFolder: (id: string, folderId: string | null) =>
    invoke<void>("set_note_folder", { id, folderId }),
  deleteChatConversation: (conversation: string) =>
    invoke<void>("delete_chat_conversation", { conversation }),
  deleteMeeting: (id: string) => invoke<void>("delete_meeting", { id }),
  renameMeeting: (id: string, title: string) =>
    invoke<MeetingDetail>("rename_meeting", { id, title }),
  setItemDone: (id: string, itemId: number, done: boolean) =>
    invoke<MeetingDetail>("set_item_done", { id, itemId, done }),
  recoverMeeting: (id: string) =>
    invoke<MeetingDetail>("recover_meeting", { id }),
  microphones: () => invoke<string[]>("list_microphones"),
  exportMeeting: (id: string) =>
    invoke<string | null>("export_meeting", { id }),
  models: () => invoke<FamilyStatus[]>("models_status"),
  modelsRootPath: () => invoke<string>("models_root_path"),
  installModel: (family: Family) =>
    invoke<FamilyStatus[]>("install_model", { family }),
  uninstallModel: (family: Family) =>
    invoke<FamilyStatus[]>("uninstall_model", { family }),
  asrMarket: (query?: string) =>
    invoke<AsrMarketModel[]>("asr_market", { query: query ?? null }),
  downloadedMarketModels: () => invoke<string[]>("downloaded_market_models"),
  downloadMarketModel: (id: string) =>
    invoke<string[]>("download_market_model", { id }),
  removeMarketModel: (id: string) =>
    invoke<string[]>("remove_market_model", { id }),
  pauseMarketDownload: (id: string) =>
    invoke<void>("pause_market_download", { id }),
  resumeMarketDownload: (id: string) =>
    invoke<void>("resume_market_download", { id }),
  pauseModelInstall: (family: string) =>
    invoke<void>("pause_model_install", { family }),
  resumeModelInstall: (family: string) =>
    invoke<void>("resume_model_install", { family }),
  ollamaStatus: (url?: string) =>
    invoke<OllamaStatus>("ollama_status", { url: url ?? null }),
  aiModels: () => invoke<AiModel[]>("ai_models"),
  aiModelsFor: (settings: Settings) =>
    invoke<AiModel[]>("ai_models_for", { settings }),
  aiCatalog: (settings: Settings) =>
    invoke<AgentCatalog>("ai_catalog", { settings }),
  detectAgents: (commands: string[]) =>
    invoke<boolean[]>("installed_agents", { commands }),
  testAi: (settings: Settings) => invoke<string>("test_ai", { settings }),
  listNotes: () => invoke<Note[]>("list_notes"),
  saveNote: (note: Note) => invoke<Note>("save_note", { note }),
  deleteNote: (id: string) => invoke<void>("delete_note", { id }),
  meetingMarkdown: (id: string) => invoke<string>("meeting_markdown", { id }),
  noteMarkdown: (id: string) => invoke<string>("note_markdown", { id }),
  exportNoteHtml: (id: string) =>
    invoke<string | null>("export_note_html", { id }),
  exportMeetingHtml: (id: string) =>
    invoke<string | null>("export_meeting_html", { id }),
  meetingAudio: (id: string) => invoke<string | null>("meeting_audio", { id }),
  backupFolders: () => invoke<BackupFolder[]>("backup_folders"),
  backupNow: (settings: Settings) =>
    invoke<BackupResult>("backup_now", { settings }),
  restoreBackup: (path: string, passphrase?: string) =>
    invoke<RestoreOutcome>("restore_backup", {
      path,
      passphrase: passphrase ?? null,
    }),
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
    return listen<ModelProgress>("model:progress", (event) => {
      const { family, done, total } = event.payload
      const now = performance.now()
      const finished = total > 0 && done >= total
      if (!finished && now - (lastByFamily.get(family) ?? 0) < 200) {
        return
      }
      lastByFamily.set(family, now)
      handler(event.payload)
    })
  },
  liveSegment: (handler: (payload: LiveSegment) => void) =>
    listen<LiveSegment>("live:segment", (event) => handler(event.payload)),
}
