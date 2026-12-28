import { useCallback, useEffect, useRef, useState } from "react"
import {
  CalendarDays,
  Mic,
  Monitor,
  MoreHorizontal,
  Pencil,
  Plus,
  Radio,
  ShieldAlert,
  Trash2,
} from "lucide-react"
import { toast } from "sonner"
import { useTranslation } from "react-i18next"

import { MeetingAppMark, ModelMark } from "@/components/brand-icon"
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
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion"
import { ModelPanel } from "@/components/model-panel"
import {
  activeCustomProvider,
  applyAgentSelection,
  applyProviderSelection,
  visibleAgents,
} from "@/lib/ai"
import { Combobox } from "@/components/ui/combobox"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { useQuery } from "@/hooks/use-query"
import type { RecordingController } from "@/hooks/use-recording"
import { api } from "@/lib/api"
import { cn } from "@/lib/utils"
import { dayBucket, formatClock, formatLongDuration } from "@/lib/format"
import { displayShortcut } from "@/lib/shortcut"
import type {
  CalendarEvent,
  DetectedMeeting,
  Family,
  MeetingListItem,
  ScreenRecordingStatus,
  Settings,
} from "@/lib/types"

interface RecordViewProps {
  settings: Settings
  recording: RecordingController
  onSettings: (next: Settings) => Promise<Settings>
  onOpenMeeting: (meetingId: string) => void
  onOpenModels?: () => void
  onOpenAi?: () => void
  onMeetings: () => void
  /** Bumped by the menu or a shortcut to focus the title field. */
  focusSignal?: number
}

export function RecordView({
  settings,
  recording,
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
  const [permissionBusy, setPermissionBusy] = useState(false)
  const [upcoming, setUpcoming] = useState<CalendarEvent[]>([])
  const [eventDialogOpen, setEventDialogOpen] = useState(false)
  const [editing, setEditing] = useState<CalendarEvent | null>(null)
  const [pendingTitle, setPendingTitle] = useState<string | null>(null)
  const [screenRecording, setScreenRecording] =
    useState<ScreenRecordingStatus | null>(null)
  const [screenBusy, setScreenBusy] = useState(false)
  useEffect(() => {
    void api
      .screenRecordingStatus()
      .then(setScreenRecording)
      .catch(() => {})
  }, [])
  const toggleScreenRecording = async () => {
    setScreenBusy(true)
    try {
      if (screenRecording?.active) {
        const result = await api.stopScreenRecording()
        setScreenRecording(null)
        toast.success("Screen recording saved", {
          description: result.outputPath ?? result.dir,
        })
      } else {
        setScreenRecording(await api.startScreenRecording())
      }
    } catch (failure) {
      toast.error("Screen recording failed", {
        description: String(failure),
      })
    } finally {
      setScreenBusy(false)
    }
  }
  const titleRef = useRef<HTMLInputElement>(null)
  const rootRef = useRef<HTMLDivElement>(null)

  const active = recording.status.active
  const meetingId = recording.status.meetingId
  const navigatedRef = useRef<string | null>(null)
  useEffect(() => {
    if (active && meetingId && navigatedRef.current !== meetingId) {
      navigatedRef.current = meetingId
      onOpenMeeting(meetingId)
    }
  }, [active, meetingId, onOpenMeeting])
  // Keep the greeting and calendar live state current while the view stays open.
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30_000)
    return () => window.clearInterval(timer)
  }, [])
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
        const next = await api.upcomingEvents(12)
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

  const installedFamilies = (models.data ?? []).filter(
    (model) => model.installed
  )
  const installedFamilyValue =
    settings.forceFamily &&
    installedFamilies.some((model) => model.family === settings.forceFamily)
      ? settings.forceFamily
      : "auto"
  const speechModelOptions = [
    {
      value: "auto",
      label:
        installedFamilies.length === 1
          ? `${t("record.asrAuto")} · ${
              installedFamilies[0].installedLabel ?? installedFamilies[0].label
            }`
          : t("record.asrAuto"),
      icon: (
        <ModelMark
          family={
            installedFamilies.length === 1
              ? installedFamilies[0].family
              : "auto"
          }
          className="size-3.5"
        />
      ),
    },
    ...installedFamilies.map((model) => ({
      value: model.family,
      label: model.installedLabel ?? model.label,
      icon: <ModelMark family={model.family} className="size-3.5" />,
    })),
  ]
  const aiEnabled =
    settings.aiModel.trim() !== "" ||
    visibleAgents(settings.enabledAgents).length > 0 ||
    (activeCustomProvider(settings)?.apiKey.trim() ?? "") !== ""

  return (
    <div
      ref={rootRef}
      className="animate-rise mx-auto flex w-full max-w-3xl flex-col gap-2 px-6 pt-1 pb-28"
    >
      {!active ? (
        <header className="pt-10 pb-2 sm:pt-14">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <p className="shrink-0 text-2xs font-medium tracking-[0.18em] text-muted-foreground uppercase">
              {today}
            </p>
            <span aria-hidden className="h-px min-w-8 flex-1 bg-border/70" />
            {stats.data ? (
              <p className="shrink-0 font-mono text-xs text-muted-foreground tabular-nums">
                {t("record.statsLine", {
                  count: stats.data.meetings,
                  duration: formatLongDuration(stats.data.totalMs),
                })}
              </p>
            ) : null}
          </div>
          <h1 className="mt-7 max-w-3xl font-serif text-[clamp(2.75rem,4.6vw,4.125rem)] leading-[1.02] tracking-[-0.015em] text-balance">
            {greeting}
          </h1>
          <p className="mt-4 max-w-[36rem] text-lg leading-[1.55] text-muted-foreground">
            {t("record.subtitle")}
          </p>
        </header>
      ) : null}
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
            <Button
              size="sm"
              variant="ghost"
              onClick={async () => {
                permissions.setData(await api.openScreenRecordingSettings())
              }}
            >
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

      {!active ? (
        <aside className="mt-6 flex flex-col gap-4">
          {settings.calendarEnabled &&
          calendar.data?.state === "granted" &&
          upcoming.length > 0 ? (
            <section>
              <h2 className="font-serif text-3xl">{t("record.upcoming")}</h2>
              <div className="mt-4 space-y-8 rounded-3xl border border-border/70 bg-card/60 p-6 shadow-sm sm:p-8">
                {(() => {
                  const groups = new Map<
                    string,
                    { date: Date; events: CalendarEvent[] }
                  >()
                  for (const event of upcoming) {
                    const date = new Date(event.startsAtMs)
                    const key = `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`
                    const group = groups.get(key)
                    if (group) {
                      group.events.push(event)
                    } else {
                      groups.set(key, { date, events: [event] })
                    }
                  }
                  const nowMs = now.getTime()
                  return [...groups.values()].map((group) => {
                    const isToday =
                      group.date.toDateString() === new Date().toDateString()
                    return (
                      <div
                        key={group.date.toDateString()}
                        className="flex gap-4"
                      >
                        <div className="flex w-28 shrink-0 gap-2.5 pt-1">
                          <span className="font-serif text-5xl leading-none">
                            {group.date.getDate()}
                          </span>
                          <span className="pt-0.5 text-xs leading-tight text-muted-foreground">
                            <span className="flex items-center gap-1">
                              {group.date.toLocaleString(i18n.language, {
                                month: "long",
                              })}
                              {isToday ? (
                                <span className="size-1.5 rounded-full bg-destructive" />
                              ) : null}
                            </span>
                            <span className="block">
                              {group.date.toLocaleString(i18n.language, {
                                weekday: "short",
                              })}
                            </span>
                          </span>
                        </div>
                        <ul className="min-w-0 flex-1 space-y-4">
                          {group.events.map((event) => {
                            const live =
                              event.startsAtMs <= nowMs &&
                              event.endsAtMs >= nowMs
                            return (
                              <li
                                key={event.id}
                                className="animate-rise flex items-start gap-3"
                              >
                                <span className="mt-1 h-9 w-1 shrink-0 rounded-full bg-primary/60" />
                                <div className="min-w-0 flex-1">
                                  <p className="truncate text-sm font-medium">
                                    {event.title}
                                  </p>
                                  <p
                                    className={cn(
                                      "text-xs tabular-nums",
                                      live
                                        ? "font-medium text-primary italic"
                                        : "text-muted-foreground"
                                    )}
                                  >
                                    {live ? `${t("record.now")} · ` : ""}
                                    {formatClock(
                                      event.startsAtMs,
                                      i18n.language
                                    )}{" "}
                                    –{" "}
                                    {formatClock(event.endsAtMs, i18n.language)}
                                    {event.calendar
                                      ? ` · ${event.calendar}`
                                      : ""}
                                  </p>
                                </div>
                                <div className="flex shrink-0 items-center gap-1">
                                  {live ? (
                                    <Button
                                      size="sm"
                                      className="rounded-full"
                                      onClick={() => void startEvent(event)}
                                    >
                                      {t("record.startNow")}
                                    </Button>
                                  ) : (
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      className="rounded-full"
                                      onClick={() => void startEvent(event)}
                                    >
                                      {t("record.recordEvent")}
                                    </Button>
                                  )}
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
                                          onSelect={() => {
                                            setEditing(event)
                                            setEventDialogOpen(true)
                                          }}
                                        >
                                          <Pencil
                                            className="size-3.5"
                                            strokeWidth={1.75}
                                          />
                                          {t("record.eventEdit")}
                                        </DropdownMenuItem>
                                        <DropdownMenuItem
                                          variant="destructive"
                                          onSelect={() =>
                                            void deleteEvent(event)
                                          }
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
                            )
                          })}
                        </ul>
                      </div>
                    )
                  })
                })()}
              </div>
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
                <h2 className="text-sm font-medium">{t("record.upcoming")}</h2>
              </div>
              <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                {!settings.calendarEnabled || calendar.data?.state === "denied"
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
      ) : null}
      {
        <div className="mt-6 grid grid-flow-dense gap-4 lg:grid-cols-3">
          <section className="rounded-2xl border border-border/70 bg-card/30 p-5 lg:col-span-3 lg:p-7">
            <div className="flex items-baseline justify-between gap-4">
              <h2 className="text-sm font-medium">{t("record.capture")}</h2>
              <span className="font-mono text-2xs text-muted-foreground">
                {displayShortcut("N")}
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
                  onChange={(change) => setTitle(change.target.value)}
                  className="h-12 max-w-lg rounded-xl text-base"
                />
              </Field>

              <div className="rounded-2xl border border-border/70 bg-card/50 p-2">
                <Accordion
                  type="multiple"
                  defaultValue={["sources"]}
                  className="space-y-2"
                >
                  <AccordionItem value="sources" className="overflow-hidden">
                    <AccordionTrigger className="px-4 py-3 transition-colors hover:bg-accent/50 hover:no-underline">
                      <span className="text-xs font-medium tracking-wide text-muted-foreground">
                        {t("record.sources")}
                      </span>
                    </AccordionTrigger>
                    <AccordionContent className="p-0">
                      <div className="divide-y divide-border/70">
                        <div>
                          <SourceRow
                            icon={<Mic className="size-4" strokeWidth={1.75} />}
                            label={t("record.mic")}
                            hint={t("record.micHint")}
                            checked={mic}
                            onChange={(value) => {
                              setMic(value)
                              void onSettings({ ...settings, recordMic: value })
                            }}
                          />
                          {mic ? (
                            <div className="flex flex-wrap items-center gap-3 px-4 pt-1 pb-3.5">
                              <Combobox
                                value={
                                  settings.micDevice &&
                                  (microphones.data ?? []).includes(
                                    settings.micDevice
                                  )
                                    ? settings.micDevice
                                    : "default"
                                }
                                onChange={(value) =>
                                  void onSettings({
                                    ...settings,
                                    micDevice:
                                      value === "default" ? null : value,
                                  })
                                }
                                options={[
                                  {
                                    value: "default",
                                    label: t("record.systemDefault"),
                                  },
                                  ...(microphones.data ?? []).map((name) => ({
                                    value: name,
                                    label: name,
                                  })),
                                ]}
                                aria-label={t("record.input")}
                                className="h-8 max-w-xs"
                              />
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
                          onChange={(value) => {
                            setSystem(value)
                            void onSettings({
                              ...settings,
                              recordSystem: value,
                            })
                          }}
                          disabled={!systemAudioAvailable}
                        />
                      </div>
                    </AccordionContent>
                  </AccordionItem>
                  <AccordionItem value="models" className="overflow-hidden">
                    <AccordionTrigger className="px-4 py-3 transition-colors hover:bg-accent/50 hover:no-underline">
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
                              <Combobox
                                value={installedFamilyValue}
                                onChange={(value) =>
                                  void onSettings({
                                    ...settings,
                                    forceFamily:
                                      value === "auto"
                                        ? null
                                        : (value as Family),
                                  })
                                }
                                options={speechModelOptions}
                                aria-label={t("record.asrModel")}
                                className="h-8 w-52 rounded-full text-xs"
                              />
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
                              triggerClassName="h-8 w-52 gap-1.5 rounded-full border border-input bg-transparent px-3.5 text-xs hover:bg-accent/60"
                              onSelect={async ({
                                agent,
                                provider,
                                modelId,
                              }) => {
                                await onSettings(
                                  agent
                                    ? applyAgentSelection(
                                        settings,
                                        agent,
                                        modelId
                                      )
                                    : applyProviderSelection(
                                        settings,
                                        provider ?? "",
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
              </div>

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
                <Button
                  variant="outline"
                  size="lg"
                  className="h-11 rounded-full px-5"
                  disabled={screenBusy || recording.status.active}
                  onClick={() => void toggleScreenRecording()}
                >
                  <Monitor className="size-4" strokeWidth={1.75} />
                  {screenRecording?.active
                    ? "Stop screen recording"
                    : "Record screen"}
                </Button>
                {noSource ? (
                  <p className="text-xs text-destructive">
                    {t("record.noSource")}
                  </p>
                ) : null}
              </div>
            </div>
          </section>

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
                    <ul className="border-y border-border/70">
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
                            className="group flex w-full items-center gap-3 rounded-lg px-2 py-2.5 text-start transition-colors hover:bg-accent/40"
                          >
                            <MeetingAppMark
                              app={entry.app}
                              className="size-4 shrink-0 text-muted-foreground"
                            />
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-sm font-medium">
                                {entry.title}
                              </span>
                              {entry.preview ? (
                                <span className="block truncate text-xs text-muted-foreground">
                                  {entry.preview}
                                </span>
                              ) : null}
                            </span>
                            {entry.status === "recording" ? (
                              <span className="size-1.5 shrink-0 animate-pulse rounded-full bg-destructive" />
                            ) : entry.status === "transcribing" ? (
                              <span className="size-1.5 shrink-0 animate-pulse rounded-full bg-warning" />
                            ) : null}
                            <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">
                              {new Intl.DateTimeFormat(i18n.language, {
                                hour: "numeric",
                                minute: "2-digit",
                              }).format(new Date(entry.startedAt))}{" "}
                              · {formatLongDuration(entry.durationMs)}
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
      }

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
        "flex items-center justify-between gap-3 px-4 py-3 transition-colors",
        disabled
          ? "cursor-not-allowed opacity-60"
          : "cursor-pointer hover:bg-accent/40"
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
        aria-label={label}
        checked={checked}
        onCheckedChange={onChange}
        disabled={disabled}
      />
    </label>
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
              onChange={(change) => setTitle(change.target.value)}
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
              onChange={(change) => setMinutes(change.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="event-notes">{t("record.eventNotes")}</Label>
            <Textarea
              id="event-notes"
              value={notes}
              rows={3}
              onChange={(change) => setNotes(change.target.value)}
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
