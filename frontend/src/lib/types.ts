export type Family =
  | "parakeet"
  | "sense_voice"
  | "whisper"
  | "whisper_medium"
  | "cohere_transcribe"
  | "cohere_nano"
  | "canary_flash"
  | "whisper_tiny"
  | "whisper_base"
  | "whisper_large"
  | "whisper_turbo"
  | "distil_whisper"
  | "parakeet_v2"
  | "moonshine_tiny"
  | "qwen3_asr"
  | "paraformer"

export type Quality = "high" | "medium"

export type MeetingStatus =
  | "recording"
  | "recorded"
  | "transcribing"
  | "transcribed"
  | "summarizing"
  | "ready"
  | "failed"

export interface Language {
  code: string
  label: string
  nativeLabel: string
  family: Family
  quality: Quality
}

export interface FamilyStatus {
  id: string
  family: Family
  label: string
  installedLabel?: string
  license: string
  installed: boolean
  sizeBytes: number
  diskBytes: number
  languages: string[]
  engine: string
  description?: string
  streaming?: boolean
  benchmarkAccuracy?: Record<string, number>
  benchmarkSeconds?: Record<string, number>
}

export interface AsrMarketModel {
  id: string
  author: string
  name: string
  downloads: number
  likes: number
  lastModified: string | null
  createdAt: string | null
  trendingScore: number | null
  sizeBytes: number
  license: string
  library: string | null
  url: string
  avatarUrl: string
  runnable: boolean
  languages: string[]
  engine: string
  benchmarkWer?: number
  benchmarkSpeed?: number
  benchmarkModel?: string
  displayName?: string
  description?: string
  streaming?: boolean
  supportsTranslation?: boolean
  supportsLanguageDetection?: boolean
  supportsTokenTimestamps?: boolean
  benchmarkAccuracy?: Record<string, number>
  benchmarkSeconds?: Record<string, number>
  source?: string
}

export interface AsrHardware {
  os: string
  arch: string
  cpu: string
  cpuCores: number
  memoryTotalBytes: number
  memoryAvailableBytes: number
  gpu?: string
  gpuAccelerated: boolean
  accelerator?: string
}

export interface CustomModel {
  id: string
  name: string
  path: string
  kind: "gguf" | "ggml" | "folder"
  engine: string
  sizeBytes: number
}

export interface ScreenRecordingStatus {
  active: boolean
  dir?: string
  videoPath?: string
  audioPath?: string
  outputPath?: string
}

export interface AudioModelStatus {
  role: "vad" | "langid"
  label: string
  sizeBytes: number
  installed: boolean
  downloading?: boolean
  paused?: boolean
  done?: number
  total?: number
}

export interface OcrModelStatus {
  generation: string
  tier: string
  label: string
  totalBytes: number
  recommended: boolean
  installed: boolean
  downloading: boolean
  paused: boolean
  done: number
  total: number
  error?: string
}

export interface OcrLine {
  text: string
  x0: number
  y0: number
  x1: number
  y1: number
}

export interface OcrProgress {
  key: string
  done: number
  total: number
}

export interface AsrRecommendation {
  kind: "family" | "market"
  family?: Family
  marketId?: string
  title: string
  wer: number
  speed: number
  benchmark?: string
  language?: string
  hardware: AsrHardware
  fits: boolean
  memoryBytes?: number
  role?: "recommended" | "faster" | "accurate" | string
}

export interface AsrModelFile {
  name: string
  size: number
}

export interface AsrModelDetails {
  id: string
  author: string
  name: string
  pipelineTag: string
  library?: string
  license: string
  tags: string[]
  languages: string[]
  downloads: number
  likes: number
  createdAt: string | null
  lastModified: string | null
  files: AsrModelFile[]
  readme: string
}

export interface MeetingListItem {
  id: string
  title: string
  startedAt: string
  durationMs: number
  language: string
  status: MeetingStatus
  hasSummary: boolean
  segmentCount: number
  preview: string
  snippet: string
  app: string | null
}

export interface PlaybackSource {
  path: string
  label: string
  speaker?: string
}

export interface Note {
  id: string
  title: string
  body: string
  createdAt: string
  updatedAt: string
  pinned: boolean
  folderId: string | null
}

export interface TranscriptSegment {
  index: number
  startMs: number
  endMs: number
  speaker: string
  text: string
}

export interface MeetingItem {
  id: number
  kind: "action" | "decision"
  text: string
  owner: string | null
  quote: string | null
  done: boolean
}

export interface Template {
  id: string
  name: string
  instructions: string
  builtin: boolean
  favorite?: boolean
}

export interface TrashedItem {
  id: string
  kind: string
  title: string
  deletedAt: string
  snippet: string
}

export interface LinkPreview {
  url: string
  title: string
  description: string
  image: string
  favicon: string
}

export interface ChatSource {
  meetingId: string
  title: string
  startMs: number | null
}

export interface ChatTurn {
  role: "user" | "assistant"
  content: string
}

export interface StoredTurn {
  id: number
  thread: string
  role: "user" | "assistant"
  content: string
  /** JSON string of ChatSource[], or null when the turn had no sources. */
  sources: string | null
  createdAt: string
}

export interface Conversation {
  id: string
  scope: string
  title: string
  updatedAt: string
  pinned: boolean
  folderId: string | null
}

export interface ChatAnswer {
  answer: string
  sources: ChatSource[]
  /** The conversation this answer belongs to. */
  conversation: string
}

export interface LiveSegment {
  meetingId: string
  startMs: number
  endMs: number
  text: string
  /** Audio the preview skipped because the model fell behind. */
  skippedMs?: number
}

/** A user-created collection of meetings. */
export interface Folder {
  id: string
  name: string
  sortOrder: number
  count: number
  /** Parent tag for one level of nesting. */
  parentId: string | null
  icon: string
}
export interface Chapter {
  index: number
  startMs: number
  endMs: number
  title: string
}

export interface MeetingDetail {
  id: string
  folderId: string | null
  title: string
  startedAt: string
  endedAt: string | null
  durationMs: number
  language: string
  model: string | null
  status: MeetingStatus
  summary: string | null
  /** A formatted rewrite of the note, when the user asked for one. */
  enhancedSummary: string | null
  error: string | null
  app: string | null
  userNotes: string
  speakers: Record<string, string>
  audioPresent: boolean
  canRecover: boolean
  diarizationStatus: string
  platformSpeakers: string[]
  segments: TranscriptSegment[]
  chapters: Chapter[]
  items: MeetingItem[]
}
export interface GranolaImportResult {
  imported: number
  skipped: number
  lastId: string
}

export interface MeetingImage {
  id: string
  meetingId: string
  file: string
  capturedAt: string
}

export interface DashboardStats {
  meetings: number
  totalMs: number
  words: number
  actions: number
  decisions: number
  languages: string[]
}

export interface CrashInput {
  source: string
  message: string
  stack: string
}

export interface CrashReportInfo {
  name: string
  at: string
  size: number
}

export type AiProvider =
  | "openai"
  | "openaiResponses"
  | "anthropic"
  | "gemini"
  | "ollama"
  | "chatgpt"

/** One user-added API endpoint. `shape` picks the wire format. */
export interface CustomProvider {
  id: string
  name: string
  baseUrl: string
  apiKey: string
  shape: AiProvider
}

/** One model a provider offers. `id` is what the provider expects back. */
export interface AiModel {
  id: string
  name: string
}

export interface ChatGPTStatus {
  signedIn: boolean
  accountId: string
}

export type BackupDestination = "folder" | "webdav" | "s3" | "github"

export interface BackupSettings {
  destination: BackupDestination
  folder: string
  includeAudio: boolean
  webdavUrl: string
  webdavUsername: string
  webdavPassword: string
  webdavPath: string
  s3Endpoint: string
  s3Region: string
  s3Bucket: string
  s3AccessKey: string
  s3Secret: string
  s3Prefix: string
  s3PathStyle: boolean
  githubOwner: string
  githubRepo: string
  githubBranch: string
  githubToken: string
  githubPath: string
  lastBackupAt: string | null
  lastBackupDetail: string | null
  passphrase?: string
  schedule: string
}

/** Newest published release, compared with this build. */
export interface UpdateCheck {
  current: string
  latest: string
  url: string
  newer: boolean
}

/** Everything the picker needs, from one agent session. */
export interface AgentCatalog {
  models: AiModel[]
  efforts: string[]
  currentEffort: string
}

/** A starred model. `source` is `p:<provider>` or `a:<command>`. */
export interface FavoriteModel {
  source: string
  id: string
  name: string
}

export interface ICSCalendar {
  id: string
  name: string
}

export interface ICSFeedStatus {
  id: string
  ok: boolean
  error: string
}

export interface Introduction {
  phrase: string
  name: string
}

export interface AcpEnvVar {
  key: string
  value: string
}

export interface AcpAgentConfig {
  name?: string
  command?: string
  args?: string[]
  env?: AcpEnvVar[]
}

export interface Settings {
  uiLanguage: string
  meetingLanguage: string
  summaryLanguage?: string
  jargon?: string[]
  introductions?: Introduction[]
  forceFamily: Family | null
  icsCalendars?: ICSCalendar[]
  aiModel: string
  /** User-added API endpoints. */
  customProviders?: CustomProvider[]
  activeCustomProviderId?: string | null
  /** Selected ACP agent. Empty means API provider mode. */
  activeAgentId?: string
  /** Agent ids the model picker offers. */
  enabledAgents?: string[]
  /** Per-agent launch overrides. */
  acpAgents?: Record<string, AcpAgentConfig>
  /** True once the user touched the toggles, even to turn every agent off. */
  agentsConfigured?: boolean
  /** Models starred in the picker. */
  favoriteModels?: FavoriteModel[]
  /** A level the provider names: low, medium, high, max, or its own label. */
  thinkingEffort: string
  recordMic: boolean
  recordSystem: boolean
  autoRecord: boolean
  micDevice: string | null
  consentSeen: boolean
  onboarded: boolean
  liveTranscript: boolean
  transcriptQA?: boolean
  captureSharedScreens?: boolean
  capturePausedApps?: string[]
  templates: Template[]
  defaultTemplate?: string
  favoriteTemplates?: string[]
  accent: string
  fontSize: string
  chatPrivateMode?: boolean
  userMemory?: string
  autoExportMarkdownDir?: string
  dyslexicFont: boolean
  highContrast: boolean
  reduceMotion: boolean
  backup: BackupSettings
  calendarEnabled: boolean
  launchAtLogin?: boolean
  calendarIds: string[] | null
  calendarReminderMinutes?: number
  trashRetentionDays?: number
  dictationMode: "off" | "in_app" | "system"
  dictationShortcut?: string
  dictationPasteLastShortcut?: string
  dictationLanguage?: string
  dictationFamily?: Family | null
  dictationHistory?: boolean
  dictationHistoryDays?: number
  dictationSnippets?: DictationSnippet[]
  dictationTone?: string
  dictationCleanup?: boolean
  dictationDuckAudio?: boolean
  dictationKeepAudio?: boolean
  dictationKeepAudioMinutes?: number
  dictationActivation?: "toggle" | "hold" | "double_tap"
  dictationOutput?: "paste" | "note"
  dictationAppFormats?: DictationAppFormat[]
  dictationScriptTrust?: Record<string, string>
  customGgufPath?: string
  customModels?: CustomModel[]
  activeCustomModel?: string
  deleteMeetingAudioAfterTranscribe?: boolean
}

export interface DictationSnippet {
  trigger: string
  expansion: string
}

export interface DictationAppFormat {
  app: string
  style: "sentence" | "lower" | "upper" | "raw" | "script"
  script?: string
}

export interface DictationPermissions {
  microphone: boolean
  microphoneDevice: boolean
  accessibility: boolean
  accessibilitySupported: boolean
  secureInput: boolean
}

export interface DictationStatus {
  active: boolean
  sessionId?: string
  mode?: string
  ready: boolean
  modelFamily?: string
  modelLabel?: string
  modelError?: string
  shortcut: string
  shortcutError?: string
  systemEnabled: boolean
  permissions: DictationPermissions
}

export interface DictationResult {
  text: string
  mode: string
  inserted: boolean
  method?: string
  output?: string
  hints?: string[]
  clipboardOnly: boolean
  error?: string
}

export interface DictationEvent {
  sessionId?: string
  mode?: string
  state:
    | "starting"
    | "listening"
    | "level"
    | "partial"
    | "final"
    | "error"
    | "stopped"
    | "cancelled"
  text?: string
  error?: string
  warning?: string
  output?: string
  hints?: string[]
  recovered?: boolean
  level?: number
  inserted?: boolean
  clipboardOnly?: boolean
  method?: string
}

export interface DictationHistoryItem {
  id: string
  text: string
  mode: string
  createdAt: string
  durationMs?: number
  hasAudio?: boolean
}

export interface DictationRecovery {
  id: string
  partialText: string
  mode: string
  error: string
  createdAt: string
  durationMs?: number
}

export interface DictationTelemetry {
  starts: number
  ready: number
  startupFailures: number
  sessions: number
  successes: number
  failures: number
  reconnects: number
  lastStartupMs: number
  lastOutcome: string
}

export interface BackupFolder {
  id: string
  label: string
  path: string
  available: boolean
}

export interface BackupResult {
  destination: string
  location: string
  bytes: number
  createdAt: string
}

export interface RestoreOutcome {
  imported: number
  skipped: number
}

export interface Permissions {
  screenRecording: boolean
  microphone: boolean
  microphoneDevice: boolean
}

export interface CalendarStatus {
  state: "notDetermined" | "granted" | "denied" | "restricted" | "unsupported"
}

export interface CalendarInfo {
  id: string
  title: string
  source: string
  sourceType:
    | "local"
    | "exchange"
    | "caldav"
    | "mobileme"
    | "subscribed"
    | "birthdays"
    | "other"
}

export interface NewCalendarEvent {
  title: string
  startsAtMs: number
  endsAtMs: number
  calendarId: string | null
  notes: string | null
}

export interface EventEdit {
  title: string
  startsAtMs: number
  endsAtMs: number
  notes: string | null
}

export interface CalendarEvent {
  id: string
  title: string
  startsAtMs: number
  endsAtMs: number
  allDay: boolean
  calendar: string | null
  attendees: string[]
}

export interface DetectedMeeting {
  app: string
  window: string
}

export interface RecordingStatus {
  active: boolean
  meetingId: string | null
  elapsedMs: number
  micLevel: number
  systemLevel: number
  micStarted: boolean
  micOn: boolean
  systemStarted: boolean
  systemOn: boolean
  paused: boolean
}

export interface StopResult {
  meeting: MeetingDetail
  warnings: string[]
}

export interface StartOptions {
  title?: string | null
  app?: string | null
  language?: string | null
  mic?: boolean | null
  system?: boolean | null
}

export interface TranscriptionProgress {
  meetingId: string
  done: number
  total: number
}

export interface SemanticProgress {
  running: boolean
  done: number
  total: number
  detail: string
  /** Bytes fetched for the embedding model on the first run. */
  downloadDone: number
  downloadTotal: number
  /** Set when the pass stopped early; the keyword path still answers. */
  error?: string | null
}

export interface ModelProgress {
  family: string
  done: number
  total: number
  phase?: string
}
