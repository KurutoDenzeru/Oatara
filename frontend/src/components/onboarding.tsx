import { useCallback, useEffect, useRef, useState } from "react"
import {
  CalendarDays,
  BadgeCheck,
  Check,
  Mic,
  Loader2,
  Languages,
  FlaskConical,
  ListChecks,
  MonitorSpeaker,
  ShieldCheck,
} from "lucide-react"
import { toast } from "sonner"
import { useTranslation } from "react-i18next"

import { AiProviderFields } from "@/components/ai-provider-fields"
import { ModelPanel } from "@/components/model-panel"
import { AsrModelsList } from "@/components/asr-market"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Combobox } from "@/components/ui/combobox"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Switch } from "@/components/ui/switch"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { useQuery } from "@/hooks/use-query"
import { ACP_AGENTS, TOP_AGENT_IDS, applyProviderSelection } from "@/lib/ai"
import { api, events } from "@/lib/api"
import { UI_LANGUAGES } from "@/i18n"
import { cn } from "@/lib/utils"
import type { Family, Language, Settings } from "@/lib/types"
import { OataraMark } from "@/components/oatara-mark"

interface OnboardingProps {
  settings: Settings
  languages: Language[]
  onDone: (next: Settings) => Promise<void>
}

const STEP_KEYS = [
  "onboarding.steps.welcome",
  "onboarding.steps.access",
  "onboarding.steps.model",
  "onboarding.steps.notes",
  "onboarding.steps.calendar",
  "onboarding.steps.done",
]

export function Onboarding({ settings, languages, onDone }: OnboardingProps) {
  const { t } = useTranslation()
  const models = useQuery(api.models, [])
  const permissions = useQuery(api.permissions, [])
  const microphones = useQuery(api.microphones, [])
  const calendar = useQuery(api.calendarStatus, [])
  const [calendarBusy, setCalendarBusy] = useState(false)

  const connectCalendar = useCallback(async () => {
    setCalendarBusy(true)
    const toastId = toast.loading(t("settings.calendarRequesting"))
    try {
      const status = await api.requestCalendarAccess()
      calendar.setData(status)
      if (status.state === "granted") {
        toast.success(t("settings.calendarConnected"), { id: toastId })
      } else if (status.state === "notDetermined") {
        toast.error(t("settings.calendarNoBundle"), { id: toastId })
      } else {
        toast.error(t("settings.calendarDenied"), { id: toastId })
      }
    } catch (failure) {
      toast.error(t("settings.calendarDenied"), {
        id: toastId,
        description: String(failure),
      })
    } finally {
      setCalendarBusy(false)
    }
  }, [calendar, t])
  const [step, setStep] = useState(0)
  const accessStep = useRef<HTMLDivElement | null>(null)
  const autoAsked = useRef(false)
  const [draft, setDraft] = useState<Settings>(() => localised(settings))

  const [consent, setConsent] = useState(false)
  const [installing, setInstalling] = useState<{
    family: string
    done: number
    total: number
  } | null>(null)
  const [testingAi, setTestingAi] = useState(false)
  const [aiTest, setAiTest] = useState<{ ok: boolean; text: string } | null>(
    null
  )
  const [testingAsr, setTestingAsr] = useState(false)
  const [asrTest, setAsrTest] = useState<{ ok: boolean; text: string } | null>(
    null
  )
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // The onboarding window loads once at startup, often while hidden.
  // Refetch on focus and on entering the model step so installs and
  // uninstalls made in Settings show here right away.
  const reloadModels = models.reload
  useEffect(() => {
    if (step === 2) {
      reloadModels()
    }
  }, [step, reloadModels])
  useEffect(() => {
    const refetch = () => reloadModels()
    window.addEventListener("focus", refetch)
    document.addEventListener("visibilitychange", refetch)
    return () => {
      window.removeEventListener("focus", refetch)
      document.removeEventListener("visibilitychange", refetch)
    }
  }, [reloadModels])
  // Show the OS prompt on arrival instead of waiting for a click. macOS only
  // ever asks once, so this is exactly the moment it should happen.
  // Prefer the agents this Mac can already run. Nothing is downloaded here.
  useEffect(() => {
    let alive = true
    api.detectAgents(ACP_AGENTS.map((agent) => agent.detect)).then(
      (flags) => {
        if (!alive) {
          return
        }
        const found: Record<string, boolean> = {}
        ACP_AGENTS.forEach((agent, index) => {
          found[agent.id] = flags[index] === true
        })
        setDraft((current) => {
          if (current.agentsConfigured) {
            return current
          }
          const installedIds = ACP_AGENTS.filter(
            (agent) => found[agent.id]
          ).map((agent) => agent.id)
          const enabled =
            installedIds.length > 0 ? installedIds : [...TOP_AGENT_IDS]
          const command = ACP_AGENTS.find((agent) =>
            enabled.includes(agent.id)
          )?.command
          return {
            ...current,
            enabledAgents: enabled,
            agentsConfigured: false,
            aiAcpCommand: command ?? current.aiAcpCommand,
          }
        })
      },
      () => {}
    )
    return () => {
      alive = false
    }
  }, [])

  useEffect(() => {
    if (step !== 1 || autoAsked.current) {
      return
    }
    autoAsked.current = true
    const missing = permissions.data && !permissions.data.screenRecording
    if (!missing) {
      return
    }
    // This command shows the OS prompt and, when macOS already recorded a
    // decision, opens the matching System Settings pane instead.
    void api.openScreenRecordingSettings().then(
      (next) => permissions.setData(next),
      () => {}
    )
  }, [step, permissions])

  useEffect(() => {
    const unlisten = events.modelProgress((payload) => {
      setInstalling({
        family: payload.family,
        done: payload.done,
        total: payload.total,
      })
    })
    return () => {
      void unlisten.then((stop) => stop())
    }
  }, [])

  const language = languages.find(
    (entry) => entry.code === draft.meetingLanguage
  )
  const family: Family = language?.family ?? "whisper"
  const model = models.data?.find((entry) => entry.family === family)
  const install = useCallback(
    async (target: Family) => {
      setError(null)
      setAsrTest(null)
      setInstalling({ family: target, done: 0, total: 0 })
      try {
        models.setData(await api.installModel(target))
        toast.success(t("settings.installDone"))
      } catch (failure) {
        setError(String(failure))
        toast.error(t("settings.installFailed"), {
          description: String(failure),
        })
      } finally {
        setInstalling(null)
      }
    },
    [models, t]
  )

  const runAiTest = useCallback(async () => {
    setTestingAi(true)
    setAiTest(null)
    try {
      const answer = await api.testAi(draft)
      setAiTest({ ok: true, text: `${t("settings.aiTestOk")}: ${answer}` })
      toast.success(t("settings.aiTestOk"), { description: answer })
    } catch (failure) {
      setAiTest({ ok: false, text: String(failure) })
      toast.error(t("settings.aiTestFailed"), {
        description: String(failure),
      })
    } finally {
      setTestingAi(false)
    }
  }, [draft, t])

  const runAsrTest = useCallback(async () => {
    setTestingAsr(true)
    setAsrTest(null)
    try {
      const wav = await recordTestClipBase64()
      const text = await api.testAsr(draft, wav)
      if (!text.trim()) {
        setAsrTest({ ok: false, text: "" })
        toast.error(t("charts.empty"))
        return
      }
      setAsrTest({ ok: true, text })
      toast.success(t("settings.aiTestOk"), { description: text })
    } catch (failure) {
      setAsrTest({ ok: false, text: "" })
      toast.error(failure instanceof Error ? failure.message : String(failure))
    } finally {
      setTestingAsr(false)
    }
  }, [draft, t])

  const finish = useCallback(
    async (extra: Partial<Settings>) => {
      setBusy(true)
      setError(null)
      try {
        await onDone({ ...draft, onboarded: true, ...extra })
      } catch (failure) {
        setError(String(failure))
        toast.error(t("settings.saveFailed"), {
          description: String(failure),
        })
        setBusy(false)
      }
    },
    [draft, onDone, t]
  )

  const testingStep = step === 2 ? testingAsr : testingAi
  const passedStep = step === 2 ? asrTest?.ok === true : aiTest?.ok === true

  return (
    <div className="flex max-h-[92svh] min-h-0 flex-col bg-background">
      <span className="sr-only">{t("onboarding.progress")}</span>
      <span className="sr-only">{t("onboarding.welcome.body")}</span>

      <header className="flex shrink-0 items-center justify-between gap-3 border-b border-border/70 px-5 py-3.5">
        <div className="flex items-center gap-2.5">
          <OataraMark className="size-7" />
          <span className="font-serif text-lg">{t("app.name")}</span>
        </div>
        <div
          className="flex items-center gap-1.5"
          aria-label={t("onboarding.progress")}
        >
          {STEP_KEYS.map((key, index) => (
            <span
              key={key}
              className={cn(
                "h-1.5 rounded-full transition-all",
                index === step
                  ? "w-5 bg-foreground"
                  : index < step
                    ? "w-1.5 bg-foreground/40"
                    : "w-1.5 bg-border"
              )}
            />
          ))}
        </div>
        <button
          type="button"
          onClick={() => void finish({})}
          disabled={busy}
          className="text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
        >
          {t("onboarding.skip")}
        </button>
      </header>

      <div
        key={step}
        className="animate-rise mx-auto min-h-0 w-full flex-1 overflow-y-auto px-6 py-6"
      >
        {step === 0 ? (
          <div className="space-y-5">
            <h1 className="font-serif text-3xl leading-[1.05] tracking-[-0.015em]">
              {t("onboarding.welcome.title")}
            </h1>
            <p className="max-w-[52ch] text-sm leading-relaxed text-muted-foreground">
              {t("onboarding.welcome.body")}
            </p>
            <ul className="space-y-3 pt-1">
              <Point
                icon={<ShieldCheck />}
                title={t("onboarding.welcome.point1")}
              />
              <Point
                icon={<Languages />}
                title={t("onboarding.welcome.point2")}
              />
              <Point
                icon={<ListChecks />}
                title={t("onboarding.welcome.point3")}
              />
            </ul>
          </div>
        ) : null}

        {step === 1 ? (
          <div className="space-y-5" ref={accessStep}>
            <h1 className="font-serif text-3xl leading-[1.1] font-normal tracking-[-0.01em]">
              {t("onboarding.access.title")}
            </h1>
            <p className="max-w-[52ch] text-sm leading-relaxed text-muted-foreground">
              {t("onboarding.access.body")}
            </p>

            <div className="divide-y divide-border/70 rounded-xl border border-border/70">
              <div className="flex flex-wrap items-center justify-between gap-3 p-4">
                <div className="flex min-w-0 items-start gap-3">
                  <MonitorSpeaker
                    className="mt-0.5 size-4 text-muted-foreground"
                    strokeWidth={1.75}
                  />
                  <div>
                    <p className="text-sm font-medium">
                      {t("onboarding.access.screen")}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {permissions.data?.screenRecording
                        ? t("onboarding.access.granted")
                        : t("onboarding.access.missing")}
                    </p>
                  </div>
                </div>
                {permissions.data?.screenRecording ? (
                  <Badge variant="secondary" className="gap-1 text-2xs">
                    <BadgeCheck className="size-3.5" strokeWidth={2} />
                    {t("onboarding.access.granted")}
                  </Badge>
                ) : (
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={async () => {
                        permissions.setData(
                          await api.openScreenRecordingSettings()
                        )
                      }}
                    >
                      {t("record.permissionGrant")}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={async () => {
                        permissions.setData(
                          await api.openScreenRecordingSettings()
                        )
                      }}
                    >
                      {t("record.permissionRecheck")}
                    </Button>
                  </div>
                )}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 p-4">
                <div className="flex min-w-0 items-start gap-3">
                  <Mic
                    className="mt-0.5 size-4 text-muted-foreground"
                    strokeWidth={1.75}
                  />
                  <div>
                    <p className="text-sm font-medium">
                      {t("settings.microphone")}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {permissions.data?.microphone
                        ? t("onboarding.access.granted")
                        : t("onboarding.access.missing")}
                    </p>
                  </div>
                </div>
                {permissions.data?.microphone ? (
                  <Badge variant="secondary" className="gap-1 text-2xs">
                    <BadgeCheck className="size-3.5" strokeWidth={2} />
                    {t("onboarding.access.granted")}
                  </Badge>
                ) : (
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={async () => {
                        await api.requestMicrophoneAccess()
                        permissions.reload()
                      }}
                    >
                      {t("record.permissionGrant")}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={permissions.reload}
                    >
                      {t("record.permissionRecheck")}
                    </Button>
                  </div>
                )}
              </div>

              <div className="grid gap-4 p-4 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="onboarding-mic">
                    {t("settings.microphone")}
                  </FieldLabel>
                  <Select
                    value={
                      draft.micDevice &&
                      (microphones.data ?? []).includes(draft.micDevice)
                        ? draft.micDevice
                        : "default"
                    }
                    onValueChange={(value) =>
                      setDraft({
                        ...draft,
                        micDevice: value === "default" ? null : value,
                      })
                    }
                  >
                    <SelectTrigger id="onboarding-mic" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="default">
                        {t("settings.systemDefault")}
                      </SelectItem>
                      {(microphones.data ?? []).map((name) => (
                        <SelectItem key={name} value={name}>
                          {name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
                <Field>
                  <FieldLabel htmlFor="onboarding-language">
                    {t("settings.meetingLanguage")}
                  </FieldLabel>
                  <Combobox
                    id="onboarding-language"
                    value={draft.meetingLanguage}
                    onChange={(value) =>
                      setDraft({ ...draft, meetingLanguage: value })
                    }
                    options={[
                      { value: "auto", label: t("meeting.languageAuto") },
                      ...languages.map((entry) => ({
                        value: entry.code,
                        label: entry.label,
                      })),
                    ]}
                    aria-label={t("settings.meetingLanguage")}
                  />
                </Field>
              </div>
            </div>

            {microphones.data && microphones.data.length === 0 ? (
              <p className="text-xs text-destructive">
                {t("record.permissionMic")}
              </p>
            ) : null}
          </div>
        ) : null}

        {step === 2 ? (
          <div className="space-y-5">
            <h1 className="font-serif text-3xl leading-[1.1] font-normal tracking-[-0.01em]">
              {t("onboarding.model.title")}
            </h1>
            <p className="max-w-[52ch] text-sm leading-relaxed text-muted-foreground">
              {t("onboarding.model.body")}
            </p>

            <AsrModelsList
              families={models.data ?? []}
              installing={installing}
              onInstall={(target) => void install(target)}
              recommendedFamily={family}
            />

            <p className="text-xs text-muted-foreground">
              {t("onboarding.model.skip")}
            </p>
          </div>
        ) : null}

        {step === 3 ? (
          <div className="space-y-5">
            <h1 className="font-serif text-3xl leading-[1.1] font-normal tracking-[-0.01em]">
              {t("onboarding.notes.title")}
            </h1>
            <p className="max-w-[52ch] text-sm leading-relaxed text-muted-foreground">
              {t("onboarding.notes.body")}
            </p>

            <AiProviderFields
              draft={draft}
              onChange={setDraft}
              idPrefix="onboarding"
              headerAccessory={
                <ModelPanel
                  label={t("settings.aiActiveModel")}
                  settings={draft}
                  triggerClassName="h-8 gap-1.5 rounded-full border border-input bg-transparent px-3.5 text-xs hover:bg-accent/60"
                  onSelect={async ({ provider, command, modelId }) => {
                    setAiTest(null)
                    setDraft(
                      provider === "acp"
                        ? {
                            ...draft,
                            aiProvider: "acp" as const,
                            aiAcpCommand: command ?? draft.aiAcpCommand,
                            aiModel: modelId,
                          }
                        : applyProviderSelection(draft, provider, modelId)
                    )
                  }}
                  onEffort={async (effort) =>
                    setDraft({ ...draft, thinkingEffort: effort })
                  }
                  onFavorites={async (favorites) =>
                    setDraft({ ...draft, favoriteModels: favorites })
                  }
                />
              }
            />

            <FieldDescription>
              {t("onboarding.notes.optional")}
            </FieldDescription>
          </div>
        ) : null}

        {step === 4 ? (
          <div className="space-y-5">
            <h1 className="font-serif text-3xl leading-[1.1] font-normal tracking-[-0.01em]">
              {t("onboarding.calendar.title")}
            </h1>
            <p className="max-w-[52ch] text-sm leading-relaxed text-muted-foreground">
              {t("onboarding.calendar.body")}
            </p>

            <label className="flex items-start justify-between gap-4 rounded-xl border border-border/70 p-4">
              <span>
                <span className="block text-sm font-medium">
                  {t("onboarding.calendar.toggle")}
                </span>
                <span className="block text-xs leading-relaxed text-muted-foreground">
                  {t("onboarding.calendar.toggleHint")}
                </span>
              </span>
              <Switch
                checked={draft.calendarEnabled}
                onCheckedChange={(value) =>
                  setDraft({ ...draft, calendarEnabled: value })
                }
                aria-label={t("onboarding.calendar.toggle")}
              />
            </label>

            {draft.calendarEnabled ? (
              <CalendarPermission
                current={calendar.data}
                onConnect={connectCalendar}
                busy={calendarBusy}
              />
            ) : (
              <p className="text-xs text-muted-foreground">
                {t("onboarding.calendar.skipped")}
              </p>
            )}

            <p className="text-xs text-muted-foreground">
              {t("onboarding.calendar.later")}
            </p>
          </div>
        ) : null}

        {step === 5 ? (
          <div className="space-y-5">
            <h1 className="font-serif text-3xl leading-[1.1] font-normal tracking-[-0.01em]">
              {t("onboarding.done.title")}
            </h1>
            <p className="max-w-[52ch] text-sm leading-relaxed text-muted-foreground">
              {t("onboarding.done.body")}
            </p>

            <ul className="divide-y divide-border/70 rounded-xl border border-border/70 text-sm">
              <SummaryRow
                label={t("onboarding.access.screen")}
                value={
                  permissions.data?.screenRecording
                    ? t("onboarding.access.granted")
                    : t("onboarding.access.later")
                }
              />
              <SummaryRow
                label={t("settings.meetingLanguage")}
                value={language?.label ?? draft.meetingLanguage.toUpperCase()}
              />
              <SummaryRow
                label={t("settings.models")}
                value={
                  model?.installed
                    ? t("settings.modelInstalled")
                    : t("onboarding.access.later")
                }
              />
            </ul>

            <label className="flex items-start gap-3 rounded-xl border border-border/70 p-4">
              <Checkbox
                checked={consent}
                onCheckedChange={(checked) => setConsent(checked === true)}
                aria-label={t("onboarding.consent")}
                className="mt-0.5"
              />
              <span className="text-xs leading-relaxed text-muted-foreground">
                {t("onboarding.consent")}
              </span>
            </label>
          </div>
        ) : null}

        {error ? (
          <p className="mt-4 text-xs text-destructive" role="alert">
            {error}
          </p>
        ) : null}
      </div>

      <footer className="flex shrink-0 items-center justify-between gap-3 border-t border-border/70 px-5 py-3">
        <Button
          variant="ghost"
          disabled={step === 0 || busy}
          onClick={() => setStep((current) => Math.max(0, current - 1))}
        >
          {t("onboarding.back")}
        </Button>
        <div className="flex items-center gap-3">
          {step === 2 || step === 3 ? (
            <div className="flex items-center overflow-hidden rounded-full bg-primary text-primary-foreground">
              <Button
                variant="ghost"
                className="h-9 rounded-none border-r border-primary-foreground/25 px-4 text-primary-foreground hover:bg-primary-foreground/10 hover:text-primary-foreground"
                disabled={testingStep}
                onClick={() => void (step === 2 ? runAsrTest() : runAiTest())}
              >
                {testingStep ? (
                  <Loader2
                    className="size-3.5 animate-spin"
                    strokeWidth={1.75}
                  />
                ) : (
                  <FlaskConical className="size-3.5" strokeWidth={1.75} />
                )}
                {t("settings.aiTest")}
              </Button>
              <Button
                variant="ghost"
                className="h-9 rounded-none px-4 text-primary-foreground hover:bg-primary-foreground/10 hover:text-primary-foreground"
                disabled={!passedStep}
                onClick={() =>
                  setStep((current) =>
                    Math.min(STEP_KEYS.length - 1, current + 1)
                  )
                }
              >
                {t("onboarding.continue")}
              </Button>
            </div>
          ) : step === 5 ? (
            <Button
              disabled={!consent || busy}
              onClick={() => void finish({ consentSeen: true })}
            >
              {t("onboarding.finish")}
            </Button>
          ) : (
            <Button
              onClick={() =>
                setStep((current) =>
                  Math.min(STEP_KEYS.length - 1, current + 1)
                )
              }
            >
              {t("onboarding.continue")}
            </Button>
          )}
        </div>
      </footer>
    </div>
  )
}

/** Records three seconds from the mic and returns a mono WAV as base64. */
async function recordTestClipBase64(): Promise<string> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
  try {
    const recorder = new MediaRecorder(stream)
    const chunks: Blob[] = []
    recorder.addEventListener("dataavailable", (event) => {
      if (event.data.size > 0) {
        chunks.push(event.data)
      }
    })
    const stopped = new Promise<Blob>((resolve) => {
      recorder.addEventListener("stop", () => {
        resolve(new Blob(chunks, { type: recorder.mimeType }))
      })
    })
    recorder.start()
    await new Promise((resolve) => setTimeout(resolve, 3000))
    recorder.stop()
    const blob = await stopped
    const context = new AudioContext()
    try {
      return wavBase64(await context.decodeAudioData(await blob.arrayBuffer()))
    } finally {
      void context.close()
    }
  } finally {
    for (const track of stream.getTracks()) {
      track.stop()
    }
  }
}

function wavBase64(audio: AudioBuffer): string {
  const source = audio.getChannelData(0)
  const sampleRate = audio.sampleRate
  const bytes = new Uint8Array(44 + source.length * 2)
  const view = new DataView(bytes.buffer)
  const writeText = (offset: number, text: string) => {
    for (let index = 0; index < text.length; index++) {
      bytes[offset + index] = text.charCodeAt(index)
    }
  }
  writeText(0, "RIFF")
  view.setUint32(4, 36 + source.length * 2, true)
  writeText(8, "WAVEfmt ")
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  writeText(36, "data")
  view.setUint32(40, source.length * 2, true)
  for (let index = 0; index < source.length; index++) {
    const sample = Math.max(-1, Math.min(1, source[index]))
    view.setInt16(
      44 + index * 2,
      sample < 0 ? sample * 0x8000 : sample * 0x7fff,
      true
    )
  }
  let binary = ""
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000))
  }
  return btoa(binary)
}

/** Permission state for the calendar step: one line, one button. */
function CalendarPermission({
  current,
  onConnect,
  busy,
}: {
  current: { state: string } | null
  onConnect: () => Promise<void>
  busy: boolean
}) {
  const { t } = useTranslation()
  if (current?.state === "granted") {
    return (
      <p className="flex items-center gap-2 text-sm text-success">
        <Check className="size-4" strokeWidth={2} />
        {t("settings.calendarConnected")}
      </p>
    )
  }
  if (current?.state === "unsupported") {
    return (
      <p className="text-xs text-muted-foreground">
        {t("settings.calendarUnsupported")}
      </p>
    )
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        size="sm"
        variant="outline"
        disabled={busy}
        onClick={() => void onConnect()}
      >
        <CalendarDays className="size-3.5" strokeWidth={1.75} />
        {busy
          ? t("settings.calendarRequesting")
          : t("settings.calendarConnect")}
      </Button>
      {current?.state === "denied" ? (
        <Button
          size="sm"
          variant="ghost"
          onClick={() => void api.openCalendarSettings()}
        >
          {t("settings.calendarOpen")}
        </Button>
      ) : null}
    </div>
  )
}

function Point({ icon, title }: { icon: React.ReactNode; title: string }) {
  return (
    <li className="flex items-start gap-2.5 text-sm leading-relaxed">
      <span className="mt-0.5 shrink-0 text-muted-foreground [&_svg]:size-4">
        {icon}
      </span>
      <span>{title}</span>
    </li>
  )
}

function SummaryRow({ label, value }: { label: string; value: string }) {
  return (
    <li className="flex items-center justify-between gap-3 px-4 py-2.5">
      <span className="text-muted-foreground">{label}</span>
      <span className="truncate font-medium">{value}</span>
    </li>
  )
}

/**
 * Start both languages from the OS locale. The meeting language only moves when
 * it is still the shipped default, so a returning user keeps their choice.
 */
function localised(settings: Settings): Settings {
  const raw = navigator.language.toLowerCase().split("-")[0]
  const language = raw === "fil" ? "tl" : raw
  const meetingSupported = [
    "en",
    "es",
    "hi",
    "ja",
    "ko",
    "zh",
    "fr",
    "de",
    "pt",
    "it",
  ]
  const uiSupported: string[] = UI_LANGUAGES.map((item) => item.code)
  if (!meetingSupported.includes(language) && !uiSupported.includes(language)) {
    return settings
  }
  return {
    ...settings,
    meetingLanguage:
      settings.meetingLanguage === "en" && meetingSupported.includes(language)
        ? language
        : settings.meetingLanguage,
    uiLanguage: uiSupported.includes(language) ? language : settings.uiLanguage,
  }
}
