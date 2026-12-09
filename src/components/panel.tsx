import { Loader2, Mic, Search, Settings as SettingsIcon } from "lucide-react"
import {
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import { listen } from "@tauri-apps/api/event"
import { useTranslation } from "react-i18next"

import { MuesliMark } from "@/components/muesli-mark"
import { Button } from "@/components/ui/button"
import { Kbd } from "@/components/ui/kbd"
import { useQuery } from "@/hooks/use-query"
import { setUiLanguage } from "@/i18n"
import { api } from "@/lib/api"
import { formatRelativeDay, formatTimestamp } from "@/lib/format"
import { LiveWaveform } from "@/components/ui/live-waveform"
import { createFrameEmitter } from "@/lib/audio/frame-source"
import type { VisualFrame } from "@/lib/audio/types"
import { levelHistory, pushLevel } from "@/lib/level-history"
import type { RecordingStatus } from "@/lib/types"

const IDLE: RecordingStatus = {
  active: false,
  meetingId: null,
  elapsedMs: 0,
  micLevel: 0,
  systemLevel: 0,
}

/**
 * The tray popover. A native menu cannot show a live timer or recent meetings,
 * so this small window carries the same actions with the state a menu lacks.
 *
 * It owns no routing: every row fires a `panel:` command, the main window
 * performs it, and the panel hides so the app comes forward.
 */
export function Panel() {
  const { t, i18n } = useTranslation()
  const [status, setStatus] = useState<RecordingStatus>(IDLE)
  const [busy, setBusy] = useState(false)
  const [tick, setTick] = useState(0)
  const micVisual = useMemo(() => createFrameEmitter<VisualFrame>(), [])
  const systemVisual = useMemo(() => createFrameEmitter<VisualFrame>(), [])
  const micHistory = useRef(levelHistory())
  const systemHistory = useRef(levelHistory())
  const meetings = useQuery(() => api.listMeetings(""), [tick])
  const settings = useQuery(api.getSettings, [])

  // Match the app window: accent, text scale, contrast, and dyslexia font are
  // all read from the same root attributes the main window sets.
  useEffect(() => {
    const data = settings.data
    if (!data) {
      return
    }
    const root = document.documentElement
    root.dataset.accent = data.accent
    root.dataset.fontSize = data.fontSize
    root.dataset.dyslexic = data.dyslexicFont ? "on" : "off"
    root.dataset.contrast = data.highContrast ? "high" : "normal"
    root.dataset.motion = data.reduceMotion ? "reduce" : "full"
    setUiLanguage(data.uiLanguage)
  }, [settings.data])

  const refresh = useCallback(() => {
    api.recordingStatus().then(setStatus, () => {})
  }, [])

  useEffect(() => {
    refresh()
    const unlisten = listen("panel:opened", () => {
      refresh()
      settings.reload()
      setTick((value) => value + 1)
    })
    // A recording running for an hour must not show a frozen clock.
    const timer = setInterval(refresh, 1000)
    return () => {
      void unlisten.then((stop) => stop())
      clearInterval(timer)
    }
    // `settings.reload` is stable, so the listener is registered once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refresh])

  useEffect(() => {
    if (!status.active) {
      return
    }
    pushLevel(micHistory.current, status.micLevel, micVisual, 1000)
    pushLevel(systemHistory.current, status.systemLevel, systemVisual, 1000)
  }, [micVisual, status, systemVisual])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        void api.hidePanel()
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])

  const start = async () => {
    setBusy(true)
    try {
      await api.startRecording({})
    } catch {
      // The main window surfaces the reason; the panel just closes.
    } finally {
      setBusy(false)
      void api.hidePanel()
    }
  }

  const stop = async () => {
    setBusy(true)
    try {
      await api.stopRecording()
    } catch {
      // Same: the main window owns error reporting.
    } finally {
      setBusy(false)
      void api.hidePanel()
    }
  }

  const open = (command: string) => {
    void api.panelCommand(command)
    void api.hidePanel()
  }

  const recent = (meetings.data ?? []).slice(0, 5)

  return (
    <div className="flex h-svh w-full flex-col overflow-hidden rounded-2xl border border-border/70 bg-background text-foreground">
      <header
        data-tauri-drag-region
        className="flex items-center gap-2.5 px-4 pt-3.5 pb-3"
      >
        <MuesliMark className="size-6" />
        <span className="font-serif text-lg leading-none">{t("app.name")}</span>
        <span className="ml-auto text-2xs text-muted-foreground">
          {status.active ? t("panel.recording") : t("panel.ready")}
        </span>
      </header>

      {status.active ? (
        <div className="mx-3 mb-3 rounded-xl border border-recording/30 bg-recording/8 px-3 py-3">
          <div className="flex items-baseline gap-2">
            <span
              aria-hidden
              className="size-1.5 shrink-0 translate-y-[-2px] rounded-full bg-recording"
            />
            <span className="font-mono text-xl leading-none tabular-nums">
              {formatTimestamp(status.elapsedMs)}
            </span>
            <span className="ml-auto text-2xs text-muted-foreground">
              {t("panel.micLevel")} {Math.round(status.micLevel * 100)}%
            </span>
          </div>
          <div className="mt-3 space-y-2.5">
            <div>
              <p className="pb-1 text-2xs text-muted-foreground">
                {t("record.mic")}
              </p>
              <LiveWaveform
                aria-label={t("record.mic")}
                className="h-8 w-full"
                mode="scrolling"
                source={micVisual}
              />
            </div>
            <div>
              <p className="pb-1 text-2xs text-muted-foreground">
                {t("record.system")}
              </p>
              <LiveWaveform
                aria-label={t("record.system")}
                className="h-8 w-full"
                mode="scrolling"
                source={systemVisual}
              />
            </div>
          </div>
          <Button
            variant="outline"
            size="sm"
            className="mt-2.5 w-full"
            disabled={busy}
            onClick={() => void stop()}
          >
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : null}
            {t("record.stop")}
            <Kbd className="ml-auto">⌘.</Kbd>
          </Button>
        </div>
      ) : (
        <div className="px-3 pb-3">
          <Button
            className="w-full justify-between"
            disabled={busy}
            onClick={() => void start()}
          >
            <span className="flex items-center gap-2">
              {busy ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Mic className="size-4" strokeWidth={1.75} />
              )}
              {t("nav.newRecording")}
            </span>
            <Kbd className="border-primary-foreground/25 bg-primary-foreground/15 text-primary-foreground">
              ⌘N
            </Kbd>
          </Button>
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto px-3">
        <p className="px-1 pb-1.5 text-2xs text-muted-foreground">
          {t("panel.recent")}
        </p>
        {recent.length === 0 ? (
          <p className="px-1 pb-4 text-xs text-muted-foreground/80">
            {t("panel.empty")}
          </p>
        ) : null}
        <ul className="flex flex-col">
          {recent.map((meeting) => (
            <li key={meeting.id}>
              <button
                type="button"
                onClick={() => open(`open:${meeting.id}`)}
                className="group flex w-full flex-col gap-0.5 rounded-lg px-1.5 py-2 text-left transition-colors hover:bg-muted"
              >
                <span className="truncate text-sm leading-tight transition-transform duration-500 ease-out group-hover:translate-x-0.5">
                  {meeting.title}
                </span>
                <span className="truncate text-2xs text-muted-foreground">
                  {formatRelativeDay(meeting.startedAt, i18n.language)} ·{" "}
                  {formatTimestamp(meeting.durationMs)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>

      <footer className="flex items-center gap-1 border-t border-border/60 px-2 py-1.5">
        <PanelAction
          icon={<Search className="size-3.5" strokeWidth={1.75} />}
          label={t("palette.open")}
          kbd="⌘K"
          onClick={() => open("palette")}
        />
        <PanelAction
          icon={<SettingsIcon className="size-3.5" strokeWidth={1.75} />}
          label={t("nav.settings")}
          kbd="⌘,"
          onClick={() => open("settings")}
        />
        <PanelAction
          label={t("panel.openApp")}
          className="ml-auto"
          onClick={() => open("open-app")}
        />
      </footer>
    </div>
  )
}

function PanelAction({
  icon,
  label,
  kbd,
  onClick,
  className,
}: {
  icon?: ReactNode
  label: string
  kbd?: string
  onClick: () => void
  className?: string
}) {
  return (
    <Button variant="ghost" size="sm" className={className} onClick={onClick}>
      {icon}
      <span className="text-xs">{label}</span>
      {kbd ? <Kbd className="ml-0.5">{kbd}</Kbd> : null}
    </Button>
  )
}
