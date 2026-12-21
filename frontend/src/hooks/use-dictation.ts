import { useCallback, useEffect, useRef, useState } from "react"
import { toast } from "sonner"

import { api } from "@/lib/api"
import {
  insertTextAtTarget,
  isEditableTarget,
  shortcutMatches,
  replaceRangeAtTarget,
  type DictationInsertion,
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
  warning: string | null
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
  const [warning, setWarning] = useState<string | null>(null)
  const [lastEvent, setLastEvent] = useState<DictationEvent | null>(null)
  const silenceTimer = useRef<number | undefined>(undefined)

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
          setWarning(payload.warning ?? null)
          break
        case "listening":
          setActive(true)
          setError(null)
          setWarning(payload.warning ?? null)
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
          setWarning(null)
          setError(payload.error ?? "Dictation failed")
          void refresh()
          break
        case "stopped":
          setActive(false)
          setLevel(0)
          setWarning(null)
          setError(payload.error ?? null)
          void refresh()
          break
        case "cancelled":
          setActive(false)
          setLevel(0)
          setPartial("")
          setError(null)
          setWarning(null)
          void refresh()
          break
      }
      if (payload.state === "partial" || payload.state === "final") {
        window.clearTimeout(silenceTimer.current)
        silenceTimer.current = window.setTimeout(() => {
          silenceTimer.current = undefined
          void api.stopDictation().catch(() => {})
        }, 3000)
      } else if (
        payload.state === "stopped" ||
        payload.state === "cancelled" ||
        payload.state === "error"
      ) {
        window.clearTimeout(silenceTimer.current)
        silenceTimer.current = undefined
      }
    })
    return () => {
      window.clearTimeout(silenceTimer.current)
      window.clearTimeout(timer)
      void unlisten.then((stop) => stop())
    }
  }, [refresh])

  const start = useCallback(
    async (nextMode: "in_app" | "system" = "in_app") => {
      setError(null)
      setWarning(null)
      const next = await api.startDictation(nextMode)
      setStatus(next)
      setActive(true)
      setMode(nextMode)
    },
    []
  )

  const stop = useCallback(async () => {
    window.clearTimeout(silenceTimer.current)
    silenceTimer.current = undefined
    const result = await api.stopDictation()
    setActive(false)
    setWarning(null)
    void refresh()
    return result
  }, [refresh])

  const cancel = useCallback(async () => {
    window.clearTimeout(silenceTimer.current)
    silenceTimer.current = undefined
    await api.cancelDictation()
    setActive(false)
    setPartial("")
    setError(null)
    setWarning(null)
    void refresh()
  }, [refresh])

  return {
    status,
    active,
    mode,
    partial,
    level,
    error,
    warning,
    lastEvent,
    refresh,
    start,
    stop,
    cancel,
  }
}

/**
 * App-level dictation controller: binds the in-app shortcut, streams live
 * partials into the focused editable as the user speaks, settles them with
 * the final transcript on stop, and copies as a final fallback when no
 * editable target exists.
 */
export function useDictationController(
  settings: Settings | null,
  platform: string
) {
  const dictation = useDictationState()
  const lastEditable = useRef<HTMLElement | null>(null)
  const sessionTarget = useRef<HTMLElement | null>(null)
  const liveInsertion = useRef<DictationInsertion | null>(null)
  const liveTarget = useRef<HTMLElement | null>(null)
  const warned = useRef("")
  const holdActive = useRef(false)
  const holdReleased = useRef(false)
  const lastTap = useRef(0)

  useEffect(() => {
    const onFocusIn = (event: FocusEvent) => {
      if (
        event.target instanceof HTMLElement &&
        isEditableTarget(event.target)
      ) {
        lastEditable.current = event.target
      }
    }
    document.addEventListener("focusin", onFocusIn)
    return () => {
      document.removeEventListener("focusin", onFocusIn)
    }
  }, [])

  useEffect(() => {
    const editable = (): HTMLElement | null => {
      const activeElement = document.activeElement
      if (
        activeElement instanceof HTMLElement &&
        isEditableTarget(activeElement)
      ) {
        return activeElement
      }
      const last = lastEditable.current
      return last && document.contains(last) ? last : null
    }
    const clearLive = () => {
      liveInsertion.current = null
      liveTarget.current = null
    }
    // Prefer the target snapshotted when the session started; re-resolve only
    // when that node is gone, so focus loss or a re-render never drops it.
    const resolveTarget = (): HTMLElement | null => {
      const snapshot = sessionTarget.current
      if (
        snapshot &&
        document.contains(snapshot) &&
        isEditableTarget(snapshot)
      ) {
        return snapshot
      }
      const next = editable()
      if (next) {
        sessionTarget.current = next
      }
      return next
    }
    const applyLive = (text: string) => {
      const target = liveTarget.current ?? resolveTarget()
      if (!target) {
        return
      }
      const previous = liveInsertion.current
      if (previous) {
        const next = replaceRangeAtTarget(target, previous, text)
        if (next) {
          liveInsertion.current = next
          return
        }
        clearLive()
      }
      const insertion = insertTextAtTarget(target, text)
      if (insertion) {
        sessionTarget.current = target
        liveTarget.current = target
        liveInsertion.current = insertion
      }
    }
    const unlisten = listen<DictationEvent>("dictation:event", (event) => {
      const payload = event.payload
      if (payload.mode !== "in_app") {
        return
      }
      if (payload.state === "starting") {
        warned.current = ""
        clearLive()
        if (payload.output === "note") {
          sessionTarget.current = null
          return
        }
        sessionTarget.current = editable()
        if (payload.warning) {
          warned.current = payload.warning
          toast(payload.warning)
        }
        return
      }
      if (payload.state === "listening") {
        if (payload.warning) {
          if (warned.current !== payload.warning) {
            warned.current = payload.warning
            toast(payload.warning)
          }
        } else {
          warned.current = ""
        }
        return
      }
      if (payload.state === "cancelled" || payload.state === "stopped") {
        warned.current = ""
        clearLive()
        sessionTarget.current = null
        return
      }
      if (payload.state === "error") {
        warned.current = ""
        clearLive()
        sessionTarget.current = null
        if (payload.recovered) {
          toast.error(
            `${payload.error ?? "Dictation failed"}. Recording saved in Settings.`
          )
        }
        return
      }
      if (payload.state === "partial") {
        if (payload.output === "note") {
          return
        }
        const text = payload.text?.trim()
        if (text) {
          applyLive(text)
        }
        return
      }
      if (payload.state !== "final" || !payload.text?.trim()) {
        return
      }
      if (payload.output === "note") {
        clearLive()
        sessionTarget.current = null
        toast.success("Dictation saved to Notes")
        return
      }
      if (payload.hints?.length) {
        toast("Corrections applied", {
          description: payload.hints.join(" · "),
        })
      }
      const text = payload.text.trim()
      const command = parseDictationCommand(text)
      if (command) {
        window.dispatchEvent(
          new CustomEvent<DictationCommand>(DICTATION_COMMAND_EVENT, {
            detail: command,
          })
        )
        clearLive()
        return
      }
      const streamed = liveInsertion.current
      const streamedTarget = liveTarget.current
      const target =
        streamedTarget &&
        document.contains(streamedTarget) &&
        isEditableTarget(streamedTarget)
          ? streamedTarget
          : resolveTarget()
      if (streamed && target && document.contains(target)) {
        const next = replaceRangeAtTarget(target, streamed, text)
        if (next) {
          clearLive()
          sessionTarget.current = null
          return
        }
      }
      clearLive()
      if (
        target &&
        document.contains(target) &&
        insertTextAtTarget(target, text) !== null
      ) {
        sessionTarget.current = null
        return
      }
      sessionTarget.current = null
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
    const activation = settings.dictationActivation ?? "toggle"
    const startWithError = () => {
      void start("in_app").catch((failure: unknown) => {
        holdActive.current = false
        toast.error(String(failure).replace(/^RuntimeError:\s*/, ""))
      })
    }
    const startHold = () => {
      holdActive.current = true
      holdReleased.current = false
      void start("in_app")
        .then(() => {
          if (holdReleased.current) {
            holdReleased.current = false
            return stop()
          }
          return undefined
        })
        .catch((failure: unknown) => {
          holdActive.current = false
          toast.error(String(failure).replace(/^RuntimeError:\s*/, ""))
        })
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
      if (settings.dictationMode === "off") {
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
      if (event.repeat) {
        return
      }
      if (activation === "hold") {
        if (active || holdActive.current) {
          return
        }
        startHold()
        return
      }
      if (activation === "double_tap") {
        if (active) {
          if (mode === "in_app") {
            void stop()
          } else {
            void cancel()
          }
          return
        }
        const now = performance.now()
        if (lastTap.current > 0 && now - lastTap.current <= 400) {
          lastTap.current = 0
          startWithError()
        } else {
          lastTap.current = now
        }
        return
      }
      if (active) {
        if (mode === "in_app") {
          void stop()
        } else {
          void cancel()
        }
        return
      }
      startWithError()
    }
    const onKeyUp = (event: KeyboardEvent) => {
      if (!holdActive.current) {
        return
      }
      holdActive.current = false
      holdReleased.current = true
      event.preventDefault()
      void stop().catch(() => {})
    }
    const onBlur = () => {
      if (holdActive.current) {
        holdActive.current = false
        holdReleased.current = true
        void stop().catch(() => {})
      }
    }
    window.addEventListener("keydown", onKeyDown, true)
    window.addEventListener("keyup", onKeyUp, true)
    window.addEventListener("blur", onBlur)
    return () => {
      window.removeEventListener("keydown", onKeyDown, true)
      window.removeEventListener("keyup", onKeyUp, true)
      window.removeEventListener("blur", onBlur)
    }
  }, [settings, platform, active, mode, start, stop, cancel])

  return dictation
}
