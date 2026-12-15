import { Scan, Square } from "lucide-react"
import { useEffect, useState, type CSSProperties } from "react"
import { useTranslation } from "react-i18next"

import { OataraMark } from "@/components/oatara-mark"
import { api } from "@/lib/api"
import { listen } from "@/lib/events"
import type { RecordingStatus } from "@/lib/types"

import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip"
/**
 * Floating recording pill. Shown only while recording runs and the
 * main window lacks focus. Logo returns to the meeting, the bars
 * reveal Stop on hover, and the scan button snapshots the screen.
 */
export function RecordingPill() {
  const { t } = useTranslation()
  const [status, setStatus] = useState<RecordingStatus | null>(null)
  const [captureOn, setCaptureOn] = useState(false)
  const [panelOpen, setPanelOpen] = useState(false)
  const [orientation, setOrientation] = useState<"horizontal" | "vertical">(
    "vertical"
  )
  const [edge, setEdge] = useState<"top" | "bottom" | "side">("side")
  useEffect(() => {
    const unlisten = listen<{
      orientation: "horizontal" | "vertical"
      edge: string
    }>("pill:orientation", (event) => {
      setOrientation(event.payload.orientation)
      const next = event.payload.edge
      setEdge(next === "top" || next === "bottom" ? next : "side")
    })
    return () => {
      void unlisten.then((stop) => stop())
    }
  }, [])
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
    const timer = window.setInterval(poll, 200)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    void api
      .getSettings()
      .then((settings) => setCaptureOn(settings.captureSharedScreens ?? false))
      .catch(() => {})
    const unlistenSettings = listen<{ captureSharedScreens?: boolean }>(
      "settings:changed",
      (event) => setCaptureOn(event.payload.captureSharedScreens ?? false)
    )
    const unlistenPanel = listen<{ open: boolean }>("pill:panel", (event) =>
      setPanelOpen(event.payload.open)
    )
    return () => {
      void unlistenSettings.then((stop) => stop())
      void unlistenPanel.then((stop) => stop())
    }
  }, [])

  const levels = [
    status?.micLevel ?? 0,
    ((status?.micLevel ?? 0) + (status?.systemLevel ?? 0)) / 2,
    status?.systemLevel ?? 0,
  ]

  const togglePanel = () => {
    const next = !panelOpen
    setPanelOpen(next)
    void api.expandPill(next).catch(() => {})
  }

  const horizontal = orientation === "horizontal"
  const tooltipSide = horizontal ? (edge === "top" ? "bottom" : "top") : "left"
  return (
    <TooltipProvider delayDuration={300}>
      <div
        className={
          horizontal
            ? edge === "bottom"
              ? "flex h-screen w-screen items-end justify-end"
              : "flex h-screen w-screen items-start justify-end"
            : "flex h-screen w-screen items-stretch justify-end"
        }
        onDoubleClick={(event) => event.preventDefault()}
      >
        <div
          className={
            horizontal
              ? "flex h-12 cursor-grab flex-row items-center justify-center gap-1 rounded-full border border-white/10 bg-[#111110]/95 p-1 shadow-2xl backdrop-blur active:cursor-grabbing"
              : "flex h-full w-12 cursor-grab flex-col items-center justify-center gap-1 rounded-full border border-white/10 bg-[#111110]/95 p-1 shadow-2xl backdrop-blur active:cursor-grabbing"
          }
          style={{ "--wails-draggable": "drag" } as CSSProperties}
        >
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-label={t("pill.focusMeeting")}
                onClick={() => void api.focusMainWindow()}
                className="flex size-10 items-center justify-center rounded-full text-[#f5efe0] transition-colors hover:bg-white/10"
              >
                <OataraMark className="size-6" />
              </button>
            </TooltipTrigger>
            <TooltipContent side={tooltipSide}>
              {t("pill.focusMeeting")}
            </TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger asChild>
              <div className="group/wave relative flex size-10 items-center justify-center">
                <div className="flex items-center gap-[3px] transition-opacity group-hover/wave:opacity-0">
                  {levels.map((level, index) => (
                    <span
                      key={index}
                      className="w-[3px] rounded-full bg-[#8ee05f] transition-all duration-150"
                      style={{
                        height: `${4 + Math.min(1, Math.max(0, level)) * 18}px`,
                      }}
                    />
                  ))}
                </div>
                <button
                  type="button"
                  aria-label={t("pill.stopAndSave")}
                  onClick={() => void api.stopRecording().catch(() => {})}
                  className="absolute inset-0 flex items-center justify-center rounded-full opacity-0 transition-opacity group-hover/wave:opacity-100 hover:bg-white/10"
                >
                  <Square className="size-4 fill-red-500 text-red-500" />
                </button>
              </div>
            </TooltipTrigger>
            <TooltipContent side={tooltipSide}>
              {t("pill.stopAndSave")}
            </TooltipContent>
          </Tooltip>

          <div className="relative">
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-label={t("pill.snapshotsTitle")}
                  onClick={togglePanel}
                  className="flex size-10 items-center justify-center rounded-full transition-colors hover:bg-white/10"
                >
                  <Scan
                    className={
                      captureOn
                        ? "size-5 text-[#8ee05f]"
                        : "size-5 text-white/45"
                    }
                    strokeWidth={1.75}
                  />
                </button>
              </TooltipTrigger>
              <TooltipContent side={tooltipSide}>
                {t("pill.snapshotsTitle")}
              </TooltipContent>
            </Tooltip>
          </div>
        </div>
      </div>
    </TooltipProvider>
  )
}
