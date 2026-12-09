import { useCallback, useEffect, useRef, useState } from "react"
import {
  CalendarDays,
  Check,
  Loader2,
  Languages,
  RefreshCcw,
  Search,
  ListChecks,
  MonitorSpeaker,
  ShieldCheck,
} from "lucide-react"
import { toast } from "sonner"
import { useTranslation } from "react-i18next"

import { AiProviderFields } from "@/components/ai-provider-fields"
import { ModelPanel } from "@/components/model-panel"
import { AsrMarket } from "@/components/asr-market"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Combobox } from "@/components/ui/combobox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Progress } from "@/components/ui/progress"
import { Switch } from "@/components/ui/switch"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { useQuery } from "@/hooks/use-query"
import { ACP_AGENTS, TOP_AGENT_IDS } from "@/lib/ai"
import { api, events } from "@/lib/api"
import { formatBytes } from "@/lib/format"
import { cn } from "@/lib/utils"
import type { Family, Language, Settings } from "@/lib/types"
import { MuesliMark } from "@/components/muesli-mark"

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
  const [modelFilter, setModelFilter] = useState("")

  const connectCalendar = useCallback(async () => {
    setCalendarBusy(true)
    try {
      calendar.setData(await api.requestCalendarAccess())
    } catch (failure) {
      toast.error(t("settings.calendarDenied"), {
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
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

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
  const modelNeedle = modelFilter.trim().toLowerCase()
  const filteredEntries = (models.data ?? []).filter(
    (entry) =>
      !modelNeedle ||
      entry.label.toLowerCase().includes(modelNeedle) ||
      entry.license.toLowerCase().includes(modelNeedle) ||
      entry.family.toLowerCase().includes(modelNeedle)
  )
  const install = useCallback(
    async (target: Family) => {
      setError(null)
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

  return (
    <Dialog open onOpenChange={() => {}}>
      <DialogContent
        showCloseButton={false}
        className="gap-0 overflow-hidden p-0 sm:max-w-[620px]"
        onEscapeKeyDown={(event) => event.preventDefault()}
        onInteractOutside={(event) => event.preventDefault()}
      >
        <DialogTitle className="sr-only">
          {t("onboarding.progress")}
        </DialogTitle>
        <DialogDescription className="sr-only">
          {t("onboarding.welcome.body")}
        </DialogDescription>

        <header className="flex items-center justify-between gap-3 border-b border-border/70 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <MuesliMark className="size-7" />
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
          className="animate-rise max-h-[68vh] overflow-y-auto px-6 py-6"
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
                      <Check className="size-3" strokeWidth={2.5} />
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

              <div className="relative">
                <Search
                  className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
                  strokeWidth={1.75}
                />
                <Input
                  value={modelFilter}
                  onChange={(event) => setModelFilter(event.target.value)}
                  placeholder={t("settings.asrFilter")}
                  aria-label={t("settings.asrFilter")}
                  className="h-8 pl-8 text-xs"
                />
              </div>

              <ScrollArea className="h-[26rem]">
                <div className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border/70">
                  {filteredEntries.map((entry) => {
                    const recommended = entry.family === family
                    const percent =
                      installing?.family === entry.id && installing.total > 0
                        ? Math.round((installing.done / installing.total) * 100)
                        : null
                    return (
                      <div
                        key={entry.id}
                        className="flex flex-wrap items-start justify-between gap-3 p-4"
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="text-sm font-medium">{entry.label}</p>
                            {recommended ? (
                              <Badge variant="secondary" className="text-2xs">
                                {t("onboarding.model.recommended")}
                              </Badge>
                            ) : null}
                          </div>
                          <p className="max-w-[52ch] text-xs leading-relaxed text-muted-foreground">
                            {t(`onboarding.model.tips.${entry.family}`)}
                          </p>
                          <p className="text-2xs text-muted-foreground">
                            {entry.installed
                              ? t("settings.sizeOnDisk", {
                                  size: formatBytes(entry.diskBytes),
                                })
                              : t("settings.sizeDownload", {
                                  size: formatBytes(entry.sizeBytes),
                                })}{" "}
                            · {entry.license}
                          </p>
                          {percent !== null ? (
                            <div className="w-44 space-y-1 pt-1">
                              <Progress value={percent} />
                              <p className="text-2xs text-muted-foreground tabular-nums">
                                {t("settings.installingSize", {
                                  percent,
                                  done: formatBytes(installing?.done ?? 0),
                                  total:
                                    installing && installing.total > 0
                                      ? formatBytes(installing.total)
                                      : "…",
                                })}
                              </p>
                            </div>
                          ) : null}
                        </div>
                        {entry.installed ? (
                          <Badge variant="secondary" className="gap-1 text-2xs">
                            <Check className="size-3" strokeWidth={2.5} />
                            {t("settings.modelInstalled")}
                          </Badge>
                        ) : (
                          <Button
                            size="sm"
                            disabled={installing !== null}
                            onClick={() => void install(entry.family)}
                          >
                            {installing?.family === entry.id
                              ? t("onboarding.model.downloading")
                              : t("settings.install")}
                          </Button>
                        )}
                      </div>
                    )
                  })}
                  {filteredEntries.length === 0 ? (
                    <p className="p-4 text-xs text-muted-foreground">
                      {t("settings.asrFilterEmpty")}
                    </p>
                  ) : null}
                </div>
              </ScrollArea>

              <div className="space-y-3">
                <h2 className="text-sm font-medium">
                  {t("settings.asrMarket")}
                </h2>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {t("settings.asrMarketHint")}
                </p>
                <AsrMarket />
              </div>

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

              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/70 px-4 py-3">
                <span className="text-xs text-muted-foreground">
                  {t("settings.aiActiveModel")}
                </span>
                <ModelPanel
                  label={t("settings.aiActiveModel")}
                  settings={draft}
                  triggerClassName="h-7 rounded-md border border-border/70 bg-background px-2.5 text-xs text-foreground hover:bg-accent"
                  onSelect={async ({ provider, command, modelId }) => {
                    setDraft(
                      provider === "acp"
                        ? {
                            ...draft,
                            aiProvider: "acp" as const,
                            aiAcpCommand: command ?? draft.aiAcpCommand,
                            aiModel: modelId,
                          }
                        : provider === "ollama"
                          ? {
                              ...draft,
                              aiProvider: provider,
                              ollamaModel: modelId,
                            }
                          : { ...draft, aiProvider: provider, aiModel: modelId }
                    )
                  }}
                  onEffort={async (effort) =>
                    setDraft({ ...draft, thinkingEffort: effort })
                  }
                  onFavorites={async (favorites) =>
                    setDraft({ ...draft, favoriteModels: favorites })
                  }
                />
              </div>
              <AiProviderFields
                draft={draft}
                onChange={setDraft}
                idPrefix="onboarding"
              />

              {draft.aiProvider === "ollama" ? null : (
                <div className="flex flex-wrap items-center gap-3">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={testingAi}
                    onClick={() => void runAiTest()}
                  >
                    {testingAi ? (
                      <Loader2
                        className="size-3.5 animate-spin"
                        strokeWidth={1.75}
                      />
                    ) : (
                      <RefreshCcw className="size-3.5" strokeWidth={1.75} />
                    )}
                    {t("settings.aiTest")}
                  </Button>
                  {aiTest ? (
                    <span
                      className={
                        aiTest.ok
                          ? "text-xs text-success"
                          : "text-xs text-destructive"
                      }
                    >
                      {aiTest.text}
                    </span>
                  ) : null}
                </div>
              )}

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
            {step === 5 ? (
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
      </DialogContent>
    </Dialog>
  )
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
  const language = navigator.language.toLowerCase().split("-")[0]
  const supported = ["en", "es", "hi", "ja", "ko", "zh", "fr", "de", "pt", "it"]
  if (!supported.includes(language)) {
    return settings
  }
  return {
    ...settings,
    meetingLanguage:
      settings.meetingLanguage === "en" ? language : settings.meetingLanguage,
    uiLanguage: language === "es" ? "es" : settings.uiLanguage,
  }
}
