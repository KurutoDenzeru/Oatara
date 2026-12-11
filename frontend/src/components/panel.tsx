import {
  Loader2,
  Mic,
  Power,
  Search,
  Settings as SettingsIcon,
  Square,
  SquareArrowOutUpRight,
  Volume2,
} from "lucide-react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { listen } from "@/lib/events"
import { useTranslation } from "react-i18next"

import { MuesliMark } from "@/components/muesli-mark"
import { Button } from "@/components/ui/button"
import { Kbd } from "@/components/ui/kbd"
import { Switch } from "@/components/ui/switch"
import {
  MessageScroller,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "@/components/ui/message-scroller"
import { StreamedWords } from "@/components/ui/streamed-text"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { useQuery } from "@/hooks/use-query"
import { setUiLanguage } from "@/i18n"
import { api, events } from "@/lib/api"
import { formatRelativeDay, formatTimestamp } from "@/lib/format"
import { LiveWaveform } from "@/components/ui/live-waveform"
import { createFrameEmitter } from "@/lib/audio/frame-source"
import type { VisualFrame } from "@/lib/audio/types"
import { levelHistory, pushLevel } from "@/lib/level-history"
import type { LiveSegment, RecordingStatus, Settings } from "@/lib/types"

const IDLE: RecordingStatus = {
  active: false,
  meetingId: null,
  elapsedMs: 0,
  micLevel: 0,
  systemLevel: 0,
  micStarted: false,
  micOn: false,
  systemStarted: false,
  systemOn: false,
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
  const [searchOpen, setSearchOpen] = useState(false)
  const [query, setQuery] = useState("")
  const [micOn, setMicOn] = useState(true)
  const [systemOn, setSystemOn] = useState(true)
  const [live, setLive] = useState<LiveSegment[]>([])
  const panelRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const micVisual = useMemo(() => createFrameEmitter<VisualFrame>(), [])
  const systemVisual = useMemo(() => createFrameEmitter<VisualFrame>(), [])
  const micHistory = useRef(levelHistory())
  const systemHistory = useRef(levelHistory())
  const meetings = useQuery(() => api.listMeetings(""), [tick])
  const settings = useQuery(api.getSettings, [])
  const [sourcesFrom, setSourcesFrom] = useState(settings.data)
  if (settings.data !== sourcesFrom) {
    setSourcesFrom(settings.data)
    if (settings.data) {
      setMicOn(settings.data.recordMic)
      setSystemOn(settings.data.recordSystem)
    }
  }
  const microphones = useQuery(api.microphones, [])
  const platform = useQuery(api.platform, [])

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
      setSearchOpen(false)
      setQuery("")
      if (document.documentElement.dataset.motion !== "reduce") {
        panelRef.current?.animate(
          [
            { opacity: 0, transform: "translateY(6px) scale(0.985)" },
            { opacity: 1, transform: "translateY(0) scale(1)" },
          ],
          { duration: 180, easing: "cubic-bezier(0.2, 0.9, 0.25, 1)" }
        )
      }
    })
    // A recording running for an hour must not show a frozen clock.
    const timer = setInterval(refresh, 250)
    return () => {
      void unlisten.then((stop) => stop())
      clearInterval(timer)
    }
    // `settings.reload` is stable, so the listener is registered once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refresh])

  useEffect(() => {
    const unlisten = events.liveSegment((segment) => {
      setLive((current) => [...current.slice(-119), segment])
    })
    return () => {
      void unlisten.then((stop) => stop())
    }
  }, [])

  useEffect(() => {
    const unlisten = events.settingsChanged((payload) => {
      setMicOn(payload.recordMic)
      setSystemOn(payload.recordSystem)
    })
    return () => {
      void unlisten.then((stop) => stop())
    }
  }, [])

  useEffect(() => {
    if (!status.active) {
      return
    }
    pushLevel(micHistory.current, status.micLevel, micVisual, 1000)
    pushLevel(systemHistory.current, status.systemLevel, systemVisual, 1000)
  }, [micVisual, status, systemVisual])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault()
        setSearchOpen((value) => !value)
        return
      }
      if (event.key === "Escape") {
        void api.hidePanel()
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])

  useEffect(() => {
    if (searchOpen) {
      searchRef.current?.focus()
    }
  }, [searchOpen])

  const start = async () => {
    setBusy(true)
    try {
      await api.startRecording({
        mic: micOn,
        system: systemOn && systemAvailable,
      })
      // Stay open: the tray shows levels and the stop control.
      setLive([])
      refresh()
    } catch {
      // The main window surfaces the reason; the panel just closes.
      void api.hidePanel()
    } finally {
      setBusy(false)
    }
  }

  const stop = async () => {
    setBusy(true)
    try {
      await api.stopRecording()
      setLive([])
      refresh()
      setTick((value) => value + 1)
    } catch {
      // Same: the main window owns error reporting.
      void api.hidePanel()
    } finally {
      setBusy(false)
    }
  }

  const open = (command: string) => {
    void api.panelCommand(command)
    void api.hidePanel()
  }

  const quit = () => {
    void api.panelCommand("quit")
  }

  const persistSources = (patch: Partial<Settings>) => {
    if (!settings.data) {
      return
    }
    void api.saveSettings({ ...settings.data, ...patch }).then(
      () => settings.reload(),
      () => {}
    )
  }

  const toggleSources = (mic: boolean, system: boolean) => {
    persistSources({ recordMic: mic, recordSystem: system })
    void api.setRecordingSources(mic, system).catch(() => refresh())
  }

  const saveMicDevice = (value: string) => {
    if (!settings.data) {
      return
    }
    void api
      .saveSettings({
        ...settings.data,
        micDevice: value === "default" ? null : value,
      })
      .then(
        () => settings.reload(),
        () => {}
      )
  }

  const recent = (meetings.data ?? []).slice(0, 5)
  const trimmed = query.trim().toLowerCase()
  const results = trimmed
    ? (meetings.data ?? []).filter((meeting) =>
        meeting.title.toLowerCase().includes(trimmed)
      )
    : (meetings.data ?? [])
  const list = searchOpen ? results : recent
  const latest = live[live.length - 1]
  const systemAvailable =
    platform.data === undefined ||
    platform.data === "macos" ||
    platform.data === "windows" ||
    platform.data === "linux"
  const micDeviceValue =
    settings.data?.micDevice &&
    (microphones.data ?? []).includes(settings.data.micDevice)
      ? settings.data.micDevice
      : "default"

  return (
    <div
      ref={panelRef}
      className="relative flex h-svh w-full origin-top flex-col"
    >
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border-2 border-border bg-background text-foreground">
        <header
          data-wails-drag-region
          className="flex items-center gap-2.5 px-4 pt-3.5 pb-2.5"
        >
          <MuesliMark className="mt-0.5 size-5 shrink-0" />
          <span className="font-serif text-lg leading-none">
            {t("app.name")}
          </span>
          <span className="ml-auto flex items-center gap-1.5 text-2xs text-muted-foreground">
            <span
              aria-hidden
              className={
                status.active
                  ? "size-1.5 animate-pulse rounded-full bg-recording"
                  : "size-1.5 rounded-full bg-primary"
              }
            />
            {status.active ? t("panel.recording") : t("panel.ready")}
          </span>
        </header>

        {status.active ? (
          <div className="px-4 pt-1 pb-3">
            <div className="flex items-end justify-between gap-3">
              <span className="font-mono text-4xl leading-none tabular-nums">
                {formatTimestamp(status.elapsedMs)}
              </span>
              <span className="flex items-center gap-1.5 text-2xs text-muted-foreground">
                <Mic className="size-3" strokeWidth={1.75} />
                {t("panel.micLevel")} {Math.round(status.micLevel * 100)}%
              </span>
            </div>
            <div className="mt-3 grid gap-3">
              <div>
                <div className="flex items-center justify-between pb-1">
                  <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <Mic className="size-3.5" strokeWidth={1.75} />
                    {t("record.mic")}
                  </p>
                  <Switch
                    checked={status.micOn}
                    disabled={!status.micStarted}
                    onCheckedChange={(value) =>
                      toggleSources(value, status.systemOn)
                    }
                    aria-label={t("record.mic")}
                  />
                </div>
                <LiveWaveform
                  aria-label={t("record.mic")}
                  className="h-16 w-full"
                  mode="scrolling"
                  source={micVisual}
                />
              </div>
              <div>
                <div className="flex items-center justify-between pb-1">
                  <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <Volume2 className="size-3.5" strokeWidth={1.75} />
                    {t("record.system")}
                  </p>
                  <Switch
                    checked={status.systemOn}
                    disabled={!status.systemStarted}
                    onCheckedChange={(value) =>
                      toggleSources(status.micOn, value)
                    }
                    aria-label={t("record.system")}
                  />
                </div>
                <LiveWaveform
                  aria-label={t("record.system")}
                  className="h-16 w-full"
                  mode="scrolling"
                  source={systemVisual}
                />
              </div>
            </div>
            <Button
              variant="destructive"
              className="mt-3.5 h-10 w-full shadow-lg"
              disabled={busy}
              onClick={() => void stop()}
            >
              <Square className="size-3.5" strokeWidth={2.5} />
              {busy ? t("record.saving") : t("record.stop")}
              <Kbd className="ml-auto">⌘.</Kbd>
            </Button>
          </div>
        ) : (
          <div className="px-4 pt-1 pb-2">
            <Button
              className="mt-3 h-10 w-full justify-between rounded-lg text-[13px]"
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
            <div className="mt-3 space-y-2.5">
              <div className="flex items-center gap-2.5">
                <Mic
                  className="size-4 text-muted-foreground"
                  strokeWidth={1.75}
                />
                <span className="text-[13px]">{t("record.mic")}</span>
                <Switch
                  className="ml-auto"
                  checked={micOn}
                  onCheckedChange={(value) => {
                    setMicOn(value)
                    persistSources({ recordMic: value })
                  }}
                  aria-label={t("record.mic")}
                />
              </div>
              {micOn ? (
                <Select value={micDeviceValue} onValueChange={saveMicDevice}>
                  <SelectTrigger
                    aria-label={t("record.input")}
                    className="h-8 w-full text-[13px]"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="default">
                      {t("record.systemDefault")}
                    </SelectItem>
                    {(microphones.data ?? []).map((name) => (
                      <SelectItem key={name} value={name}>
                        {name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : null}
              <div className="flex items-center gap-2.5">
                <Volume2
                  className="size-4 text-muted-foreground"
                  strokeWidth={1.75}
                />
                <span className="text-[13px]">{t("record.system")}</span>
                <Switch
                  className="ml-auto"
                  checked={systemOn && systemAvailable}
                  onCheckedChange={(value) => {
                    setSystemOn(value)
                    persistSources({ recordSystem: value })
                  }}
                  disabled={!systemAvailable}
                  aria-label={t("record.system")}
                />
              </div>
            </div>
          </div>
        )}

        {searchOpen ? (
          <nav className="px-3 pt-2">
            <div className="flex items-center gap-2.5 rounded-md bg-muted px-2.5 py-1.5">
              <Search
                className="size-4 shrink-0 text-muted-foreground"
                strokeWidth={1.75}
              />
              <input
                ref={searchRef}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && results[0]) {
                    open(`open:${results[0].id}`)
                  }
                  if (event.key === "Escape") {
                    event.stopPropagation()
                    setSearchOpen(false)
                    setQuery("")
                  }
                  if (event.key === "Backspace" && query === "") {
                    setSearchOpen(false)
                  }
                }}
                placeholder={t("palette.open")}
                aria-label={t("palette.open")}
                className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
              />
              <Kbd>esc</Kbd>
            </div>
          </nav>
        ) : null}

        {status.active && !searchOpen ? (
          <MessageScrollerProvider
            autoScroll
            defaultScrollPosition="last-anchor"
          >
            <MessageScroller className="min-h-0 flex-1">
              <MessageScrollerViewport>
                <MessageScrollerContent className="gap-3 px-3 pt-3 pb-2">
                  <p className="px-1 text-xs text-muted-foreground">
                    {t("record.live")}
                  </p>
                  {latest ? (
                    <MessageScrollerItem
                      key={latest.startMs}
                      messageId={String(latest.startMs)}
                      scrollAnchor
                    >
                      <p className="font-mono text-2xs text-muted-foreground tabular-nums">
                        {formatTimestamp(latest.startMs)}
                      </p>
                      <p className="shimmer text-[13px] leading-relaxed">
                        <StreamedWords text={latest.text} />
                      </p>
                    </MessageScrollerItem>
                  ) : (
                    <p className="px-1 text-xs text-muted-foreground/80">
                      {t("record.liveHint")}
                    </p>
                  )}
                </MessageScrollerContent>
              </MessageScrollerViewport>
            </MessageScroller>
          </MessageScrollerProvider>
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto px-3 pt-3 pb-2">
            <p className="px-1 pb-1 text-xs text-muted-foreground">
              {searchOpen ? t("palette.meetings") : t("panel.recent")}
            </p>
            {list.length === 0 ? (
              <p className="px-1 pt-1 pb-4 text-xs text-muted-foreground/80">
                {searchOpen ? t("palette.empty") : t("panel.empty")}
              </p>
            ) : null}
            <ul className="flex flex-col">
              {list.map((meeting) => (
                <li key={meeting.id}>
                  <button
                    type="button"
                    onClick={() => open(`open:${meeting.id}`)}
                    className="group flex w-full items-baseline gap-2 rounded-lg px-2 py-2 text-left transition-colors hover:bg-muted"
                  >
                    <span className="min-w-0 flex-1 truncate text-[13px] transition-transform duration-300 group-hover:translate-x-0.5">
                      {meeting.title}
                    </span>
                    <span className="shrink-0 text-2xs text-muted-foreground">
                      {formatRelativeDay(meeting.startedAt, i18n.language)}
                    </span>
                    <span className="shrink-0 font-mono text-2xs text-muted-foreground tabular-nums">
                      {formatTimestamp(meeting.durationMs)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}

        <footer className="flex items-center justify-between border-t-2 border-border bg-muted/40 px-3 py-2">
          <div className="flex items-center gap-1">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="sm"
                  className={searchOpen ? "bg-accent px-2" : "px-2"}
                  aria-label={t("palette.open")}
                  onClick={() => setSearchOpen((value) => !value)}
                >
                  <Search className="size-4" strokeWidth={1.75} />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="top" sideOffset={6} collisionPadding={8}>
                {t("palette.open")}
              </TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="sm"
                  className="px-2"
                  aria-label={t("nav.settings")}
                  onClick={() => open("settings")}
                >
                  <SettingsIcon className="size-4" strokeWidth={1.75} />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="top" sideOffset={6} collisionPadding={8}>
                {t("nav.settings")}
              </TooltipContent>
            </Tooltip>
          </div>
          <div className="flex items-center gap-1">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="sm"
                  className="px-2"
                  aria-label={t("panel.openApp")}
                  onClick={() => open("open-app")}
                >
                  <SquareArrowOutUpRight
                    className="size-4"
                    strokeWidth={1.75}
                  />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="top" sideOffset={6} collisionPadding={8}>
                {t("panel.openApp")}
              </TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="sm"
                  className="px-2"
                  aria-label={t("panel.quit")}
                  onClick={quit}
                >
                  <Power className="size-4" strokeWidth={1.75} />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="top" sideOffset={6} collisionPadding={8}>
                {t("panel.quit")}
              </TooltipContent>
            </Tooltip>
          </div>
        </footer>
      </div>
    </div>
  )
}
