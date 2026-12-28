import { Loader2, Mic, Square, X } from "lucide-react"
import { useEffect, useState } from "react"

import { useDictationState } from "@/hooks/use-dictation"

/** Floating status panel for system-wide dictation. */
export function DictationPill() {
  const dictation = useDictationState()
  const event = dictation.lastEvent
  const listening = dictation.active
  const text = dictation.partial || event?.text || ""
  const warning = dictation.warning || event?.warning || ""
  const [busy, setBusy] = useState<"stop" | "cancel" | null>(null)

  const finish = async (action: "stop" | "cancel") => {
    setBusy(action)
    try {
      if (action === "stop") {
        await dictation.stop()
      } else {
        await dictation.cancel()
      }
    } finally {
      setBusy(null)
    }
  }

  useEffect(() => {
    document.documentElement.dataset.window = "dictation"
    return () => {
      document.documentElement.dataset.window = "main"
    }
  }, [])

  let status = listening ? "Listening" : "Dictation"
  if (!listening) {
    if (event?.state === "stopped") {
      if (event.output === "note") {
        status = "Saved to Notes"
      } else if (event.clipboardOnly) {
        status = "Copied to clipboard. Press paste to insert."
      } else if (event.inserted) {
        status = "Inserted"
      } else {
        status = event.error || "Done"
      }
      if (event.hints?.length) {
        status = `${status} · Corrected ${event.hints.length}`
      }
    } else if (event?.state === "error") {
      status = event.error || "Dictation failed"
      if (event.recovered) {
        status = `${status}. Recording saved in Settings.`
      }
    } else if (dictation.error) {
      status = dictation.error
    }
  } else if (event?.state === "starting") {
    status = warning || "Starting"
  } else if (warning) {
    status = warning
  }

  const level = Math.max(0, Math.min(1, dictation.level * 8))
  const bars = [0.55, 0.9, 1, 0.75, 0.45]

  return (
    <div
      className="flex h-screen w-screen items-center gap-3 rounded-[22px] border border-white/10 bg-[#161615]/95 px-4 text-white shadow-xl"
      onDoubleClick={(e) => e.preventDefault()}
    >
      <div className="flex size-10 shrink-0 items-center justify-center rounded-full bg-white/10">
        <Mic className="size-4" strokeWidth={1.75} />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-medium tracking-wide text-white/55 uppercase">
            Dictation
          </span>
          {listening ? (
            <span className="flex h-3 items-end gap-0.5" aria-hidden>
              {bars.map((scale, index) => (
                <span
                  key={index}
                  className="w-0.5 rounded-full bg-white/70"
                  style={{
                    height: `${Math.max(3, Math.round(14 * scale * level))}px`,
                  }}
                />
              ))}
            </span>
          ) : null}
        </div>
        <p className="truncate text-sm font-medium">{text || status}</p>
        {text && status !== "Listening" ? (
          <p className="truncate text-[11px] text-white/50">{status}</p>
        ) : null}
      </div>
      {listening ? (
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            aria-label="Stop dictation"
            title="Stop and insert"
            disabled={busy !== null}
            onClick={() => void finish("stop")}
            className="flex size-7 items-center justify-center rounded-full bg-white/10 text-white/80 transition-colors hover:bg-white/20 hover:text-white disabled:opacity-50"
          >
            {busy === "stop" ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <Square className="size-3" fill="currentColor" />
            )}
          </button>
          <button
            type="button"
            aria-label="Cancel dictation"
            title="Discard recording"
            disabled={busy !== null}
            onClick={() => void finish("cancel")}
            className="flex size-7 items-center justify-center rounded-full bg-white/10 text-white/80 transition-colors hover:bg-white/20 hover:text-white disabled:opacity-50"
          >
            {busy === "cancel" ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <X className="size-3.5" />
            )}
          </button>
        </div>
      ) : null}
    </div>
  )
}
