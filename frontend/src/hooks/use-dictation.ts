import { useCallback, useEffect, useRef, useState } from "react"
import { toast } from "sonner"

import { api } from "@/lib/api"
import {
  insertTextAtTarget,
  isEditableTarget,
  shortcutMatches,
} from "@/lib/dictation"
import {
  DICTATION_COMMAND_EVENT,
  parseDictationCommand,
  type DictationCommand,
} from "@/lib/dictation-commands"
import { listen } from "@/lib/events"
import type {
  DictationEvent,
  DictationResult,
  DictationStatus,
  Settings,
} from "@/lib/types"

export interface DictationState {
  status: DictationStatus | null
  active: boolean
  mode: "in_app" | "system" | null
  partial: string
  level: number
  error: string | null
  lastEvent: DictationEvent | null
  refresh: () => Promise<void>
  start: (mode?: "in_app" | "system") => Promise<void>
  stop: () => Promise<DictationResult>
  cancel: () => Promise<void>
}

/** Shared live state for one or more dictation controls. */
export function useDictationState(): DictationState {
  const [status, setStatus] = useState<DictationStatus | null>(null)
  const [active, setActive] = useState(false)
  const [mode, setMode] = useState<"in_app" | "system" | null>(null)
  const [partial, setPartial] = useState("")
  const [level, setLevel] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [lastEvent, setLastEvent] = useState<DictationEvent | null>(null)

  const refresh = useCallback(async () => {
    try {
      const next = await api.dictationStatus()
      setStatus(next)
      setActive(next.active)
      if (next.active) {
        setMode(next.mode === "system" ? "system" : "in_app")
      }
    } catch {
      // The status check is advisory; dictation controls still work.
    }
  }, [])

  useEffect(() => {
    const timer = window.setTimeout(() => void refresh(), 0)
    const unlisten = listen<DictationEvent>("dictation:event", (event) => {
      const payload = event.payload
      setLastEvent(payload)
      if (payload.mode === "system" || payload.mode === "in_app") {
        setMode(payload.mode)
      }
      switch (payload.state) {
        case "starting":
          setActive(true)
          setPartial("")
          setError(null)
          break
        case "listening":
          setActive(true)
          setError(null)
          break
        case "level":
          setLevel(payload.level ?? 0)
          break
        case "partial":
        case "final":
          setPartial(payload.text ?? "")
          setActive(true)
          break
        case "error":
          setActive(false)
          setLevel(0)
          setError(payload.error ?? "Dictation failed")
          void refresh()
          break
        case "stopped":
          setActive(false)
          setLevel(0)
          setError(payload.error ?? null)
          void refresh()
          break
        case "cancelled":
          setActive(false)
          setLevel(0)
          setPartial("")
          setError(null)
          void refresh()
          break
      }
    })
    return () => {
      window.clearTimeout(timer)
      void unlisten.then((stop) => stop())
    }
  }, [refresh])

  const start = useCallback(
    async (nextMode: "in_app" | "system" = "in_app") => {
      setError(null)
      const next = await api.startDictation(nextMode)
      setStatus(next)
      setActive(true)
      setMode(nextMode)
    },
    []
  )

  const stop = useCallback(async () => {
    const result = await api.stopDictation()
    setActive(false)
    void refresh()
    return result
  }, [refresh])

  const cancel = useCallback(async () => {
    await api.cancelDictation()
    setActive(false)
    setPartial("")
    setError(null)
    void refresh()
  }, [refresh])

  return {
    status,
    active,
    mode,
    partial,
    level,
    error,
    lastEvent,
    refresh,
    start,
    stop,
    cancel,
  }
}

/**
 * App-level dictation controller: binds the in-app shortcut, inserts
 * completed in-app transcripts at the last focused editable, and copies
 * as a final fallback when no editable target exists.
 */
export function useDictationController(
  settings: Settings | null,
  platform: string
) {
  const dictation = useDictationState()
  const lastEditable = useRef<HTMLElement | null>(null)

  useEffect(() => {
    const onFocusIn = (event: FocusEvent) => {
      if (
        event.target instanceof HTMLElement &&
        isEditableTarget(event.target)
      ) {
        lastEditable.current = event.target
      }
    }
    const onPointerDown = () => {
      const activeElement = document.activeElement
      lastEditable.current =
        activeElement instanceof HTMLElement && isEditableTarget(activeElement)
          ? activeElement
          : null
    }
    document.addEventListener("focusin", onFocusIn)
    window.addEventListener("pointerdown", onPointerDown, true)
    return () => {
      document.removeEventListener("focusin", onFocusIn)
      window.removeEventListener("pointerdown", onPointerDown, true)
    }
  }, [])

  useEffect(() => {
    const unlisten = listen<DictationEvent>("dictation:event", (event) => {
      const payload = event.payload
      if (
        payload.mode !== "in_app" ||
        payload.state !== "final" ||
        !payload.text?.trim()
      ) {
        return
      }
      const text = payload.text.trim()
      const command = parseDictationCommand(text)
      if (command) {
        window.dispatchEvent(
          new CustomEvent<DictationCommand>(DICTATION_COMMAND_EVENT, {
            detail: command,
          })
        )
        return
      }
      const activeElement = document.activeElement
      const target =
        activeElement instanceof HTMLElement && isEditableTarget(activeElement)
          ? activeElement
          : lastEditable.current
      if (
        target &&
        document.contains(target) &&
        insertTextAtTarget(target, text)
      ) {
        return
      }
      void navigator.clipboard?.writeText(text).then(
        () => toast.success("Dictation copied to clipboard"),
        () => toast.error("Could not insert or copy the dictation")
      )
    })
    return () => {
      void unlisten.then((stop) => stop())
    }
  }, [])

  const { active, mode, start, stop, cancel } = dictation
  useEffect(() => {
    if (!settings) {
      return
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) {
        return
      }
      if (active && event.key === "Escape") {
        event.preventDefault()
        void cancel()
        return
      }
      if (settings.dictationEnabled === false) {
        return
      }
      if (
        !shortcutMatches(
          settings.dictationShortcut || "CmdOrCtrl+Shift+Space",
          event,
          platform
        )
      ) {
        return
      }
      event.preventDefault()
      if (active) {
        if (mode === "in_app") {
          void stop()
        } else {
          void cancel()
        }
        return
      }
      void start("in_app").catch((failure: unknown) => {
        toast.error(String(failure).replace(/^RuntimeError:\s*/, ""))
      })
    }
    window.addEventListener("keydown", onKeyDown, true)
    return () => window.removeEventListener("keydown", onKeyDown, true)
  }, [settings, platform, active, mode, start, stop, cancel])

  return dictation
}
