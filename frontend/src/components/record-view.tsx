import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import {
  CalendarDays,
  Mic,
  MoreHorizontal,
  Pencil,
  Plus,
  Radio,
  ShieldAlert,
  Square,
  Trash2,
} from "lucide-react"
import { toast } from "sonner"
import { useTranslation } from "react-i18next"

import { MeetingAppMark } from "@/components/brand-icon"
import { MetaDot } from "@/components/page-header"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldLabel } from "@/components/ui/field"
import { Label } from "@/components/ui/label"
import { Input } from "@/components/ui/input"
import { LiveWaveform } from "@/components/ui/live-waveform"
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion"
import { ModelPanel } from "@/components/model-panel"
import { createFrameEmitter, type FrameEmitter } from "@/lib/audio/frame-source"
import type { VisualFrame } from "@/lib/audio/types"
import { levelHistory, pushLevel } from "@/lib/level-history"
import {
  activeCustomProvider,
  applyProviderSelection,
  visibleAgents,
} from "@/lib/ai"
import { RichNoteEditor } from "@/components/rich-note-editor"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { useQuery } from "@/hooks/use-query"
import type { RecordingController } from "@/hooks/use-recording"
import { api, events } from "@/lib/api"
import { cn } from "@/lib/utils"
import {
  dayBucket,
  formatClock,
  formatLongDuration,
  formatTimestamp,
} from "@/lib/format"
import type {
  CalendarEvent,
  DetectedMeeting,
  Family,
  LiveSegment,
  MeetingListItem,
  Settings,
} from "@/lib/types"

interface RecordViewProps {
  settings: Settings
  recording: RecordingController
  onSaved: (meetingId: string) => void
  onSettings: (next: Settings) => Promise<Settings>
  onOpenMeeting: (meetingId: string) => void
  onOpenModels?: () => void
  onOpenAi?: () => void
  onMeetings: () => void
  /** Bumped by the menu or a shortcut to focus the title field. */
  focusSignal?: number
}

// The month grid is 77 kB of date picker. It loads only when a calendar event
// puts the Upcoming card on screen.
const MonthCalendar = lazy(() =>
  import("@/components/ui/calendar").then((module) => ({
    default: module.Calendar,
  }))
)

export function RecordView({
  settings,
  recording,
  onSaved,
  onSettings,
  onOpenMeeting,
  onMeetings,
  onOpenModels,
  onOpenAi,
  focusSignal = 0,
}: RecordViewProps) {
  const { t, i18n } = useTranslation()
  const permissions = useQuery(api.permissions, [])
  const platform = useQuery(api.platform, [])
  // Every desktop has a backend: ScreenCaptureKit, the Windows session
  // loopback, and the PulseAudio monitor source on Linux.
  const systemAudioAvailable =
    platform.data === undefined ||
    platform.data === "macos" ||
    platform.data === "windows" ||
    platform.data === "linux"
  const microphones = useQuery(api.microphones, [])
  const calendar = useQuery(api.calendarStatus, [])
  const recent = useQuery(() => api.listMeetings(""), [])
  const stats = useQuery(api.stats, [recent.data])
  const models = useQuery(api.models, [])
  const [title, setTitle] = useState("")
  const [mic, setMic] = useState(settings.recordMic)
  const [system, setSystem] = useState(settings.recordSystem)
  const [consentOpen, setConsentOpen] = useState(false)
  const [detected, setDetected] = useState<DetectedMeeting | null>(null)
  const [pending, setPending] = useState<{
    id: string
    warnings: string[]
  } | null>(null)
  const [permissionBusy, setPermissionBusy] = useState(false)
  const [upcoming, setUpcoming] = useState<CalendarEvent[]>([])
  const [eventDialogOpen, setEventDialogOpen] = useState(false)
  const [editing, setEditing] = useState<CalendarEvent | null>(null)
  const [pendingTitle, setPendingTitle] = useState<string | null>(null)
  const [live, setLive] = useState<LiveSegment[]>([])
  const [notes, setNotes] = useState("")
  const titleRef = useRef<HTMLInputElement>(null)
  const liveRef = useRef<HTMLDivElement>(null)
  const rootRef = useRef<HTMLDivElement>(null)

  const active = recording.status.active
  const meetingId = recording.status.meetingId
  // Read the clock once per mount; a render must not depend on the time.
  const [now] = useState(() => new Date())

  // Off macOS the system-audio backend does not exist, so the switch is off and
  // the Screen Recording banner must not paint there.
  const systemActive = system && systemAudioAvailable
  const deleteEvent = useCallback(
    async (event: CalendarEvent) => {
      try {
        await api.deleteCalendarEvent(event.id)
        setUpcoming((list) => list.filter((entry) => entry.id !== event.id))
        toast.success(t("record.eventDeleted"))
      } catch (failure) {
        toast.error(t("record.eventDeleteFailed"), {
          description: String(failure),
        })
      }
    },
    [t]
  )

  const noSource = !mic && !systemActive
  // Screen Recording is a macOS gate. Off macOS the check reads false, so the
  // banner must not paint there or it would offer a setting that does not exist.
  const screenBlocked =
    platform.data === "macos" &&
    systemActive &&
    permissions.data?.screenRecording === false
  const micMissing = permissions.data?.microphoneDevice === false
  const hour = now.getHours()
  const greeting = t(
    hour < 12
      ? "record.greetingMorning"
      : hour < 18
        ? "record.greetingAfternoon"
        : "record.greetingEvening"
  )
  const today = new Intl.DateTimeFormat(i18n.language, {
    weekday: "long",
    month: "long",
    day: "numeric",
  }).format(now)
  const recentGroups: {
    key: "today" | "yesterday" | "earlier"
    items: MeetingListItem[]
  }[] = []
  for (const entry of (recent.data ?? []).slice(0, 6)) {
    const key = dayBucket(entry.startedAt)
    const bucket = recentGroups.find((group) => group.key === key)
    if (bucket) {
      bucket.items.push(entry)
    } else {
      recentGroups.push({ key, items: [entry] })
    }
  }

  // Upcoming events come from the calendar once the user connected it. They are
  // a shortcut into the title field, never an automatic recording.
  useEffect(() => {
    if (
      active ||
      !settings.calendarEnabled ||
      calendar.data?.state !== "granted"
    ) {
      return undefined
    }
    let alive = true
    const load = async () => {
      try {
        const next = await api.upcomingEvents(4)
        if (alive) {
          setUpcoming(next)
        }
      } catch {
        // The calendar is optional; the record view works without it.
      }
    }
    void load()
    const timer = setInterval(load, 60_000)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [active, calendar.data?.state, settings.calendarEnabled])

  useEffect(() => {
    if (!meetingId) {
      return undefined
    }
    const unlisten = events.liveSegment((payload) => {
      if (payload.meetingId !== meetingId) {
        return
      }
      setLive((current) => [...current.slice(-119), payload])
    })
    return () => {
      void unlisten.then((stop) => stop())
    }
  }, [meetingId])

  useEffect(() => {
    const node = liveRef.current
    if (!node || live.length === 0) {
      return
    }
    const nearBottom =
      node.scrollHeight - node.scrollTop - node.clientHeight < 80
    if (nearBottom) {
      node.scrollTop = node.scrollHeight
    }
  }, [live.length])

  // Landing on a running recording must start at the timer, not wherever
  // scroll anchoring left the page.
  useEffect(() => {
    if (!active) {
      return
    }
    let node: HTMLElement | null = rootRef.current
    while (node) {
      const overflowY = window.getComputedStyle(node).overflowY
      if (
        (overflowY === "auto" || overflowY === "scroll") &&
        node.scrollHeight > node.clientHeight
      ) {
        node.scrollTo?.({ top: 0 })
        break
      }
      node = node.parentElement
    }
  }, [active])

  useEffect(() => {
    if (!meetingId) {
      return undefined
    }
    const timer = setTimeout(() => {
      void api.setMeetingNotes(meetingId, notes).catch(() => {})
    }, 900)
    return () => clearTimeout(timer)
  }, [meetingId, notes])

  useEffect(() => {
    if (focusSignal > 0) {
      titleRef.current?.focus()
    }
  }, [focusSignal])

  useEffect(() => {
    if (active) {
      return
    }
    let alive = true
    let timer: ReturnType<typeof setTimeout>
    const check = async () => {
      try {
        const found = await api.detectMeeting()
        if (alive) {
          setDetected(found)
        }
      } catch {
        // Detection is optional; recording works without it.
      }
      if (alive) {
        timer = setTimeout(check, 5000)
      }
    }
    void check()
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [active])

  const begin = useCallback(
    async (titleOverride?: string) => {
      const started = await recording.start({
        title: (titleOverride ?? title).trim() || null,
        mic,
        system: systemActive,
        app: detected?.app ?? null,
      })
      if (started) {
        setTitle("")
        setLive([])
        setNotes("")
      }
    },
    [detected?.app, mic, recording, systemActive, title]
  )

  const startEvent = useCallback(
    async (event: CalendarEvent) => {
      if (!settings.consentSeen) {
        setPendingTitle(event.title)
        setConsentOpen(true)
        return
      }
      await begin(event.title)
    },
    [begin, settings.consentSeen]
  )

  const handleStart = useCallback(async () => {
    if (!settings.consentSeen) {
      setConsentOpen(true)
      return
    }
    await begin()
  }, [begin, settings.consentSeen])

  const handleConsent = useCallback(async () => {
    setConsentOpen(false)
    const titleToUse = pendingTitle
    setPendingTitle(null)
    await onSettings({ ...settings, consentSeen: true })
    await begin(titleToUse ?? undefined)
  }, [begin, onSettings, pendingTitle, settings])

  const handleStop = useCallback(async () => {
    const result = await recording.stop()
    if (!result) {
      return
    }
    try {
      await api.setMeetingNotes(result.meeting.id, notes)
    } catch {
      // The transcript and the audio still save; the notes are a bonus.
    }
    if (result.warnings.length > 0) {
      setPending({ id: result.meeting.id, warnings: result.warnings })
      return
    }
    onSaved(result.meeting.id)
  }, [notes, onSaved, recording])

  const installedFamilies = (models.data ?? []).filter(
    (model) => model.installed
  )
  const aiEnabled =
    settings.aiModel.trim() !== "" ||
    visibleAgents(settings.enabledAgents).length > 0 ||
    (activeCustomProvider(settings)?.apiKey.trim() ?? "") !== "" ||
    settings.aiApiKey.trim() !== ""
  const micVisual = useMemo(() => createFrameEmitter<VisualFrame>(), [])
  const systemVisual = useMemo(() => createFrameEmitter<VisualFrame>(), [])
  const micHistory = useRef(levelHistory())
  const systemHistory = useRef(levelHistory())

  useEffect(() => {
    if (!active) {
      return
    }
    pushLevel(micHistory.current, recording.status.micLevel, micVisual, 800)
    pushLevel(
      systemHistory.current,
      recording.status.systemLevel,
      systemVisual,
      800
    )
  }, [
    active,
    micVisual,
    recording.status.micLevel,
    recording.status.systemLevel,
    systemVisual,
  ])

  return (
    <div
      ref={rootRef}
      className="animate-rise mx-auto flex w-full max-w-5xl flex-col gap-2 px-6 pt-3 pb-28"
    >
      <header className="space-y-3">
        <p className="text-2xs text-muted-foreground">{today}</p>
        <h1 className="max-w-4xl font-serif text-[clamp(2.6rem,4.2vw,3.9rem)] leading-[0.98] tracking-[-0.02em]">
          {greeting}
        </h1>
        <p className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
          <span>{t("record.subtitle")}</span>
          {stats.data ? (
            <>
              <MetaDot />
              <span className="font-mono text-xs tabular-nums">
                {t("record.statsLine", {
                  count: stats.data.meetings,
                  duration: formatLongDuration(stats.data.totalMs),
                })}
              </span>
            </>
          ) : null}
        </p>
      </header>

      {detected && !active ? (
        <div className="flex flex-wrap items-center justify-between gap-3 border-y border-border/70 py-3">
          <div className="flex min-w-0 items-center gap-3">
            <MeetingAppMark
              app={detected.app}
              className="size-4 text-primary"
            />
            <div className="min-w-0">
              <p className="text-sm font-medium">
                {t("record.detected", { app: detected.app })}
              </p>
              <p className="truncate text-xs text-muted-foreground">
                {detected.window}
              </p>
            </div>
          </div>
          <span className="text-xs text-muted-foreground">
            {t("record.detectedHint")}
          </span>
        </div>
      ) : null}

      {recording.error ? (
        <Alert variant="destructive">
          <ShieldAlert />
          <AlertTitle>{t("status.failed")}</AlertTitle>
          <AlertDescription>{recording.error}</AlertDescription>
        </Alert>
      ) : null}

      {pending ? (
        <Alert>
          <ShieldAlert />
          <AlertTitle>{t("record.saved")}</AlertTitle>
          <AlertDescription className="space-y-2">
            <ul className="list-disc space-y-1 ps-4 text-xs">
              {pending.warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
            <Button
              size="sm"
              variant="outline"
              onClick={() => onSaved(pending.id)}
            >
              {t("meetings.open")}
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      {screenBlocked ? (
        <div className="space-y-3 rounded-xl border border-warning/40 bg-warning/5 p-4">
          <div className="flex items-center gap-2">
            <ShieldAlert className="size-4 text-warning" strokeWidth={1.75} />
            <p className="text-sm font-medium">{t("record.permissionTitle")}</p>
          </div>
          <p className="text-sm text-muted-foreground">
            {t("record.permissionScreen")}
          </p>
          <p className="text-xs text-muted-foreground">
            {t("record.permissionHint")}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              disabled={permissionBusy}
              onClick={async () => {
                setPermissionBusy(true)
                try {
                  permissions.setData(await api.openScreenRecordingSettings())
                } finally {
                  setPermissionBusy(false)
                }
              }}
            >
              {t("record.permissionGrant")}
            </Button>
            <Button size="sm" variant="ghost" onClick={permissions.reload}>
              {t("record.permissionRecheck")}
            </Button>
          </div>
        </div>
      ) : null}

      {micMissing ? (
        <Alert variant="destructive">
          <ShieldAlert />
          <AlertTitle>{t("record.permissionTitle")}</AlertTitle>
          <AlertDescription>{t("record.permissionMic")}</AlertDescription>
        </Alert>
      ) : null}

      {active ? (
        <div className="space-y-5">
          <div className="flex flex-wrap items-end gap-x-8 gap-y-4">
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-xs font-medium text-recording">
                <span className="relative flex size-2">
                  <span className="absolute inline-flex size-2 animate-ping rounded-full bg-recording/70" />
                  <span className="relative inline-flex size-2 rounded-full bg-recording" />
                </span>
                {t("record.recording")}
                <MetaDot />
                <span className="text-muted-foreground">
                  {t("record.privacy")}
                </span>
              </div>
              <div className="font-mono text-6xl font-medium tracking-tighter tabular-nums">
                {formatTimestamp(recording.status.elapsedMs)}
              </div>
            </div>
            <div className="grid min-w-0 flex-1 gap-4 sm:grid-cols-2">
              <LevelMeter
                label={t("record.mic")}
                value={recording.status.micLevel}
                source={micVisual}
              />
              <LevelMeter
                label={t("record.system")}
                value={recording.status.systemLevel}
                source={systemVisual}
              />
            </div>
          </div>

          <div className="space-y-6">
            <section className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-medium text-muted-foreground">
                  {t("record.live")}
                </p>
                <span className="text-2xs text-muted-foreground">
                  {t("record.liveHint")}
                </span>
              </div>
              <div
                ref={liveRef}
                className="h-[240px] overflow-y-auto rounded-xl border border-border/70"
              >
                {live.length === 0 ? (
                  <p className="p-4 text-xs leading-relaxed text-muted-foreground">
                    {settings.liveTranscript
                      ? t("record.liveEmpty")
                      : t("record.liveOff")}
                  </p>
                ) : (
                  <ul className="divide-y divide-border/70">
                    {live.map((segment) => (
                      <li
                        key={`${segment.startMs}-${segment.text.length}`}
                        className="flex gap-3 px-3 py-2"
                      >
                        <span className="w-10 shrink-0 font-mono text-2xs text-muted-foreground tabular-nums">
                          {formatTimestamp(segment.startMs)}
                        </span>
                        <span className="text-sm leading-snug">
                          {segment.skippedMs ? (
                            <span className="me-2 text-2xs text-muted-foreground italic">
                              {t("record.liveSkipped", {
                                seconds: Math.round(segment.skippedMs / 1000),
                              })}
                            </span>
                          ) : null}
                          {segment.text.split(" ").map((word, index) => (
                            <span
                              key={index}
                              className="animate-stream"
                              style={{
                                animationDelay: `${Math.min(index * 35, 700)}ms`,
                              }}
                            >
                              {word}{" "}
                            </span>
                          ))}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </section>

            <section className="space-y-2">
              <p className="text-xs font-medium text-muted-foreground">
                {t("record.notes")}
              </p>
              <div className="rounded-xl border border-border/70 bg-card/30">
                <RichNoteEditor
                  value={notes}
                  onChange={setNotes}
                  placeholder={t("record.notesPlaceholder")}
                  className="rich-editor h-[160px] w-full overflow-y-auto px-4 pt-3 pb-4 text-sm leading-relaxed outline-none"
                />
              </div>
              <p className="text-2xs text-muted-foreground">
                {t("record.notesHint")}
              </p>
            </section>
          </div>

          <div className="sticky bottom-4 z-10 flex justify-center">
            <Button
              variant="destructive"
              size="lg"
              className="h-10 px-5 shadow-lg"
              disabled={recording.busy}
              onClick={handleStop}
            >
              <Square className="size-3.5" strokeWidth={2.5} />
              {recording.busy ? t("record.saving") : t("record.stop")}
            </Button>
          </div>
        </div>
      ) : (
        <div className="mt-10 grid grid-flow-dense gap-4 lg:grid-cols-3">
          <section className="rounded-2xl border border-border/70 bg-card/30 p-5 lg:col-span-2 lg:p-7">
            <div className="flex items-baseline justify-between gap-4">
              <h2 className="text-sm font-medium">{t("record.capture")}</h2>
              <span className="font-mono text-2xs text-muted-foreground">
                ⌘N
              </span>
            </div>

            <div className="mt-5 space-y-5">
              <Field>
                <FieldLabel htmlFor="meeting-title">
                  {t("record.titleLabel")}
                </FieldLabel>
                <Input
                  ref={titleRef}
                  id="meeting-title"
                  value={title}
                  placeholder={t("record.titlePlaceholder")}
                  onChange={(event) => setTitle(event.target.value)}
                  className="h-12 max-w-lg rounded-xl text-base"
                />
              </Field>

              <div className="space-y-2">
                <p className="text-xs font-medium tracking-wide text-muted-foreground">
                  {t("record.sources")}
                </p>
                <div className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border/70">
                  <div>
                    <SourceRow
                      icon={<Mic className="size-4" strokeWidth={1.75} />}
                      label={t("record.mic")}
                      hint={t("record.micHint")}
                      checked={mic}
                      onChange={setMic}
                    />
                    {mic ? (
                      <div className="flex flex-wrap items-center gap-3 px-4 pt-1 pb-3.5">
                        <Select
                          value={
                            settings.micDevice &&
                            (microphones.data ?? []).includes(
                              settings.micDevice
                            )
                              ? settings.micDevice
                              : "default"
                          }
                          onValueChange={(value) =>
                            void onSettings({
                              ...settings,
                              micDevice: value === "default" ? null : value,
                            })
                          }
                        >
                          <SelectTrigger
                            className="h-8 w-full max-w-xs"
                            aria-label={t("record.input")}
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
                      </div>
                    ) : null}
                  </div>
                  <SourceRow
                    icon={<Radio className="size-4" strokeWidth={1.75} />}
                    label={t("record.system")}
                    hint={
                      systemAudioAvailable
                        ? t("record.systemHint")
                        : t("record.systemUnsupported")
                    }
                    checked={systemActive}
                    onChange={setSystem}
                    disabled={!systemAudioAvailable}
                  />
                </div>
              </div>
              <Accordion type="single" collapsible className="space-y-2">
                <AccordionItem value="models" className="overflow-hidden">
                  <AccordionTrigger className="px-4 py-3 hover:no-underline">
                    <span className="text-xs font-medium tracking-wide text-muted-foreground">
                      {t("record.modelsGroup")}
                    </span>
                  </AccordionTrigger>
                  <AccordionContent className="p-0">
                    <div className="divide-y divide-border/70">
                      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                        <div className="min-w-0">
                          <p className="text-sm font-medium">
                            {t("record.asrModel")}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {t("record.asrModelHint")}
                          </p>
                        </div>
                        {models.data ? (
                          installedFamilies.length > 0 ? (
                            <Select
                              value={settings.forceFamily ?? "auto"}
                              onValueChange={(value) =>
                                void onSettings({
                                  ...settings,
                                  forceFamily:
                                    value === "auto" ? null : (value as Family),
                                })
                              }
                            >
                              <SelectTrigger
                                aria-label={t("record.asrModel")}
                                className="h-8 w-52 rounded-full text-xs"
                              >
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="auto">
                                  {t("record.asrAuto")}
                                </SelectItem>
                                {installedFamilies.map((model) => (
                                  <SelectItem
                                    key={model.family}
                                    value={model.family}
                                  >
                                    {model.label}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          ) : (
                            <span className="flex flex-wrap items-center gap-2">
                              <span className="text-xs text-muted-foreground">
                                {t("record.noAsrModelPrompt")}
                              </span>
                              {onOpenModels ? (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="h-7 rounded-full px-3 text-xs"
                                  onClick={onOpenModels}
                                >
                                  {t("record.downloadAsrModel")}
                                </Button>
                              ) : null}
                            </span>
                          )
                        ) : (
                          <span className="text-xs text-muted-foreground">
                            {t("record.noAsrModel")}
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                        <div className="min-w-0">
                          <p className="text-sm font-medium">
                            {t("record.aiModel")}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {t("record.aiModelHint")}
                          </p>
                        </div>
                        {aiEnabled ? (
                          <ModelPanel
                            settings={settings}
                            label={t("record.aiModel")}
                            triggerClassName="h-8 w-52 justify-between rounded-full border border-border px-3 text-xs hover:bg-accent/60"
                            onSelect={async ({
                              provider,
                              command,
                              modelId,
                            }) => {
                              await onSettings(
                                provider === "acp"
                                  ? {
                                      ...settings,
                                      aiProvider: "acp" as const,
                                      aiAcpCommand:
                                        command ?? settings.aiAcpCommand,
                                      aiModel: modelId,
                                    }
                                  : applyProviderSelection(
                                      settings,
                                      provider,
                                      modelId
                                    )
                              )
                            }}
                            onEffort={async (effort) => {
                              await onSettings({
                                ...settings,
                                thinkingEffort: effort,
                              })
                            }}
                            onFavorites={async (favorites) => {
                              await onSettings({
                                ...settings,
                                favoriteModels: favorites,
                              })
                            }}
                          />
                        ) : (
                          <span className="flex flex-wrap items-center gap-2">
                            <span className="text-xs text-muted-foreground">
                              {t("record.noAiModelPrompt")}
                            </span>
                            {onOpenAi ? (
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-7 rounded-full px-3 text-xs"
                                onClick={onOpenAi}
                              >
                                {t("record.setupAiModel")}
                              </Button>
                            ) : null}
                          </span>
                        )}
                      </div>
                    </div>
                  </AccordionContent>
                </AccordionItem>
              </Accordion>

              <div className="flex flex-wrap items-center gap-3">
                <Button
                  size="lg"
                  className="h-11 rounded-full px-6"
                  disabled={noSource || recording.busy}
                  onClick={handleStart}
                >
                  <Mic className="size-4" strokeWidth={1.75} />
                  {t("record.start")}
                </Button>
                {noSource ? (
                  <p className="text-xs text-destructive">
                    {t("record.noSource")}
                  </p>
                ) : null}
              </div>
            </div>
          </section>

          <aside className="flex flex-col gap-4">
            {settings.calendarEnabled &&
            calendar.data?.state === "granted" &&
            upcoming.length > 0 ? (
              <section className="rounded-2xl border border-border/70 bg-card/30 p-5">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h2 className="text-sm font-medium">
                    {t("record.upcoming")}
                  </h2>
                  <span className="text-2xs text-muted-foreground">
                    {t("record.upcomingHint")}
                  </span>
                </div>
                <Suspense fallback={null}>
                  <MonthCalendar
                    month={now}
                    showOutsideDays={false}
                    formatters={{
                      formatCaption: (date) =>
                        date.toLocaleString(i18n.language, {
                          month: "long",
                          year: "numeric",
                        }),
                    }}
                    modifiers={{
                      event: upcoming.map(
                        (event) => new Date(event.startsAtMs)
                      ),
                    }}
                    modifiersClassNames={{
                      event:
                        "underline decoration-primary decoration-2 underline-offset-4",
                    }}
                    className="mt-3 w-full border-b border-border/60 pb-2"
                  />
                </Suspense>
                <ul className="mt-3 divide-y divide-border/60">
                  {upcoming.map((event, index) => (
                    <li
                      key={event.id}
                      style={{ animationDelay: `${Math.min(index, 6) * 35}ms` }}
                      className="animate-rise flex items-center justify-between gap-3 py-2.5"
                    >
                      <div className="flex min-w-0 items-baseline gap-3">
                        <span className="w-14 shrink-0 font-mono text-2xs text-muted-foreground tabular-nums">
                          {formatClock(event.startsAtMs, i18n.language)}
                        </span>
                        <div className="min-w-0">
                          <p className="truncate text-sm">{event.title}</p>
                          {event.calendar || event.attendees.length > 0 ? (
                            <p className="truncate text-2xs text-muted-foreground">
                              {[
                                event.calendar,
                                event.attendees.length > 0
                                  ? t("record.attendees", {
                                      count: event.attendees.length,
                                    })
                                  : null,
                              ]
                                .filter(Boolean)
                                .join(" · ")}
                            </p>
                          ) : null}
                        </div>
                      </div>
                      <div className="flex items-center gap-1">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => void startEvent(event)}
                        >
                          {t("record.recordEvent")}
                        </Button>
                        {event.id.startsWith("readonly:") ? null : (
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button
                                size="icon-sm"
                                variant="ghost"
                                aria-label={t("record.eventOptions", {
                                  title: event.title,
                                })}
                              >
                                <MoreHorizontal
                                  className="size-4"
                                  strokeWidth={1.75}
                                />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              <DropdownMenuItem
                                onSelect={() => setEditing(event)}
                              >
                                <Pencil
                                  className="size-3.5"
                                  strokeWidth={1.75}
                                />
                                {t("record.eventEdit")}
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                variant="destructive"
                                onSelect={() => void deleteEvent(event)}
                              >
                                <Trash2
                                  className="size-3.5"
                                  strokeWidth={1.75}
                                />
                                {t("record.eventDelete")}
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            ) : (
              // Without this the column collapses to empty space, which reads
              // as a broken layout instead of an unused feature.
              <section className="rounded-2xl border border-dashed border-border/70 p-5">
                <div className="flex items-center gap-2">
                  <CalendarDays
                    className="size-3.5 text-muted-foreground"
                    strokeWidth={1.75}
                  />
                  <h2 className="text-sm font-medium">
                    {t("record.upcoming")}
                  </h2>
                </div>
                <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                  {!settings.calendarEnabled ||
                  calendar.data?.state === "denied"
                    ? t("record.calendarOff")
                    : calendar.data?.state === "granted"
                      ? t("record.calendarEmpty")
                      : t("record.calendarHint")}
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-1">
                  <Button
                    size="sm"
                    variant="ghost"
                    className="-ms-2 h-7 text-xs"
                    onClick={onMeetings}
                  >
                    {t("record.upcomingAction")}
                  </Button>
                  {calendar.data?.state === "granted" ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 text-xs"
                      onClick={() => setEventDialogOpen(true)}
                    >
                      <Plus className="size-3.5" strokeWidth={1.75} />
                      {t("record.newEvent")}
                    </Button>
                  ) : null}
                </div>
              </section>
            )}
          </aside>

          <section className="border-t border-border/70 pt-6 lg:col-span-3">
            <div className="flex items-end justify-between gap-3">
              <h2 className="font-serif text-2xl leading-none">
                {t("record.recent")}
              </h2>
              <Button
                variant="ghost"
                size="sm"
                className="h-7"
                onClick={onMeetings}
              >
                {t("record.allMeetings")}
              </Button>
            </div>
            {recent.data && recent.data.length > 0 ? (
              <div className="mt-4 space-y-4">
                {recentGroups.map((group) => (
                  <div key={group.key}>
                    <p className="mb-1 text-2xs text-muted-foreground">
                      {t(`record.${group.key}`)}
                    </p>
                    <ul className="divide-y divide-border/70 border-y border-border/70">
                      {group.items.map((entry, index) => (
                        <li
                          key={entry.id}
                          style={{
                            animationDelay: `${Math.min(index, 6) * 35}ms`,
                          }}
                          className="animate-rise"
                        >
                          <button
                            type="button"
                            onClick={() => onOpenMeeting(entry.id)}
                            className="group flex w-full items-center gap-4 rounded-lg px-2 py-3 text-start transition-colors hover:bg-accent/40"
                          >
                            <span className="min-w-0 flex-1 truncate font-serif text-xl leading-tight decoration-border underline-offset-4 group-hover:underline">
                              {entry.title}
                            </span>
                            <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">
                              {formatLongDuration(entry.durationMs)}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            ) : (
              <p className="mt-4 text-xs leading-relaxed text-muted-foreground">
                {t("record.recentEmpty")}
              </p>
            )}
          </section>
        </div>
      )}

      <AlertDialog
        open={consentOpen}
        onOpenChange={(open) => {
          setConsentOpen(open)
          if (!open) {
            setPendingTitle(null)
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("record.consentTitle")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("record.consentBody")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("record.consentDecline")}</AlertDialogCancel>
            <AlertDialogAction onClick={handleConsent}>
              {t("record.consentAccept")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <EventDialog
        open={eventDialogOpen || editing !== null}
        event={editing}
        onOpenChange={(open) => {
          setEventDialogOpen(open)
          if (!open) {
            setEditing(null)
          }
        }}
        onCreated={() => {
          setEventDialogOpen(false)
          void api.upcomingEvents(6).then(setUpcoming, () => {})
          toast.success(t("record.eventCreated"))
        }}
      />
    </div>
  )
}

function SourceRow({
  icon,
  label,
  hint,
  checked,
  onChange,
  disabled = false,
}: {
  icon: React.ReactNode
  label: string
  hint: string
  checked: boolean
  onChange: (value: boolean) => void
  disabled?: boolean
}) {
  return (
    <label
      className={cn(
        "flex items-center justify-between gap-3 px-4 py-3",
        disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer"
      )}
    >
      <div className="flex min-w-0 items-start gap-3">
        <span className="mt-0.5 text-muted-foreground">{icon}</span>
        <span className="min-w-0">
          <span className="block text-sm font-medium">{label}</span>
          <span className="block text-xs text-muted-foreground">{hint}</span>
        </span>
      </div>
      <Switch
        checked={checked}
        onCheckedChange={onChange}
        disabled={disabled}
      />
    </label>
  )
}

function LevelMeter({
  label,
  value,
  source,
}: {
  label: string
  value: number
  source: FrameEmitter<VisualFrame>
}) {
  // RMS is linear, and quiet speech sits around 0.02. A dB curve is what makes
  // the bar move with the voice instead of hugging zero: -60 dB is silence and
  // -12 dB is a healthy speaking level.
  const db = 20 * Math.log10(Math.max(value, 1e-6))
  const scaled = Math.min(1, Math.max(0, (db + 60) / 48))

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between text-2xs text-muted-foreground">
        <span>{label}</span>
        <span className="font-mono tabular-nums">
          {Math.round(scaled * 100)}
        </span>
      </div>
      <LiveWaveform
        aria-label={label}
        className="h-10 w-full"
        mode="scrolling"
        source={source}
      />
    </div>
  )
}

function EventDialog({
  open,
  event,
  onOpenChange,
  onCreated,
}: {
  open: boolean
  /** An existing event to edit. Absent creates a new one. */
  event: CalendarEvent | null
  onOpenChange: (open: boolean) => void
  onCreated: () => void
}) {
  // The preview line must not read the clock during render.
  const [previewAt] = useState(() => Date.now() + 5 * 60_000)
  const { t, i18n } = useTranslation()
  const [title, setTitle] = useState(event?.title ?? "")
  const [minutes, setMinutes] = useState(
    event
      ? String(
          Math.max(5, Math.round((event.endsAtMs - event.startsAtMs) / 60_000))
        )
      : "30"
  )
  const [notes, setNotes] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async () => {
    const name = title.trim()
    if (!name) {
      return
    }
    const length = Math.max(5, Number(minutes) || 30) * 60_000
    // An edit keeps the event's own start; a new event starts in five minutes.
    const start = event ? event.startsAtMs : Date.now() + 5 * 60_000
    setBusy(true)
    setError(null)
    try {
      if (event) {
        await api.updateCalendarEvent(event.id, {
          title: name,
          startsAtMs: start,
          endsAtMs: start + length,
          notes: notes.trim() || null,
        })
        toast.success(t("record.eventUpdated"))
      } else {
        await api.createCalendarEvent({
          title: name,
          startsAtMs: start,
          endsAtMs: start + length,
          calendarId: null,
          notes: notes.trim() || null,
        })
      }
      setTitle("")
      setNotes("")
      onCreated()
    } catch (failure) {
      setError(String(failure))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {event ? t("record.eventEditTitle") : t("record.newEvent")}
          </DialogTitle>
          <DialogDescription>
            {event ? t("record.eventEditHint") : t("record.newEventHint")}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="event-title">{t("record.eventTitle")}</Label>
            <Input
              id="event-title"
              value={title}
              autoFocus
              onChange={(event) => setTitle(event.target.value)}
              placeholder={t("record.upcoming")}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="event-length">{t("record.eventLength")}</Label>
            <Input
              id="event-length"
              type="number"
              min={5}
              step={5}
              value={minutes}
              onChange={(event) => setMinutes(event.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="event-notes">{t("record.eventNotes")}</Label>
            <Textarea
              id="event-notes"
              value={notes}
              rows={3}
              onChange={(event) => setNotes(event.target.value)}
            />
          </div>
          {error ? <p className="text-xs text-destructive">{error}</p> : null}
          <p className="text-2xs text-muted-foreground">
            {new Date(previewAt).toLocaleString(i18n.language, {
              dateStyle: "medium",
              timeStyle: "short",
            })}
          </p>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t("common.cancel")}
          </Button>
          <Button
            disabled={busy || !title.trim()}
            onClick={() => void submit()}
          >
            {event ? t("common.save") : t("record.createEvent")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
