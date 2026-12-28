import { Image as ImageIcon } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"

import { api } from "@/lib/api"
import { listen } from "@/lib/events"
import { formatDate } from "@/lib/format"
import type { MeetingImage, RecordingStatus } from "@/lib/types"

/**
 * Snapshot panel window. Opens beside the recording pill when the user
 * clicks the scan button. Lists every captured screen newest first and
 * holds the turn auto-capture on or off control.
 */
export function SnapshotPanel() {
  const { t, i18n } = useTranslation()
  const contentRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const [status, setStatus] = useState<RecordingStatus | null>(null)
  const [captureOn, setCaptureOn] = useState(false)
  const [imageState, setImageState] = useState<{
    id: string
    images: MeetingImage[]
  }>({ id: "", images: [] })

  useEffect(() => {
    document.documentElement.dataset.window = "panel"
    return () => {
      document.documentElement.dataset.window = "main"
    }
  }, [])

  useEffect(() => {
    const poll = () => {
      void api
        .recordingStatus()
        .then(setStatus)
        .catch(() => {})
    }
    poll()
    const timer = window.setInterval(poll, 500)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    void api
      .getSettings()
      .then((settings) => setCaptureOn(settings.captureSharedScreens ?? false))
      .catch(() => {})
    const unlisten = listen<{ captureSharedScreens?: boolean }>(
      "settings:changed",
      (event) => setCaptureOn(event.payload.captureSharedScreens ?? false)
    )
    return () => {
      void unlisten.then((stop) => stop())
    }
  }, [])

  const meetingId = status?.meetingId ?? null

  useEffect(() => {
    if (!meetingId) {
      return
    }
    const load = () => {
      void api
        .listMeetingImages(meetingId)
        .then((next) => setImageState({ id: meetingId, images: next }))
        .catch(() => {})
    }
    load()
    const timer = window.setInterval(load, 3000)
    return () => window.clearInterval(timer)
  }, [meetingId])

  const images = imageState.id === meetingId ? imageState.images : []

  useEffect(() => {
    // Newest snapshot sits first; keep it in view whenever the list changes.
    listRef.current?.scrollTo({ top: 0 })
  }, [images.length, meetingId])

  const close = () => {
    void api.expandPill(false).catch(() => {})
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        close()
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])

  // The card paints the whole window. Report the content height so the
  // window hugs the card and no empty plate shows around it.
  useEffect(() => {
    const node = contentRef.current
    if (!node) {
      return
    }
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const height = Math.round(entry.contentRect.height) + 24
        void api.setPanelHeight(height).catch(() => {})
      }
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  const toggleCapture = async () => {
    try {
      await api.setCaptureScreens(!captureOn)
    } catch {
      // The panel stays put; the setting keeps its prior value.
    }
  }

  return (
    <div className="relative flex h-screen w-screen flex-col bg-[#161615] p-3 text-white">
      <button
        type="button"
        tabIndex={-1}
        aria-label={t("common.close")}
        className="absolute inset-0 cursor-default"
        onClick={close}
      />
      <div ref={contentRef} className="relative z-10 flex min-h-0 flex-col">
        <p className="text-xs font-medium">
          {captureOn ? t("pill.snapshotsTaking") : t("pill.snapshotsTitle")}
        </p>
        {images.length > 0 ? (
          <div
            ref={listRef}
            className="mt-2 max-h-52 space-y-2 overflow-y-auto overscroll-contain pr-1"
          >
            {[...images].reverse().map((image) => (
              <img
                key={image.id}
                src={`/note-assets/${image.file}`}
                alt={`${t("meeting.images")}: ${formatDate(image.capturedAt, i18n.language)}`}
                className="h-28 w-full rounded-lg object-cover"
              />
            ))}
          </div>
        ) : (
          <p className="mt-2 text-xs text-white/50">
            {t("pill.snapshotsEmpty")}
          </p>
        )}
        <div className="mt-2 flex items-center gap-1.5 text-xs text-white/70">
          <ImageIcon className="size-3.5" strokeWidth={1.75} />
          <span className="tabular-nums">{images.length}</span>
        </div>
        <button
          type="button"
          onClick={() => void toggleCapture()}
          className="mt-3 w-full rounded-full bg-white/10 py-2 text-xs font-medium transition-colors hover:bg-white/20"
        >
          {captureOn ? t("pill.turnOffCapture") : t("pill.turnOnCapture")}
        </button>
      </div>
    </div>
  )
}
