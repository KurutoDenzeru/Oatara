import { useEffect, useRef } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import {
  isPermissionGranted,
  requestPermission,
  sendNotification,
} from "@tauri-apps/plugin-notification"

import { api } from "@/lib/api"
import type { Settings } from "@/lib/types"

const NOTIFIED_KEY = "muesli-calendar-reminders"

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
 * Notify shortly before a calendar meeting starts. The OS notification is
 * the primary surface; a toast covers denied permission and browser runs.
 * Runs stop reminders, since the recording surface already shows the event.
 */
export function useCalendarReminders(
  settings: Settings | null | undefined,
  recordingActive: boolean
) {
  const { t } = useTranslation()
  const translate = useRef(t)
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
          let sent = false
          try {
            let granted = await isPermissionGranted()
            if (!granted) {
              granted = (await requestPermission()) === "granted"
            }
            if (granted) {
              sendNotification({ title, body })
              sent = true
            }
          } catch {
            // No desktop shell here; the toast below still reaches the user.
          }
          if (!sent) {
            toast(title, { description: body })
          }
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
