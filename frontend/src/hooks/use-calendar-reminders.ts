import { useEffect, useRef } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { api } from "@/lib/api"
import type { Settings } from "@/lib/types"

const NOTIFIED_KEY = "oatara-calendar-reminders"

/** Event keys already announced, so a poll tick never repeats a reminder. */
function notifiedKeys(): Set<string> {
  try {
    const raw = JSON.parse(
      window.localStorage.getItem(NOTIFIED_KEY) ?? "[]"
    ) as string[]
    return new Set(raw)
  } catch {
    return new Set()
  }
}

/** Persist the newest announced keys; old meetings drop off the list. */
function remember(keys: Set<string>) {
  try {
    window.localStorage.setItem(
      NOTIFIED_KEY,
      JSON.stringify([...keys].slice(-50))
    )
  } catch {
    // Storage can be full or blocked; the in-memory set still guards this run.
  }
}

/**
 * Toast shortly before a calendar meeting starts. Runs stop reminders,
 * since the recording surface already shows the event.
 */
export function useCalendarReminders(
  settings: Settings | null | undefined,
  recordingActive: boolean,
  onRecord?: (event: { id: string; title: string }) => void
) {
  const { t } = useTranslation()
  const translate = useRef(t)
  const record = useRef(onRecord)
  useEffect(() => {
    record.current = onRecord
  }, [onRecord])
  useEffect(() => {
    translate.current = t
  }, [t])

  const enabled = settings?.calendarEnabled ?? false
  const lead = settings?.calendarReminderMinutes ?? 5

  useEffect(() => {
    if (!enabled || recordingActive || lead <= 0) {
      return
    }
    let stopped = false
    const check = async () => {
      try {
        const events = await api.upcomingEvents(8)
        const seen = notifiedKeys()
        const now = Date.now()
        for (const event of events) {
          if (event.allDay || stopped) {
            continue
          }
          const key = `${event.id}:${event.startsAtMs}`
          const until = event.startsAtMs - now
          if (until < 0 || until > lead * 60_000 || seen.has(key)) {
            continue
          }
          seen.add(key)
          const title = translate.current("settings.calendarReminderTitle", {
            title: event.title,
          })
          const body = translate.current("settings.calendarReminderBody")
          const action = record.current
            ? {
                label: translate.current("settings.calendarReminderRecord"),
                onClick: () =>
                  record.current?.({ id: event.id, title: event.title }),
              }
            : undefined
          toast(title, { description: body, action, duration: 20000 })
          remember(seen)
        }
      } catch {
        // Calendar unavailable this tick; the next tick retries quietly.
      }
    }
    void check()
    const timer = window.setInterval(() => void check(), 30_000)
    return () => {
      stopped = true
      window.clearInterval(timer)
    }
  }, [enabled, lead, recordingActive])
}
