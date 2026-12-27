import { Suspense, lazy, useCallback, useEffect, useRef, useState } from "react"
import { listen } from "@/lib/events"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { AppShell, type View } from "@/components/app-shell"
import { MeetingAppMark } from "@/components/brand-icon"
import { CommandPalette } from "@/components/command-palette"
import { DesktopRequired } from "@/components/desktop-required"
import { RecordView } from "@/components/record-view"
import { ShortcutsDialog } from "@/components/shortcuts-dialog"
import { Splash, markSplashPlayed, splashPlayed } from "@/components/splash"
import { Dialog, DialogContent } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { useHotkeys } from "@/hooks/use-hotkeys"
import { useQuery } from "@/hooks/use-query"
import { useRecording } from "@/hooks/use-recording"
import { useDictationController } from "@/hooks/use-dictation"
import { useCalendarReminders } from "@/hooks/use-calendar-reminders"
import { setUiLanguage } from "@/i18n"
import { api } from "@/lib/api"
import {
  DICTATION_COMMAND_EVENT,
  type DictationCommand,
} from "@/lib/dictation-commands"
import { suppressWebviewMenu } from "@/lib/native-menu"
import { isDesktopShell } from "@/lib/runtime"
import type { Language, Settings } from "@/lib/types"

const SIDEBAR_KEY = "oatara:sidebar"

// Charts and the flow diagram are the heaviest view in the app. Splitting them
// off keeps them out of the first paint and out of memory until a note opens.
const MeetingView = lazy(() =>
  import("@/components/meeting-view").then((module) => ({
    default: module.MeetingView,
  }))
)
const MeetingsView = lazy(() =>
  import("@/components/meetings-view").then((module) => ({
    default: module.MeetingsView,
  }))
)
const NotesView = lazy(() =>
  import("@/components/notes-view").then((module) => ({
    default: module.NotesView,
  }))
)
const TrashView = lazy(() =>
  import("@/components/trash-view").then((module) => ({
    default: module.TrashView,
  }))
)
const ChatPanel = lazy(() =>
  import("@/components/chat-panel").then((module) => ({
    default: module.ChatPanel,
  }))
)
const SettingsView = lazy(() =>
  import("@/components/settings-view").then((module) => ({
    default: module.SettingsView,
  }))
)
const Onboarding = lazy(() =>
  import("@/components/onboarding").then((module) => ({
    default: module.Onboarding,
  }))
)
const SnapshotPanel = lazy(() =>
  import("@/components/snapshot-panel").then((module) => ({
    default: module.SnapshotPanel,
  }))
)
const RecordingPill = lazy(() =>
  import("@/components/recording-pill").then((module) => ({
    default: module.RecordingPill,
  }))
)
const DictationPill = lazy(() =>
  import("@/components/dictation-pill").then((module) => ({
    default: module.DictationPill,
  }))
)

export function App() {
  const params = new URLSearchParams(window.location.search)
  if (params.has("panel")) {
    return (
      <Suspense fallback={null}>
        <SnapshotPanel />
      </Suspense>
    )
  }
  if (params.has("pill")) {
    return (
      <Suspense fallback={null}>
        <RecordingPill />
      </Suspense>
    )
  }
  if (params.has("dictation")) {
    return (
      <Suspense fallback={null}>
        <DictationPill />
      </Suspense>
    )
  }
  if (!isDesktopShell()) {
    return <DesktopRequired />
  }
  return <DesktopApp />
}

/** Onboarding as a modal dialog over the main window. */
function OnboardingDialog({
  open,
  onOpenChange,
  settings,
  languages,
  onDone,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  settings: Settings
  languages: Language[]
  onDone: (next: Settings) => Promise<void>
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        overlayClassName="bg-black/40 backdrop-blur-md"
        onPointerDownOutside={(event) => event.preventDefault()}
        onInteractOutside={(event) => event.preventDefault()}
        onEscapeKeyDown={(event) => event.preventDefault()}
        className="overflow-hidden p-0 sm:max-w-2xl"
      >
        <Suspense fallback={null}>
          <Onboarding
            settings={settings}
            languages={languages}
            onDone={onDone}
          />
        </Suspense>
      </DialogContent>
    </Dialog>
  )
}

function DesktopApp() {
  const { t } = useTranslation()
  const [view, setView] = useState<View>({ name: "record" })
  const [history, setHistory] = useState<View[]>([])
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [paletteOpen, setPaletteOpen] = useState(false)
  // Bumped when the backend settles a recording it recovered at launch, so
  // every list remounts and shows the new state.
  const [dataVersion, setDataVersion] = useState(0)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const [pendingNoteId, setPendingNoteId] = useState<string | null>(null)
  const [noteDraftOpen, setNoteDraftOpen] = useState(false)
  const [noteBackSignal, setNoteBackSignal] = useState(0)
  const [chatThreadOpen, setChatThreadOpen] = useState(false)
  const [chatBackSignal, setChatBackSignal] = useState(0)
  const [focusTitle, setFocusTitle] = useState(0)
  const [collapsed, setCollapsed] = useState(
    () => window.localStorage.getItem(SIDEBAR_KEY) === "collapsed"
  )
  const [narrow, setNarrow] = useState(() => window.innerWidth < 900)
  const [prefersContrast, setPrefersContrast] = useState(
    () =>
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-contrast: more)").matches
  )
  useEffect(() => {
    if (typeof window.matchMedia !== "function") {
      return
    }
    const media = window.matchMedia("(prefers-contrast: more)")
    const update = () => setPrefersContrast(media.matches)
    update()
    media.addEventListener("change", update)
    return () => media.removeEventListener("change", update)
  }, [])
  useEffect(() => {
    const onResize = () => setNarrow(window.innerWidth < 900)
    window.addEventListener("resize", onResize)
    return () => window.removeEventListener("resize", onResize)
  }, [])
  // The intro covers the first paint, including the settings read.
  const [splash, setSplash] = useState(() => !splashPlayed())
  const [forcedOnboardingOpen, setForcedOnboardingOpen] = useState(false)
  const [onboardingDismissed, setOnboardingDismissed] = useState(false)
  useEffect(() => {
    const unlisten = listen("onboarding:open", () => {
      setForcedOnboardingOpen(true)
      setOnboardingDismissed(false)
    })
    return () => {
      void unlisten.then((stop) => stop())
    }
  }, [])
  // The dataset flag mirrors the derived material state below. The Go shell
  // sets the native backdrop at window creation, so no async accept step
  // gates the CSS fallback layering.

  const settings = useQuery(api.getSettings, [])
  const onboardingOpen =
    !onboardingDismissed &&
    (forcedOnboardingOpen || (settings.data ? !settings.data.onboarded : false))
  const languages = useQuery(api.languages, [])
  const platform = useQuery(api.platform, [])
  const recording = useRecording()
  const os = platform.data
  const accent = settings.data?.accent ?? "ink"
  const fontSize = settings.data?.fontSize ?? "default"
  const dyslexicFont = settings.data?.dyslexicFont ?? false
  const highContrast = settings.data?.highContrast ?? false
  const reduceMotion = settings.data?.reduceMotion ?? false

  useEffect(() => {
    if (settings.data) {
      setUiLanguage(settings.data.uiLanguage)
    }
  }, [settings.data])

  useDictationController(
    settings.data ?? null,
    os ?? (navigator.userAgent.includes("Mac") ? "darwin" : "other")
  )

  useEffect(() => {
    window.localStorage.setItem(
      SIDEBAR_KEY,
      collapsed ? "collapsed" : "expanded"
    )
  }, [collapsed])

  useEffect(() => {
    const root = document.documentElement
    root.dataset.accent = accent
    root.dataset.fontSize = fontSize
    root.dataset.dyslexic = dyslexicFont ? "on" : "off"
    root.dataset.contrast = highContrast || prefersContrast ? "high" : "normal"
    root.dataset.motion = reduceMotion ? "reduce" : "full"
  }, [
    accent,
    fontSize,
    dyslexicFont,
    highContrast,
    reduceMotion,
    prefersContrast,
  ])

  useEffect(() => {
    if (!isDesktopShell()) {
      return
    }
    // The webview's own Reload and Inspect Element menu is leftover chrome.
    return suppressWebviewMenu()
  }, [])

  const { setData: setSettingsData } = settings
  const saveSettings = useCallback(
    async (next: Settings) => {
      const saved = await api.saveSettings(next)
      setSettingsData(saved)
      setUiLanguage(saved.uiLanguage)
      return saved
    },
    [setSettingsData]
  )
  useEffect(() => {
    const unlisten = listen<Settings>("settings:changed", (event) => {
      setSettingsData(event.payload)
      setUiLanguage(event.payload.uiLanguage)
    })
    return () => {
      void unlisten.then((stop) => stop())
    }
  }, [setSettingsData])

  const navigate = useCallback(
    (next: View) => {
      setHistory((stack) => [...stack.slice(-49), view])
      setView(next)
      setPaletteOpen(false)
      setShortcutsOpen(false)
    },
    [view]
  )
  useEffect(() => {
    const onCommand = (event: Event) => {
      const command = (event as CustomEvent<DictationCommand>).detail
      if (!command) {
        return
      }
      if (command.kind === "new_note") {
        if (view.name === "notes") {
          return
        }
        const now = new Date().toISOString()
        void api
          .saveNote({
            id: crypto.randomUUID(),
            title: command.title,
            body: command.body,
            createdAt: now,
            updatedAt: now,
            pinned: false,
            folderId: null,
          })
          .then((saved) => {
            setPendingNoteId(saved.id)
            navigate({ name: "notes" })
            toast.success(command.title ? "Created new note" : "Created note")
          })
          .catch((failure: unknown) => toast.error(String(failure)))
        return
      }
      if (command.kind === "new_meeting_note") {
        navigate({ name: "record" })
        toast("Start recording to create a meeting page")
        return
      }
      if (command.kind === "create_template") {
        void api
          .saveTemplate({
            id: crypto.randomUUID(),
            name: command.name,
            instructions: "",
            builtin: false,
            favorite: false,
          })
          .then(() => {
            window.localStorage.setItem("oatara:settings-tab", "templates")
            window.dispatchEvent(
              new CustomEvent("oatara:settings-tab", { detail: "templates" })
            )
            navigate({ name: "settings" })
            toast.success(`Created template "${command.name}"`)
          })
          .catch((failure: unknown) => toast.error(String(failure)))
        return
      }
      if (view.name !== "notes") {
        toast.error("Open a note first")
      }
    }
    window.addEventListener(DICTATION_COMMAND_EVENT, onCommand)
    return () => {
      window.removeEventListener(DICTATION_COMMAND_EVENT, onCommand)
    }
  }, [navigate, view.name])

  const notesDraftOpen = view.name === "notes" && noteDraftOpen
  const chatThreadActive = view.name === "chat" && chatThreadOpen
  const goBack = useCallback(() => {
    if (view.name === "notes" && notesDraftOpen) {
      setNoteBackSignal((count) => count + 1)
      return
    }
    if (view.name === "chat" && chatThreadActive) {
      setChatBackSignal((count) => count + 1)
      return
    }
    const previous = history[history.length - 1]
    if (!previous) {
      return
    }
    setHistory((stack) => stack.slice(0, -1))
    setView(previous)
    setPaletteOpen(false)
    setShortcutsOpen(false)
  }, [chatThreadActive, history, notesDraftOpen, view.name])
  const { start: startRecording } = recording

  const meetingSettings = settings.data
  const recordCalendarEvent = useCallback(
    (event: { id: string; title: string }) => {
      void api.upcomingEvents(12).then(
        (events) => {
          const found = events.find((entry) => entry.id === event.id)
          const title = found?.title ?? event.title
          void startRecording({
            title,
            app: found?.calendar ?? null,
            language: meetingSettings?.meetingLanguage ?? null,
            mic: meetingSettings?.recordMic ?? true,
            system: meetingSettings?.recordSystem ?? true,
          }).then(
            (started) => {
              if (started) {
                toast.success(title)
              }
            },
            () => {}
          )
        },
        () => {}
      )
    },
    [meetingSettings, startRecording]
  )
  useCalendarReminders(
    settings.data,
    recording.status.active,
    recordCalendarEvent
  )

  const autoStartRef = useRef(false)
  const promptedRef = useRef<string | null>(null)
  const autoStartAppRef = useRef<string | null>(null)
  const stopAndOpen = useCallback(
    async (onlyFromRecord = false) => {
      const result = await recording.stop()
      if (!result) {
        return
      }
      setView((current) =>
        !onlyFromRecord || current.name === "record"
          ? { name: "meeting", id: result.meeting.id }
          : current
      )
    },
    [recording]
  )
  const quickRecord = useCallback(async () => {
    const current = settings.data
    if (!current?.consentSeen) {
      navigate({ name: "record" })
      return
    }
    const found = await api.detectMeeting().catch(() => null)
    const started = await recording.start({
      title: found?.window ?? null,
      app: found?.app ?? null,
      language: current.meetingLanguage ?? null,
      mic: current.recordMic,
      system: current.recordSystem,
    })
    if (!started) {
      navigate({ name: "record" })
      return
    }
    const status = await api.recordingStatus().catch(() => null)
    if (status?.meetingId) {
      setView({ name: "meeting", id: status.meetingId })
    }
  }, [navigate, recording, settings.data])
  useEffect(() => {
    if (recording.status.active) {
      return
    }
    let stopped = false
    const check = async () => {
      try {
        const found = await api.detectMeeting()
        if (stopped) {
          return
        }
        if (!found) {
          promptedRef.current = null
          autoStartRef.current = false
          return
        }
        if (recording.status.active) {
          return
        }
        if (!meetingSettings) {
          return
        }
        if (meetingSettings?.autoRecord && meetingSettings.consentSeen) {
          if (autoStartRef.current) {
            return
          }
          autoStartRef.current = true
          autoStartAppRef.current = found.app
          void startRecording({
            title: found.window || found.app,
            app: found.app,
            language: meetingSettings.meetingLanguage ?? null,
            mic: meetingSettings.recordMic ?? true,
            system: meetingSettings.recordSystem ?? true,
          }).then((started) => {
            if (!started) {
              autoStartRef.current = false
              return
            }
            toast.success(found.app, {
              description: t("settings.meetingPromptTitle"),
              icon: <MeetingAppMark app={found.app} className="size-4" />,
            })
          })
          return
        }
        const promptKey = `${found.app}|${found.window}`
        if (promptedRef.current === promptKey || autoStartRef.current) {
          return
        }
        promptedRef.current = promptKey
        toast(t("settings.meetingPromptTitle"), {
          description: t("settings.meetingPromptBody", { app: found.app }),
          icon: <MeetingAppMark app={found.app} className="size-4" />,
          action: {
            label: t("settings.meetingPromptAction"),
            onClick: () => {
              autoStartRef.current = true
              autoStartAppRef.current = found.app
              void startRecording({
                title: found.window || found.app,
                app: found.app,
                language: meetingSettings?.meetingLanguage ?? null,
                mic: meetingSettings?.recordMic ?? true,
                system: meetingSettings?.recordSystem ?? true,
              }).then(
                (started) => {
                  if (!started) {
                    autoStartRef.current = false
                  }
                },
                () => {
                  autoStartRef.current = false
                }
              )
            },
          },
          duration: 15000,
        })
      } catch {
        // Detection unavailable; the next tick retries quietly.
      }
    }
    void check()
    const timer = window.setInterval(
      () => void check(),
      meetingSettings?.autoRecord ? 10_000 : 60_000
    )
    return () => {
      stopped = true
      window.clearInterval(timer)
    }
  }, [recording.status.active, startRecording, meetingSettings, t])

  // Auto-stop: an auto-started recording ends when its meeting window
  // stays gone for two polls. Manual starts never auto-stop.
  useEffect(() => {
    if (
      !recording.status.active ||
      !meetingSettings?.autoRecord ||
      !autoStartRef.current
    ) {
      return undefined
    }
    let misses = 0
    let dead = false
    const app = autoStartAppRef.current
    const tick = async () => {
      if (dead) {
        return
      }
      try {
        const found = await api.detectMeeting()
        if (found && (!app || found.app === app)) {
          misses = 0
          return
        }
        misses++
        if (misses >= 2) {
          dead = true
          void stopAndOpen(true)
        }
      } catch {
        // Next poll retries.
      }
    }
    const timer = window.setInterval(() => void tick(), 5_000)
    return () => {
      dead = true
      window.clearInterval(timer)
    }
  }, [recording.status.active, meetingSettings?.autoRecord, stopAndOpen])

  // Silence backup: some web meetings keep their title after you leave.
  // 45 seconds of near-silence on both sources ends the recording.
  const lastAudibleRef = useRef(0)
  useEffect(() => {
    if (!recording.status.active) {
      lastAudibleRef.current = Date.now()
      return
    }
    if (
      recording.status.micLevel > 0.02 ||
      recording.status.systemLevel > 0.02
    ) {
      lastAudibleRef.current = Date.now()
    }
  }, [recording.status])
  useEffect(() => {
    if (
      !recording.status.active ||
      !meetingSettings?.autoRecord ||
      !autoStartRef.current
    ) {
      return undefined
    }
    const timer = window.setInterval(() => {
      if (lastAudibleRef.current === 0) {
        lastAudibleRef.current = Date.now()
        return
      }
      if (Date.now() - lastAudibleRef.current > 45_000) {
        void stopAndOpen(true)
      }
    }, 5_000)
    return () => window.clearInterval(timer)
  }, [recording.status.active, meetingSettings?.autoRecord, stopAndOpen])

  const toggleSidebar = useCallback(
    () => setCollapsed((current) => !current),
    []
  )

  const newRecording = useCallback(() => {
    navigate({ name: "record" })
    setFocusTitle((value) => value + 1)
  }, [navigate])

  const runSetup = useCallback(async () => {
    if (!settings.data) {
      return
    }
    await saveSettings({ ...settings.data, onboarded: false })
    setForcedOnboardingOpen(true)
    setOnboardingDismissed(false)
  }, [saveSettings, settings.data])

  const recordEventFromMenu = useCallback(
    (id: string) => {
      const eventId = id.slice("record-event:".length)
      void api.upcomingEvents(12).then(
        (events) => {
          const found = events.find((entry) => entry.id === eventId)
          const title = found?.title ?? "Meeting"
          void startRecording({
            title,
            app: found?.calendar ?? null,
            language: settings.data?.meetingLanguage ?? null,
            mic: settings.data?.recordMic ?? true,
            system: settings.data?.recordSystem ?? true,
          }).then(
            (started) => {
              if (started) {
                toast.success(title)
              }
            },
            () => {}
          )
        },
        () => {}
      )
    },
    [settings.data, startRecording]
  )

  const handleMenu = useCallback(
    (id: string) => {
      if (id.startsWith("record-event:")) {
        recordEventFromMenu(id)
        return
      }
      switch (id) {
        case "new-recording":
          newRecording()
          break
        case "stop-recording":
          if (recording.status.active) {
            void stopAndOpen()
          }
          break
        case "settings":
        case "nav-settings":
          navigate({ name: "settings" })
          break
        case "open-app":
          void api.focusMainWindow()
          break
        case "about":
          break
        case "nav-record":
          navigate({ name: "record" })
          break
        case "nav-meetings":
          navigate({ name: "meetings" })
          break
        case "nav-notes":
          navigate({ name: "notes" })
          break
        case "nav-chat":
          navigate({ name: "chat" })
          break
        case "check-updates": {
          const running = toast.loading(t("settings.checkUpdates"))
          api.checkUpdate().then(
            (result) => {
              toast.dismiss(running)
              if (result.newer) {
                toast.success(
                  t("settings.updateReady", { version: result.latest })
                )
                void api.openUrl(result.url)
              } else {
                toast.success(t("settings.upToDate"))
              }
            },
            (failure) => {
              toast.dismiss(running)
              toast.error(t("settings.updateFailed"), {
                description: String(failure),
              })
            }
          )
          break
        }
        case "toggle-sidebar":
          toggleSidebar()
          break
        case "palette":
          setPaletteOpen(true)
          break
        case "shortcuts":
          setShortcutsOpen(true)
          break
        default:
          // The tray panel names a meeting to open: `open-meeting:<id>`.
          if (id.startsWith("open-meeting:")) {
            navigate({ name: "meeting", id: id.slice("open-meeting:".length) })
          }
          break
      }
    },
    [
      navigate,
      newRecording,
      recordEventFromMenu,
      recording.status.active,
      stopAndOpen,
      t,
      toggleSidebar,
    ]
  )

  useEffect(() => {
    const unlisten = listen("meetings:changed", () => {
      setDataVersion((version) => version + 1)
    })
    return () => {
      void unlisten.then((stop) => stop())
    }
  }, [])

  useEffect(() => {
    const unlisten = listen<{ title: string; body: string }>(
      "notify",
      (event) => {
        toast(event.payload.title, {
          description: event.payload.body || undefined,
        })
      }
    )
    return () => {
      void unlisten.then((stop) => stop())
    }
  }, [])

  useEffect(() => {
    const unlisten = listen<string>("menu", (event) =>
      handleMenu(event.payload)
    )
    return () => {
      void unlisten.then((stop) => stop())
    }
  }, [handleMenu])

  useHotkeys(
    [
      {
        combo: "mod+k",
        allowInInput: true,
        run: () => setPaletteOpen((open) => !open),
      },
      {
        combo: "mod+1",
        allowInInput: true,
        run: () => navigate({ name: "record" }),
      },
      {
        combo: "mod+2",
        allowInInput: true,
        run: () => navigate({ name: "meetings" }),
      },
      {
        combo: "mod+3",
        allowInInput: true,
        run: () => navigate({ name: "settings" }),
      },
      {
        combo: "mod+4",
        allowInInput: true,
        run: () => navigate({ name: "notes" }),
      },
      {
        combo: "mod+5",
        allowInInput: true,
        run: () => navigate({ name: "chat" }),
      },
      { combo: "mod+n", allowInInput: true, run: () => void quickRecord() },
      {
        combo: "mod+.",
        allowInInput: true,
        run: () => {
          if (recording.status.active) {
            void stopAndOpen()
          }
        },
      },
      {
        combo: "mod+/",
        allowInInput: true,
        run: () => setShortcutsOpen(true),
      },
      {
        combo: "mod+,",
        allowInInput: true,
        run: () => navigate({ name: "settings" }),
      },
      { combo: "mod+\\", allowInInput: true, run: toggleSidebar },
    ],
    true
  )

  const splashLayer = splash ? (
    <Splash
      onDone={() => {
        markSplashPlayed()
        setSplash(false)
      }}
    />
  ) : null

  return (
    <>
      {splashLayer}
      <AppShell
        view={view}
        onNavigate={navigate}
        collapsed={collapsed || narrow}
        onToggleSidebar={toggleSidebar}
        onPalette={() => setPaletteOpen(true)}
        material={false}
        recordingActive={recording.status.active}
        recordingMeetingId={recording.status.meetingId}
        onQuickRecord={() => void quickRecord()}
        backView={
          notesDraftOpen
            ? { name: "notes" }
            : chatThreadActive
              ? { name: "chat" }
              : (history[history.length - 1] ?? null)
        }
        canGoBack={history.length > 0 || notesDraftOpen || chatThreadActive}
        onGoBack={goBack}
        onOpenNotes={() => navigate({ name: "notes" })}
        selectedIds={selectedIds}
        platform={os ?? "unknown"}
      >
        <div key={dataVersion} className="contents">
          <Suspense
            fallback={
              <div className="p-8 text-sm text-muted-foreground">
                {t("common.loading")}…
              </div>
            }
          >
            {settings.error ? (
              <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
                <p className="text-sm text-destructive">{settings.error}</p>
                <Button variant="outline" onClick={settings.reload}>
                  {t("common.retry")}
                </Button>
              </div>
            ) : null}

            {!settings.error && !settings.data ? (
              <div className="p-8 text-sm text-muted-foreground">
                {t("common.loading")}…
              </div>
            ) : null}

            {settings.data && view.name === "record" ? (
              <RecordView
                settings={settings.data}
                recording={recording}
                onSettings={saveSettings}
                onOpenMeeting={(id) => setView({ name: "meeting", id })}
                onOpenModels={() => {
                  window.localStorage.setItem("oatara:settings-tab", "models")
                  navigate({ name: "settings" })
                }}
                onOpenAi={() => {
                  window.localStorage.setItem("oatara:settings-tab", "general")
                  navigate({ name: "settings" })
                }}
                onMeetings={() => navigate({ name: "meetings" })}
                focusSignal={focusTitle}
              />
            ) : null}

            {settings.data && view.name === "meetings" ? (
              <MeetingsView
                languages={languages.data ?? []}
                onOpen={(id) => setView({ name: "meeting", id })}
                folderId={view.folderId}
                onCheckedChange={setSelectedIds}
              />
            ) : null}

            {settings.data && view.name === "notes" ? (
              <NotesView
                initialNoteId={pendingNoteId}
                onInitialNoteOpened={() => setPendingNoteId(null)}
                backSignal={noteBackSignal}
                onDraftChange={setNoteDraftOpen}
              />
            ) : null}

            {settings.data && view.name === "meeting" ? (
              <MeetingView
                key={view.id}
                meetingId={view.id}
                languages={languages.data ?? []}
                onBack={() => navigate({ name: "meetings" })}
                onStopRecording={
                  recording.status.active &&
                  recording.status.meetingId === view.id
                    ? () => void stopAndOpen()
                    : undefined
                }
                recordingStatus={
                  recording.status.active &&
                  recording.status.meetingId === view.id
                    ? recording.status
                    : null
                }
              />
            ) : null}

            {settings.data && view.name === "trash" ? <TrashView /> : null}
            {settings.data && view.name === "chat" ? (
              <div className="animate-rise mx-auto flex h-full min-h-0 w-full max-w-3xl flex-col px-6 py-8">
                <div className="min-h-0 flex-1">
                  <ChatPanel
                    fill
                    settings={settings.data}
                    onSettings={saveSettings}
                    onOpenSource={(id) => navigate({ name: "meeting", id })}
                    onOpenNotes={() => navigate({ name: "notes" })}
                    backSignal={chatBackSignal}
                    onThreadChange={setChatThreadOpen}
                  />
                </div>
              </div>
            ) : null}

            {settings.data && view.name === "settings" ? (
              <SettingsView
                settings={settings.data}
                languages={languages.data ?? []}
                platform={os ?? "unknown"}
                onSave={saveSettings}
                onRestartSetup={() => void runSetup()}
              />
            ) : null}
          </Suspense>
        </div>
      </AppShell>

      <CommandPalette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        onNavigate={navigate}
        recordingActive={recording.status.active}
        onStopRecording={() => void stopAndOpen()}
        onToggleSidebar={toggleSidebar}
        onShortcuts={() => setShortcutsOpen(true)}
        onSetup={() => void runSetup()}
      />
      <ShortcutsDialog open={shortcutsOpen} onOpenChange={setShortcutsOpen} />
      {settings.data && languages.data ? (
        <OnboardingDialog
          open={onboardingOpen}
          onOpenChange={(open) => {
            if (!open) {
              setOnboardingDismissed(true)
            }
          }}
          settings={settings.data}
          languages={languages.data}
          onDone={async (next) => {
            await api.saveSettings(next)
            await api.completeOnboarding()
            setOnboardingDismissed(true)
          }}
        />
      ) : null}
    </>
  )
}

export default App
