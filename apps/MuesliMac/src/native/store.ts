import { NativeModules } from "react-native"

export type Meeting = {
  id: string
  title: string
  started_at: string
  ended_at: string | null
  duration_ms: number
  language: string
  model: string | null
  status: string
  summary: string | null
  error: string | null
  dir: string
  app: string | null
  user_notes: string
  speakers: string
  enhanced_summary: string | null
  folder_id: string | null
}

export type Segment = {
  idx: number
  start_ms: number
  end_ms: number
  speaker: string
  text: string
}

export type Item = {
  id: number
  kind: string
  text: string
  owner: string
  quote: string
  done: number
}

export type MeetingDetail = Meeting & {
  segments: Segment[]
  items: Item[]
}

export type Note = {
  id: string
  title: string
  body: string
  created_at: string
  updated_at: string
  pinned: number
  folder_id: string | null
}

export type Folder = {
  id: string
  name: string
  color: string
  sort_order: number
  count: number
  parent_id: string | null
}

export type Conversation = {
  id: string
  scope: string
  title: string
  updated_at: string
  pinned: boolean
  folder_id: string | null
}

export type ChatTurn = {
  id: number
  thread: string
  role: string
  content: string
  sources: string
  created_at: string
}

export type DashboardStats = {
  meetings: number
  totalMs: number
  words: number
  actions: number
  decisions: number
  languages: string[]
}

export type BackupData = {
  folders: unknown[]
  meetings: unknown[]
}

export type SegmentHit = {
  meeting_id: string
  title: string
  start_ms: number
  text: string
  speaker: string
}

type StoreModule = {
  listMeetings(): Promise<Meeting[]>
  getMeeting(id: string): Promise<MeetingDetail | null>
  listNotes(): Promise<Note[]>
  saveNote(id: string, title: string, body: string): Promise<void>
  deleteNote(id: string): Promise<void>
  setNotePinned(id: string, pinned: boolean): Promise<void>
  setNoteFolder(id: string, folderId: string): Promise<void>
  createMeeting(title: string, dir: string): Promise<string>
  finishMeeting(id: string, durationMs: number): Promise<void>
  renameMeeting(id: string, title: string): Promise<void>
  setMeetingNotes(id: string, notes: string): Promise<void>
  setSpeakers(id: string, speakers: string): Promise<void>
  setMeetingFolder(id: string, folderId: string): Promise<void>
  setItemDone(meetingId: string, itemId: number, done: boolean): Promise<void>
  deleteMeeting(id: string): Promise<void>
  searchSegments(
    term: string,
    limit: number,
  ): Promise<Array<{ meeting_id: string; speaker: string; text: string }>>
  segmentMatches(
    words: string[],
    limit: number,
    folderId: string,
  ): Promise<SegmentHit[]>
  meetingAudio(id: string): Promise<string>
  saveSegments(
    meetingId: string,
    segments: Array<{ start_ms: number; end_ms: number; text: string }>,
  ): Promise<void>
  setSummary(meetingId: string, summary: string): Promise<void>
  setEnhancedSummary(meetingId: string, summary: string): Promise<void>
  replaceItems(
    meetingId: string,
    items: Array<{ kind: string; text: string; owner?: string; quote?: string }>,
  ): Promise<void>
  listFolders(): Promise<Folder[]>
  createFolder(name: string, color: string, parent: string): Promise<Folder>
  renameFolder(id: string, name: string): Promise<void>
  setFolderColor(id: string, color: string): Promise<void>
  moveFolder(id: string, up: boolean): Promise<void>
  setFolderParent(id: string, parent: string): Promise<void>
  deleteFolder(id: string): Promise<void>
  renameNote(id: string, title: string): Promise<void>
  exportBackup(): Promise<BackupData>
  importBackup(data: BackupData): Promise<{
    imported: number
    skipped: number
    importedIds: string[]
  }>
  stats(): Promise<DashboardStats>
  unfinished(): Promise<string[]>
  appendChatTurn(
    thread: string,
    role: string,
    content: string,
    sources: string,
  ): Promise<ChatTurn>
  chatThread(thread: string, limit: number): Promise<ChatTurn[]>
  truncateChatThread(thread: string, keep: number): Promise<void>
  createConversation(scope: string, title: string): Promise<Conversation>
  conversations(scope: string, limit: number): Promise<Conversation[]>
  renameConversation(id: string, title: string): Promise<void>
  setConversationPinned(id: string, pinned: boolean): Promise<void>
  setConversationFolder(id: string, folderId: string): Promise<void>
  touchConversation(id: string): Promise<void>
  deleteConversation(id: string): Promise<void>
}

const native = NativeModules.MuesliStore as StoreModule | undefined

export const storeAvailable = Boolean(native)

const unavailable = () => Promise.reject(new Error("MuesliStore is not linked"))

export const store: StoreModule = native ?? {
  listMeetings: unavailable,
  getMeeting: unavailable,
  listNotes: unavailable,
  saveNote: unavailable,
  deleteNote: unavailable,
  setNotePinned: unavailable,
  setNoteFolder: unavailable,
  createMeeting: unavailable,
  finishMeeting: unavailable,
  renameMeeting: unavailable,
  setMeetingNotes: unavailable,
  setSpeakers: unavailable,
  setMeetingFolder: unavailable,
  setItemDone: unavailable,
  deleteMeeting: unavailable,
  searchSegments: unavailable,
  segmentMatches: unavailable,
  meetingAudio: unavailable,
  saveSegments: unavailable,
  setSummary: unavailable,
  setEnhancedSummary: unavailable,
  replaceItems: unavailable,
  listFolders: unavailable,
  createFolder: unavailable,
  renameFolder: unavailable,
  setFolderColor: unavailable,
  moveFolder: unavailable,
  setFolderParent: unavailable,
  deleteFolder: unavailable,
  renameNote: unavailable,
  exportBackup: unavailable,
  importBackup: unavailable,
  stats: unavailable,
  unfinished: unavailable,
  appendChatTurn: unavailable,
  chatThread: unavailable,
  truncateChatThread: unavailable,
  createConversation: unavailable,
  conversations: unavailable,
  renameConversation: unavailable,
  setConversationPinned: unavailable,
  setConversationFolder: unavailable,
  touchConversation: unavailable,
  deleteConversation: unavailable,
}
