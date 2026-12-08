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
}

type StoreModule = {
  listMeetings(): Promise<Meeting[]>
  getMeeting(id: string): Promise<MeetingDetail | null>
  listNotes(): Promise<Note[]>
  saveNote(id: string, title: string, body: string): Promise<void>
  deleteNote(id: string): Promise<void>
  createMeeting(title: string, dir: string): Promise<string>
  finishMeeting(id: string, durationMs: number): Promise<void>
  searchSegments(
    term: string,
    limit: number,
  ): Promise<Array<{ meeting_id: string; speaker: string; text: string }>>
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
  createMeeting: unavailable,
  finishMeeting: unavailable,
  searchSegments: unavailable,
  saveSegments: unavailable,
  setSummary: unavailable,
  setEnhancedSummary: unavailable,
  replaceItems: unavailable,
}
