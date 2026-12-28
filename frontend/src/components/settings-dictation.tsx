import { useEffect, useState } from "react"
import {
  AlertCircle,
  Copy,
  Loader2,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { ModelMark } from "@/components/brand-icon"
import { Group } from "@/components/settings-group"
import { Button } from "@/components/ui/button"
import { Combobox } from "@/components/ui/combobox"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Kbd, KbdGroup } from "@/components/ui/kbd"
import { Switch } from "@/components/ui/switch"
import { useQuery } from "@/hooks/use-query"
import { api } from "@/lib/api"
import { formatDate } from "@/lib/format"
import type {
  DictationAppFormat,
  Family,
  FamilyStatus,
  Settings,
} from "@/lib/types"
import { shortcutKeys } from "@/lib/shortcut"

interface LanguageOption {
  value: string
  label: string
  hint?: string
}

function ToggleRow({
  label,
  description,
  checked,
  disabled,
  onCheckedChange,
}: {
  label: string
  description: string
  checked: boolean
  disabled?: boolean
  onCheckedChange: (checked: boolean) => void
}) {
  return (
    <label className="flex items-start justify-between gap-4">
      <span className="min-w-0">
        <span className="block text-sm font-medium">{label}</span>
        <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">
          {description}
        </span>
      </span>
      <Switch
        aria-label={label}
        checked={checked}
        disabled={disabled}
        onCheckedChange={onCheckedChange}
        className="mt-0.5"
      />
    </label>
  )
}

function copyHistory(text: string) {
  void navigator.clipboard?.writeText(text).then(
    () => toast.success("Copied to clipboard"),
    () => toast.error("Could not copy the transcript")
  )
}

function formatDuration(ms?: number) {
  if (!ms || ms <= 0) {
    return ""
  }
  if (ms < 1000) {
    return `${Math.max(1, Math.round(ms))}ms`
  }
  const seconds = Math.round(ms / 1000)
  if (seconds < 60) {
    return `${seconds}s`
  }
  const minutes = Math.floor(seconds / 60)
  const rest = seconds % 60
  return rest ? `${minutes}m ${rest}s` : `${minutes}m`
}

function errorMessage(failure: unknown) {
  return String(failure).replace(/^RuntimeError:\s*/, "")
}

export function SettingsDictationTab({
  draft,
  onDraft,
  languageOptions,
  models,
  onOpenModels,
}: {
  draft: Settings
  onDraft: (next: Settings) => void
  languageOptions: LanguageOption[]
  models: FamilyStatus[]
  onOpenModels: () => void
}) {
  const { t, i18n } = useTranslation()
  const status = useQuery(api.dictationStatus, [
    draft.dictationShortcut,
    draft.dictationMode,
    draft.dictationFamily,
    draft.dictationLanguage,
  ])
  const history = useQuery(api.dictationHistory, [])
  const recoveries = useQuery(api.dictationRecoveries, [])
  const telemetry = useQuery(api.dictationTelemetry, [])
  const [busy, setBusy] = useState("")
  const [historyQuery, setHistoryQuery] = useState("")

  const removeHistory = async (id: string) => {
    try {
      await api.deleteDictationHistory(id)
      history.setData((history.data ?? []).filter((item) => item.id !== id))
    } catch (failure) {
      toast.error(errorMessage(failure))
    }
  }

  const clearHistory = async () => {
    try {
      await api.clearDictationHistory()
      history.setData([])
      toast.success("Dictation history cleared")
    } catch (failure) {
      toast.error(errorMessage(failure))
    }
  }

  const retryRecovery = async (id: string) => {
    setBusy(`retry:${id}`)
    try {
      const item = await api.retryDictationRecovery(id)
      recoveries.setData(
        (recoveries.data ?? []).filter((entry) => entry.id !== id)
      )
      history.setData([item, ...(history.data ?? [])])
      toast.success("Dictation recovered")
    } catch (failure) {
      toast.error(errorMessage(failure))
    } finally {
      setBusy("")
    }
  }

  const discardRecovery = async (id: string) => {
    setBusy(`discard:${id}`)
    try {
      await api.discardDictationRecovery(id)
      recoveries.setData(
        (recoveries.data ?? []).filter((entry) => entry.id !== id)
      )
      toast.success("Failed dictation discarded")
    } catch (failure) {
      toast.error(errorMessage(failure))
    } finally {
      setBusy("")
    }
  }

  const retranscribe = async (id: string) => {
    setBusy(`retranscribe:${id}`)
    try {
      const updated = await api.retranscribeDictation(id)
      history.setData(
        (history.data ?? []).map((item) => (item.id === id ? updated : item))
      )
      toast.success("Transcript updated")
    } catch (failure) {
      toast.error(errorMessage(failure))
    } finally {
      setBusy("")
    }
  }

  const snippets = draft.dictationSnippets ?? []
  const appFormats = draft.dictationAppFormats ?? []
  const trustScript = async (index: number) => {
    const script = appFormats[index]?.script?.trim()
    if (!script) {
      return
    }
    try {
      const hash = await api.hashDictationScript(script)
      onDraft({
        ...draft,
        dictationScriptTrust: {
          ...draft.dictationScriptTrust,
          [script]: hash,
        },
      })
      toast.success("Script trusted")
    } catch (failure) {
      toast.error("Could not read script", { description: String(failure) })
    }
  }
  const items = history.data ?? []
  const filteredHistory = historyQuery.trim()
    ? items.filter((item) =>
        item.text.toLowerCase().includes(historyQuery.trim().toLowerCase())
      )
    : items
  const recoveryItems = recoveries.data ?? []
  const stats = telemetry.data
  const modelOverride = draft.dictationFamily ?? null
  const installedModels = models.filter((model) => model.installed)
  const currentModel =
    modelOverride &&
    installedModels.some((model) => model.family === modelOverride)
      ? modelOverride
      : (installedModels[0]?.family ?? "auto")
  const currentShortcut = draft.dictationShortcut || "CmdOrCtrl+Shift+Space"
  const currentShortcutKeys = shortcutKeys(currentShortcut)
  const modelOptions = installedModels.map((model) => ({
    value: model.family,
    label: model.installedLabel ?? model.label,
    icon: <ModelMark family={model.family} className="size-3.5" />,
  }))

  useEffect(() => {
    if (!modelOverride) {
      return
    }
    if (installedModels.some((model) => model.family === modelOverride)) {
      return
    }
    onDraft({
      ...draft,
      dictationFamily: installedModels[0]?.family ?? null,
    })
  }, [draft, installedModels, modelOverride, onDraft])

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-4">
        <Group
          title="Voice input"
          description="How Oatara listens, and which local model writes your words."
        >
          <div className="space-y-5">
            <Field>
              <FieldLabel htmlFor="dictation-mode">Dictation mode</FieldLabel>
              <Combobox
                id="dictation-mode"
                value={draft.dictationMode ?? "system"}
                onChange={(value) =>
                  onDraft({
                    ...draft,
                    dictationMode: value as Settings["dictationMode"],
                  })
                }
                options={[
                  { value: "off", label: "Off" },
                  { value: "in_app", label: "In app only" },
                  { value: "system", label: "System-wide" },
                ]}
                aria-label="Dictation mode"
              />
              <FieldDescription>
                System-wide dictates into other apps while Oatara is in the
                background.
              </FieldDescription>
            </Field>
            <div className="border-t border-border/60 pt-4">
              <ToggleRow
                label="Use a different model for dictation"
                description="Otherwise dictation uses the speech model from General."
                checked={modelOverride != null}
                disabled={installedModels.length === 0 && modelOverride == null}
                onCheckedChange={(value) =>
                  onDraft({
                    ...draft,
                    dictationFamily: value
                      ? (installedModels[0]?.family ?? null)
                      : null,
                  })
                }
              />
            </div>
            {modelOverride != null ? (
              <Field>
                <FieldLabel htmlFor="dictation-model">
                  Dictation model
                </FieldLabel>
                <Combobox
                  id="dictation-model"
                  value={currentModel}
                  onChange={(value) =>
                    onDraft({
                      ...draft,
                      dictationFamily: value as Family,
                    })
                  }
                  options={modelOptions}
                  aria-label="Dictation model"
                />
                <FieldDescription>
                  Installed models run locally on this device.
                </FieldDescription>
                {status.data?.modelError ? (
                  <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs leading-relaxed text-muted-foreground">
                    <AlertCircle
                      className="size-3.5 shrink-0 text-destructive"
                      strokeWidth={2}
                    />
                    {status.data.modelError}
                    <Button
                      type="button"
                      size="xs"
                      variant="link"
                      className="h-auto p-0 text-xs"
                      onClick={onOpenModels}
                    >
                      Open models
                    </Button>
                  </p>
                ) : null}
              </Field>
            ) : null}
            <Field className="border-t border-border/60 pt-4">
              <FieldLabel htmlFor="dictation-language">Language</FieldLabel>
              <Combobox
                id="dictation-language"
                value={draft.dictationLanguage || "auto"}
                onChange={(value) =>
                  onDraft({ ...draft, dictationLanguage: value })
                }
                options={languageOptions}
                aria-label={t("settings.speechLanguage")}
              />
              <FieldDescription>
                Automatic follows the speech language from General.
              </FieldDescription>
            </Field>
          </div>
        </Group>

        <Group
          title="Shortcut and output"
          description="How you trigger dictation, and what happens when you stop."
        >
          <div className="space-y-5">
            <Field>
              <div className="flex items-center justify-between gap-3">
                <FieldLabel htmlFor="dictation-shortcut">Shortcut</FieldLabel>
                <KbdGroup aria-label={t("shortcuts.title")}>
                  {currentShortcutKeys.map((key) => (
                    <Kbd key={key}>{key}</Kbd>
                  ))}
                </KbdGroup>
              </div>
              <Input
                id="dictation-shortcut"
                value={draft.dictationShortcut ?? "CmdOrCtrl+Shift+Space"}
                placeholder="CmdOrCtrl+Shift+Space"
                onChange={(event) =>
                  onDraft({
                    ...draft,
                    dictationShortcut: event.target.value,
                  })
                }
                className="font-mono text-xs"
              />
              <FieldDescription>
                Press once to start and again to stop. <Kbd>Esc</Kbd> cancels.
                The shortcut works in other apps while Oatara is in the
                background.
              </FieldDescription>
              {status.data?.shortcutError ? (
                <p className="text-xs text-destructive" role="alert">
                  {status.data.shortcutError}
                </p>
              ) : null}
            </Field>

            <Field className="border-t border-border/60 pt-4">
              <FieldLabel htmlFor="dictation-paste-last">
                Paste last dictation
              </FieldLabel>
              <Input
                id="dictation-paste-last"
                value={draft.dictationPasteLastShortcut ?? "Alt+Shift+V"}
                placeholder="Alt+Shift+V"
                onChange={(event) =>
                  onDraft({
                    ...draft,
                    dictationPasteLastShortcut: event.target.value,
                  })
                }
                className="font-mono text-xs"
              />
              <FieldDescription>
                Paste the newest saved transcript again in any app. Clear the
                field to turn the shortcut off.
              </FieldDescription>
            </Field>

            <Field className="border-t border-border/60 pt-4">
              <FieldLabel htmlFor="dictation-activation">Activation</FieldLabel>
              <Combobox
                id="dictation-activation"
                value={draft.dictationActivation ?? "toggle"}
                onChange={(value) =>
                  onDraft({
                    ...draft,
                    dictationActivation:
                      value as Settings["dictationActivation"],
                  })
                }
                options={[
                  { value: "toggle", label: "Press to toggle" },
                  { value: "hold", label: "Hold to talk" },
                  {
                    value: "double_tap",
                    label: "Double-tap to start hands-free",
                  },
                ]}
                aria-label="Activation"
              />
              <FieldDescription>
                Hold works in Oatara and system-wide when the system allows it.
                Double-tap works everywhere.
              </FieldDescription>
            </Field>

            <Field className="border-t border-border/60 pt-4">
              <FieldLabel htmlFor="dictation-output">Output</FieldLabel>
              <Combobox
                id="dictation-output"
                value={draft.dictationOutput ?? "paste"}
                onChange={(value) =>
                  onDraft({
                    ...draft,
                    dictationOutput: value as Settings["dictationOutput"],
                  })
                }
                options={[
                  { value: "paste", label: "Paste at cursor" },
                  { value: "note", label: "Save as note" },
                ]}
                aria-label="Output"
              />
              <FieldDescription>
                Voice notes save the transcript as a standalone note instead of
                pasting.
              </FieldDescription>
            </Field>

            <div className="border-t border-border/60 pt-4">
              <ToggleRow
                label="AI cleanup with app context"
                description="Uses your configured AI provider plus the active app window. Keeps raw text if AI is unavailable."
                checked={draft.dictationCleanup ?? false}
                onCheckedChange={(value) =>
                  onDraft({ ...draft, dictationCleanup: value })
                }
              />
            </div>

            <div className="border-t border-border/60 pt-4">
              <ToggleRow
                label="Lower other audio during dictation"
                description="Lowers the default output volume while you dictate and restores it after."
                checked={draft.dictationDuckAudio ?? false}
                onCheckedChange={(value) =>
                  onDraft({ ...draft, dictationDuckAudio: value })
                }
              />
            </div>

            <Field className="border-t border-border/60 pt-4">
              <FieldLabel htmlFor="dictation-tone">AI tone</FieldLabel>
              <Combobox
                id="dictation-tone"
                value={draft.dictationTone || "default"}
                onChange={(value) =>
                  onDraft({
                    ...draft,
                    dictationTone: value === "default" ? "" : value,
                  })
                }
                options={[
                  { value: "default", label: "Keep raw transcript" },
                  { value: "professional", label: "Professional" },
                  { value: "casual", label: "Casual" },
                  { value: "friendly", label: "Friendly" },
                  { value: "concise", label: "Concise" },
                ]}
                aria-label="AI tone"
              />
              <FieldDescription>
                Optional. Uses your configured AI provider. If it is
                unavailable, dictation keeps the raw transcript.
              </FieldDescription>
            </Field>
          </div>
        </Group>
      </div>

      <Group
        title="Voice snippets"
        description="Replace a spoken trigger with saved text."
      >
        <div className="space-y-2">
          {snippets.map((snippet, index) => (
            <div key={index} className="flex items-center gap-2">
              <Input
                aria-label={t("settings.snippetTrigger", {
                  defaultValue: "Snippet trigger",
                })}
                placeholder="Trigger"
                value={snippet.trigger}
                onChange={(event) =>
                  onDraft({
                    ...draft,
                    dictationSnippets: snippets.map((item, itemIndex) =>
                      itemIndex === index
                        ? { ...item, trigger: event.target.value }
                        : item
                    ),
                  })
                }
                className="flex-1 font-mono text-xs"
              />
              <span
                aria-hidden
                className="shrink-0 text-xs text-muted-foreground"
              >
                →
              </span>
              <Input
                aria-label={t("settings.snippetExpansion", {
                  defaultValue: "Snippet expansion",
                })}
                placeholder="Expansion"
                value={snippet.expansion}
                onChange={(event) =>
                  onDraft({
                    ...draft,
                    dictationSnippets: snippets.map((item, itemIndex) =>
                      itemIndex === index
                        ? { ...item, expansion: event.target.value }
                        : item
                    ),
                  })
                }
                className="flex-[2] text-xs"
              />
              <button
                type="button"
                aria-label={t("common.delete")}
                onClick={() =>
                  onDraft({
                    ...draft,
                    dictationSnippets: snippets.filter(
                      (_, itemIndex) => itemIndex !== index
                    ),
                  })
                }
                className="flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                <X className="size-3.5" strokeWidth={2} />
              </button>
            </div>
          ))}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="-ms-2"
            onClick={() =>
              onDraft({
                ...draft,
                dictationSnippets: [
                  ...snippets,
                  { trigger: "", expansion: "" },
                ],
              })
            }
          >
            <Plus className="size-3.5" strokeWidth={1.75} />
            Add snippet
          </Button>
        </div>
      </Group>

      <Group
        title="Failed dictations"
        description="Recordings kept on this device after a transcription error."
      >
        {recoveryItems.length === 0 ? (
          <p className="text-xs text-muted-foreground">No failed dictations.</p>
        ) : (
          <ul className="divide-y divide-border/60">
            {recoveryItems.map((item) => (
              <li
                key={item.id}
                className="flex items-start gap-3 py-3 first:pt-0 last:pb-0"
              >
                <div className="min-w-0 flex-1">
                  <p
                    className="text-sm leading-relaxed break-words"
                    data-selectable
                  >
                    {item.partialText || "No text captured."}
                  </p>
                  <p className="mt-1 text-2xs text-muted-foreground">
                    {item.mode === "system" ? "System" : "In app"} ·{" "}
                    {formatDate(item.createdAt, i18n.language || "en-US")}
                    {item.durationMs
                      ? ` · ${formatDuration(item.durationMs)}`
                      : ""}{" "}
                    · {item.error}
                  </p>
                  {/* oxlint-disable-next-line jsx-a11y/media-has-caption -- dictated audio is paired with its transcript */}
                  <audio
                    controls
                    preload="none"
                    src={`/dictation-audio/${item.id}`}
                    aria-label="Failed dictation recording"
                    className="mt-2 h-8 w-full max-w-md"
                  />
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy === `retry:${item.id}`}
                    onClick={() => void retryRecovery(item.id)}
                  >
                    {busy === `retry:${item.id}` ? (
                      <Loader2
                        className="size-3.5 animate-spin"
                        strokeWidth={1.75}
                      />
                    ) : (
                      <RotateCcw className="size-3.5" strokeWidth={1.75} />
                    )}
                    Retry
                  </Button>
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    aria-label="Discard failed dictation"
                    title="Discard failed dictation"
                    disabled={busy === `discard:${item.id}`}
                    onClick={() => void discardRecovery(item.id)}
                  >
                    <Trash2 className="size-3.5" strokeWidth={1.75} />
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Group>

      <Group
        title="Output steps"
        description="Run matching steps in order. Scripts read text on stdin and return text on stdout."
      >
        <div className="space-y-2">
          {appFormats.map((format, index) => (
            <div
              key={index}
              className="flex flex-wrap items-center gap-2 rounded-lg border border-border/60 p-2"
            >
              <Input
                aria-label="App name or bundle id"
                placeholder="Slack or com.tinyspeck.slackmacgap"
                value={format.app}
                onChange={(event) =>
                  onDraft({
                    ...draft,
                    dictationAppFormats: appFormats.map((item, itemIndex) =>
                      itemIndex === index
                        ? { ...item, app: event.target.value }
                        : item
                    ),
                  })
                }
                className="min-w-40 flex-1 font-mono text-xs"
              />
              <Combobox
                value={format.style}
                onChange={(value) =>
                  onDraft({
                    ...draft,
                    dictationAppFormats: appFormats.map((item, itemIndex) =>
                      itemIndex === index
                        ? {
                            ...item,
                            style: value as DictationAppFormat["style"],
                          }
                        : item
                    ),
                  })
                }
                options={[
                  { value: "sentence", label: "Sentence case" },
                  { value: "lower", label: "lowercase" },
                  { value: "upper", label: "UPPERCASE" },
                  { value: "raw", label: "Keep as spoken" },
                  { value: "script", label: "Run script" },
                ]}
                aria-label="Output step"
                className="w-40"
              />
              {format.style === "script" ? (
                <>
                  <Input
                    aria-label="Script path"
                    placeholder="/path/to/script.sh"
                    value={format.script ?? ""}
                    onChange={(event) =>
                      onDraft({
                        ...draft,
                        dictationAppFormats: appFormats.map((item, itemIndex) =>
                          itemIndex === index
                            ? { ...item, script: event.target.value }
                            : item
                        ),
                      })
                    }
                    className="min-w-48 flex-1 font-mono text-xs"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={!format.script?.trim()}
                    title="Changing the script file later requires trust again"
                    onClick={() => void trustScript(index)}
                  >
                    {format.script &&
                    draft.dictationScriptTrust?.[format.script.trim()]
                      ? "Trusted"
                      : "Trust script"}
                  </Button>
                </>
              ) : null}
              <button
                type="button"
                aria-label={t("common.delete")}
                onClick={() =>
                  onDraft({
                    ...draft,
                    dictationAppFormats: appFormats.filter(
                      (_, itemIndex) => itemIndex !== index
                    ),
                  })
                }
                className="flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                <X className="size-3.5" strokeWidth={2} />
              </button>
            </div>
          ))}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="-ms-2"
            onClick={() =>
              onDraft({
                ...draft,
                dictationAppFormats: [
                  ...appFormats,
                  { app: "", style: "sentence" },
                ],
              })
            }
          >
            <Plus className="size-3.5" strokeWidth={1.75} />
            Add output step
          </Button>
        </div>
      </Group>

      <Group
        title="Dictation history"
        description="Finished transcripts stay on this device."
      >
        <div className="space-y-5">
          <div className="space-y-4">
            <ToggleRow
              label="Save dictation history"
              description="Keep finished transcripts on this device only."
              checked={draft.dictationHistory ?? true}
              onCheckedChange={(value) =>
                onDraft({ ...draft, dictationHistory: value })
              }
            />
            {draft.dictationHistory !== false ? (
              <>
                <div className="flex items-center gap-2">
                  <label
                    htmlFor="dictation-history-days"
                    className="text-xs text-muted-foreground"
                  >
                    Keep history for
                  </label>
                  <Input
                    id="dictation-history-days"
                    type="number"
                    min={1}
                    max={365}
                    value={draft.dictationHistoryDays ?? 30}
                    onChange={(event) => {
                      const days = Math.max(
                        1,
                        Math.min(365, Number(event.target.value) || 30)
                      )
                      onDraft({ ...draft, dictationHistoryDays: days })
                    }}
                    className="h-8 w-20"
                  />
                  <span className="text-xs text-muted-foreground">days</span>
                </div>
                <ToggleRow
                  label="Keep long dictation recordings"
                  description="Save audio so you can play it back and transcribe it again."
                  checked={draft.dictationKeepAudio ?? false}
                  onCheckedChange={(value) =>
                    onDraft({ ...draft, dictationKeepAudio: value })
                  }
                />
                {draft.dictationKeepAudio ? (
                  <div className="flex items-center gap-2">
                    <label
                      htmlFor="dictation-keep-minutes"
                      className="text-xs text-muted-foreground"
                    >
                      Keep recordings of at least
                    </label>
                    <Input
                      id="dictation-keep-minutes"
                      type="number"
                      min={1}
                      max={120}
                      value={draft.dictationKeepAudioMinutes ?? 5}
                      onChange={(event) => {
                        const minutes = Math.max(
                          1,
                          Math.min(120, Number(event.target.value) || 5)
                        )
                        onDraft({
                          ...draft,
                          dictationKeepAudioMinutes: minutes,
                        })
                      }}
                      className="h-8 w-20"
                    />
                    <span className="text-xs text-muted-foreground">
                      minutes
                    </span>
                  </div>
                ) : null}
              </>
            ) : (
              <p className="text-xs text-muted-foreground">
                History is off. New dictations are not saved.
              </p>
            )}
          </div>

          <div className="border-t border-border/60 pt-4">
            {draft.dictationHistory === false ? null : items.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                No saved dictations yet.
              </p>
            ) : (
              <>
                <Input
                  type="search"
                  value={historyQuery}
                  onChange={(event) => setHistoryQuery(event.target.value)}
                  placeholder="Search dictation history"
                  aria-label="Search dictation history"
                  className="mb-3 h-8 max-w-sm"
                />
                {filteredHistory.length === 0 ? (
                  <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
                    <span>No dictations match your search.</span>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => setHistoryQuery("")}
                    >
                      Clear search
                    </Button>
                  </div>
                ) : (
                  <ul className="divide-y divide-border/60">
                    {filteredHistory.map((item) => (
                      <li
                        key={item.id}
                        className="flex items-start gap-3 py-3 first:pt-0 last:pb-0"
                      >
                        <div className="min-w-0 flex-1">
                          <p
                            className="text-sm leading-relaxed break-words"
                            data-selectable
                          >
                            {item.text}
                          </p>
                          <p className="mt-1 text-2xs text-muted-foreground">
                            {item.mode === "system" ? "System" : "In app"} ·{" "}
                            {formatDate(
                              item.createdAt,
                              i18n.language || "en-US"
                            )}
                            {item.durationMs
                              ? ` · ${formatDuration(item.durationMs)}`
                              : ""}
                          </p>
                          {item.hasAudio ? (
                            <>
                              {/* oxlint-disable-next-line jsx-a11y/media-has-caption -- dictated audio is paired with its transcript */}
                              <audio
                                controls
                                preload="none"
                                src={`/dictation-audio/${item.id}`}
                                aria-label="Dictation recording"
                                className="mt-2 h-8 w-full max-w-md"
                              />
                            </>
                          ) : null}
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          {item.hasAudio ? (
                            <Button
                              type="button"
                              size="icon-sm"
                              variant="ghost"
                              aria-label="Transcribe again"
                              title="Transcribe again"
                              disabled={busy === `retranscribe:${item.id}`}
                              onClick={() => void retranscribe(item.id)}
                            >
                              {busy === `retranscribe:${item.id}` ? (
                                <Loader2
                                  className="size-3.5 animate-spin"
                                  strokeWidth={1.75}
                                />
                              ) : (
                                <RotateCcw
                                  className="size-3.5"
                                  strokeWidth={1.75}
                                />
                              )}
                            </Button>
                          ) : null}
                          <Button
                            type="button"
                            size="icon-sm"
                            variant="ghost"
                            aria-label={t("share.copyTranscript")}
                            title={t("share.copyTranscript")}
                            onClick={() => copyHistory(item.text)}
                          >
                            <Copy className="size-3.5" strokeWidth={1.75} />
                          </Button>
                          <Button
                            type="button"
                            size="icon-sm"
                            variant="ghost"
                            aria-label={t("common.delete")}
                            title={t("common.delete")}
                            onClick={() => void removeHistory(item.id)}
                          >
                            <X className="size-3.5" strokeWidth={1.75} />
                          </Button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </div>
          {items.length > 0 && draft.dictationHistory !== false ? (
            <div className="flex justify-end border-t border-border/60 pt-4">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => void clearHistory()}
              >
                <Trash2 className="size-3.5" strokeWidth={1.75} />
                Clear all
              </Button>
            </div>
          ) : null}
        </div>
      </Group>

      <Group
        title="Diagnostics"
        description="Local diagnostics store counters and timings only. No audio, text, or device names."
      >
        {stats ? (
          <div className="space-y-1.5 text-xs text-muted-foreground tabular-nums">
            <p>
              Starts {stats.starts} · Ready {stats.ready} · Startup failures{" "}
              {stats.startupFailures}
            </p>
            <p>
              Sessions {stats.sessions} · Successes {stats.successes} · Failures{" "}
              {stats.failures} · Reconnects {stats.reconnects}
            </p>
            <p>
              Last startup {stats.lastOutcome || "none"}
              {stats.lastStartupMs > 0
                ? ` (${formatDuration(stats.lastStartupMs)})`
                : ""}
            </p>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">No diagnostics yet.</p>
        )}
      </Group>
    </div>
  )
}
