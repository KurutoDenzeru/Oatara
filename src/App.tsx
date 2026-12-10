import { Suspense, lazy, useCallback, useEffect, useState } from "react"
import { listen } from "@tauri-apps/api/event"
import { Effect, EffectState, getCurrentWindow } from "@tauri-apps/api/window"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { AppShell, type View } from "@/components/app-shell"
import { ChatPanel } from "@/components/chat-panel"
import { CommandPalette } from "@/components/command-palette"
import { DesktopRequired } from "@/components/desktop-required"
import { MeetingsView } from "@/components/meetings-view"
import { NotesView } from "@/components/notes-view"
import { Onboarding } from "@/components/onboarding"
import { RecordView } from "@/components/record-view"
import { SettingsView } from "@/components/settings-view"
import { ShortcutsDialog } from "@/components/shortcuts-dialog"
import { Splash, markSplashPlayed, splashPlayed } from "@/components/splash"
import { Button } from "@/components/ui/button"
import { useHotkeys } from "@/hooks/use-hotkeys"
import { useQuery } from "@/hooks/use-query"
import { useRecording } from "@/hooks/use-recording"
import { useCalendarReminders } from "@/hooks/use-calendar-reminders"
import { setUiLanguage } from "@/i18n"
import { api } from "@/lib/api"
import { suppressWebviewMenu } from "@/lib/native-menu"
import { isDesktopShell } from "@/lib/runtime"
import type { Settings } from "@/lib/types"

const SIDEBAR_KEY = "muesli:sidebar"

// Charts and the flow diagram are the heaviest view in the app. Splitting them
// off keeps them out of the first paint and out of memory until a note opens.
const MeetingView = lazy(() =>
  import("@/components/meeting-view").then((module) => ({
    default: module.MeetingView,
  }))
)

export function App() {
  return isDesktopShell() ? <DesktopApp /> : <DesktopRequired />
}

function DesktopApp() {
  const { t } = useTranslation()
  const [view, setView] = useState<View>({ name: "record" })
  const [paletteOpen, setPaletteOpen] = useState(false)
  // Bumped when the backend settles a recording it recovered at launch, so
  // every list remounts and shows the new state.
  const [dataVersion, setDataVersion] = useState(0)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const [focusTitle, setFocusTitle] = useState(0)
  const [collapsed, setCollapsed] = useState(
    () => window.localStorage.getItem(SIDEBAR_KEY) === "collapsed"
  )
  // The intro covers the first paint, including the settings read.
  const [splash, setSplash] = useState(() => !splashPlayed())
  // True only after the OS accepts the effect. A refused effect must fall back
  // to the opaque surface, or the window turns into a washed-out grey.
  const [materialApplied, setMaterialApplied] = useState(false)

  const settings = useQuery(api.getSettings, [])
  const languages = useQuery(api.languages, [])
  const platform = useQuery(api.platform, [])
  const recording = useRecording()
  const os = platform.data
  const windowStyle = settings.data?.windowStyle ?? "classic"
  // Glass asks the OS for a material. Only macOS and Windows have one, so the
  // setting falls back to the opaque surface elsewhere instead of a broken window.
  const glassSupported = os === "macos" || os === "windows"
  const materialEnabled = windowStyle === "glass" && glassSupported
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

  useCalendarReminders(settings.data, recording.status.active)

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
    root.dataset.contrast = highContrast ? "high" : "normal"
    root.dataset.motion = reduceMotion ? "reduce" : "full"
  }, [accent, fontSize, dyslexicFont, highContrast, reduceMotion])

  useEffect(() => {
    document.documentElement.dataset.material = materialApplied ? "on" : "off"
  }, [materialApplied])

  useEffect(() => {
    if (!isDesktopShell()) {
      return
    }
    // The webview's own Reload and Inspect Element menu is leftover chrome.
    return suppressWebviewMenu()
  }, [])

  useEffect(() => {
    if (!isDesktopShell()) {
      return
    }
    const win = getCurrentWindow()
    const apply = async () => {
      if (!materialEnabled) {
        setMaterialApplied(false)
        try {
          await win.clearEffects()
        } catch {
          // Nothing was applied; nothing to clear.
        }
        return
      }
      try {
        if (os === "macos") {
          await win.setEffects({
            effects: [Effect.LiquidGlassRegular, Effect.UnderWindowBackground],
            state: EffectState.FollowsWindowActiveState,
          })
        } else if (os === "windows") {
          await win.setEffects({ effects: [Effect.Mica, Effect.Acrylic] })
        } else {
          setMaterialApplied(false)
          return
        }
        setMaterialApplied(true)
      } catch (error) {
        // Denied or unsupported: keep the solid theme.
        console.warn("Window material unavailable", error)
        setMaterialApplied(false)
      }
    }
    void apply()
  }, [materialEnabled, os])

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

  const navigate = useCallback((next: View) => {
    setView(next)
    setPaletteOpen(false)
    setShortcutsOpen(false)
  }, [])
  useEffect(() => {
    if (recording.status.active) {
      return
    }
    let stopped = false
    const check = async () => {
      try {
        const found = await api.detectMeeting()
        if (!found || stopped || recording.status.active) {
          return
        }
        toast(t("settings.meetingPromptTitle"), {
          description: t("settings.meetingPromptBody", { app: found.app }),
          action: {
            label: t("settings.meetingPromptAction"),
            onClick: () => {
              const current = settings.data
              void recording.start({
                title: found.window || found.app,
                app: found.app,
                language: current?.meetingLanguage ?? null,
                mic: current?.recordMic ?? true,
                system: current?.recordSystem ?? true,
              })
            },
          },
          duration: 15000,
        })
      } catch {
        // Detection unavailable; the next tick retries quietly.
      }
    }
    void check()
    const timer = window.setInterval(() => void check(), 60_000)
    return () => {
      stopped = true
      window.clearInterval(timer)
    }
  }, [recording.status.active, navigate, t])

  const toggleSidebar = useCallback(
    () => setCollapsed((current) => !current),
    []
  )

  const newRecording = useCallback(() => {
    navigate({ name: "record" })
    setFocusTitle((value) => value + 1)
  }, [navigate])

  const stopAndOpen = useCallback(async () => {
    const result = await recording.stop()
    if (!result) {
      return
    }
    setView({ name: "meeting", id: result.meeting.id })
  }, [recording])

  const runSetup = useCallback(async () => {
    if (!settings.data) {
      return
    }
    await saveSettings({ ...settings.data, onboarded: false })
  }, [saveSettings, settings.data])

  const showOnboarding = Boolean(settings.data && !settings.data.onboarded)

  const handleMenu = useCallback(
    (id: string) => {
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
        case "about":
          break
        case "nav-record":
          navigate({ name: "record" })
          break
        case "nav-meetings":
          navigate({ name: "meetings" })
          break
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
      recording.status.active,
      stopAndOpen,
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
    if (showOnboarding) {
      return undefined
    }
    const unlisten = listen<string>("menu", (event) =>
      handleMenu(event.payload)
    )
    return () => {
      void unlisten.then((stop) => stop())
    }
  }, [handleMenu, showOnboarding])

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
      { combo: "mod+n", allowInInput: true, run: newRecording },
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
    !showOnboarding
  )

  const splashLayer = splash ? (
    <Splash
      onDone={() => {
        markSplashPlayed()
        setSplash(false)
      }}
    />
  ) : null

  if (showOnboarding && settings.data) {
    return (
      <div className="relative flex h-svh w-full items-center justify-center overflow-hidden bg-background">
        {splashLayer}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(55%_55%_at_50%_0%,var(--accent),transparent_72%)] opacity-60"
        />
        <Onboarding
          settings={settings.data}
          languages={languages.data ?? []}
          onDone={async (next) => {
            await saveSettings(next)
          }}
        />
      </div>
    )
  }

  return (
    <>
      {splashLayer}
      <AppShell
        view={view}
        onNavigate={navigate}
        collapsed={collapsed}
        onToggleSidebar={toggleSidebar}
        onPalette={() => setPaletteOpen(true)}
        material={materialApplied}
        recordingActive={recording.status.active}
      >
        <div key={dataVersion} className="contents">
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
              onSaved={(meetingId) =>
                setView({ name: "meeting", id: meetingId })
              }
              onSettings={saveSettings}
              onOpenMeeting={(id) => setView({ name: "meeting", id })}
              onOpenModels={() => {
                window.localStorage.setItem("muesli:settings-tab", "models")
                navigate({ name: "settings" })
              }}
              onOpenAi={() => {
                window.localStorage.setItem("muesli:settings-tab", "general")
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
              onRecord={newRecording}
              folderId={view.folderId}
            />
          ) : null}

          {settings.data && view.name === "meeting" ? (
            <Suspense
              fallback={
                <div className="p-8 text-sm text-muted-foreground">
                  {t("common.loading")}…
                </div>
              }
            >
              <MeetingView
                key={view.id}
                meetingId={view.id}
                languages={languages.data ?? []}
                onBack={() => navigate({ name: "meetings" })}
              />
            </Suspense>
          ) : null}

          {settings.data && view.name === "notes" ? <NotesView /> : null}

          {settings.data && view.name === "chat" ? (
            <div
              className={`animate-rise mx-auto flex h-full min-h-0 w-full flex-col px-6 py-8 ${
                settings.data.chatWidth === "wide" ? "max-w-5xl" : "max-w-3xl"
              }`}
            >
              <div className="min-h-0 flex-1">
                <ChatPanel
                  fill
                  settings={settings.data}
                  onSettings={saveSettings}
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
      {showOnboarding && settings.data ? (
        <Onboarding
          settings={settings.data}
          languages={languages.data ?? []}
          onDone={async (next) => {
            await saveSettings(next)
          }}
        />
      ) : null}
    </>
  )
}

export default App
