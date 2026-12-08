import { NativeModules } from "react-native"

export type CalendarEvent = {
  id: string
  title: string
  startsAtMs: number
  endsAtMs: number
  allDay: boolean
  calendar: string | null
  attendees: string[]
}

export type CalendarInfo = {
  id: string
  title: string
  source: string
  sourceType: string
}

export type CalendarState =
  | "notDetermined"
  | "granted"
  | "denied"
  | "restricted"
  | "unsupported"

type CalendarModule = {
  status(): Promise<{ state: CalendarState }>
  requestAccess(): Promise<{ state: CalendarState }>
  upcoming(limit: number, allowed: string[]): Promise<CalendarEvent[]>
  calendars(): Promise<CalendarInfo[]>
  create(event: {
    title: string
    startsAtMs: number
    endsAtMs: number
    calendarId?: string
    notes?: string
  }): Promise<CalendarEvent>
  update(
    id: string,
    edit: {
      title: string
      startsAtMs: number
      endsAtMs: number
      notes?: string
    }
  ): Promise<CalendarEvent>
  remove(id: string): Promise<void>
}

const native = NativeModules.MuesliCalendar as CalendarModule | undefined

export const calendarAvailable = Boolean(native)

const unavailable = () =>
  Promise.reject(new Error("MuesliCalendar is not linked"))

export const calendar: CalendarModule = native ?? {
  status: unavailable,
  requestAccess: unavailable,
  upcoming: unavailable,
  calendars: unavailable,
  create: unavailable,
  update: unavailable,
  remove: unavailable,
}
