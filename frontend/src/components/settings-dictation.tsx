import { useState } from "react"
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

import { Group } from "@/components/settings-group"
import { Button } from "@/components/ui/button"
import { Combobox } from "@/components/ui/combobox"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Kbd, KbdGroup } from "@/components/ui/kbd"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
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
  const items = history.data ?? []
  const recoveryItems = recoveries.data ?? []
  const stats = telemetry.data
  const modelOverride = draft.dictationFamily ?? null
  const currentModel = modelOverride ?? "auto"
  const installedModels = models.filter((model) => model.installed)
  const currentShortcut = draft.dictationShortcut || "CmdOrCtrl+Shift+Space"
  const currentShortcutKeys = shortcutKeys(currentShortcut)
  const modelOptions = installedModels.map((model) => ({
    value: model.family,
    label: model.label,
  }))
  if (
    modelOverride &&
    !modelOptions.some((option) => option.value === modelOverride)
  ) {
    const known = models.find((model) => model.family === modelOverride)
    modelOptions.push({
      value: modelOverride,
      label: `${known?.label ?? modelOverride} (not installed)`,
    })
  }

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
              <Select
                value={draft.dictationMode ?? "system"}
                onValueChange={(value) =>
                  onDraft({
                    ...draft,
                    dictationMode: value as Settings["dictationMode"],
                  })
                }
              >
                <SelectTrigger id="dictation-mode" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="off">Off</SelectItem>
                  <SelectItem value="in_app">In app only</SelectItem>
                  <SelectItem value="system">System-wide</SelectItem>
                </SelectContent>
              </Select>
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
                      ? (installedModels[0]?.family ??
                        draft.forceFamily ??
                        null)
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
                <Select
                  value={currentModel}
                  onValueChange={(value) =>
                    onDraft({
                      ...draft,
                      dictationFamily: value as Family,
                    })
                  }
                >
                  <SelectTrigger id="dictation-model" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {modelOptions.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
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
              <FieldLabel htmlFor="dictation-activation">Activation</FieldLabel>
              <Select
                value={draft.dictationActivation ?? "toggle"}
                onValueChange={(value) =>
                  onDraft({
                    ...draft,
                    dictationActivation:
                      value as Settings["dictationActivation"],
                  })
                }
              >
                <SelectTrigger id="dictation-activation" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="toggle">Press to toggle</SelectItem>
                  <SelectItem value="hold">Hold to talk</SelectItem>
                  <SelectItem value="double_tap">
                    Double-tap to start hands-free
                  </SelectItem>
                </SelectContent>
              </Select>
              <FieldDescription>
                Hold works in Oatara and system-wide on macOS with Input
                Monitoring. Double-tap works everywhere.
              </FieldDescription>
            </Field>

            <Field className="border-t border-border/60 pt-4">
              <FieldLabel htmlFor="dictation-output">Output</FieldLabel>
              <Select
                value={draft.dictationOutput ?? "paste"}
                onValueChange={(value) =>
                  onDraft({
                    ...draft,
                    dictationOutput: value as Settings["dictationOutput"],
                  })
                }
              >
                <SelectTrigger id="dictation-output" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="paste">Paste at cursor</SelectItem>
                  <SelectItem value="note">Save as note</SelectItem>
                </SelectContent>
              </Select>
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
              <Select
                value={draft.dictationTone || "default"}
                onValueChange={(value) =>
                  onDraft({
                    ...draft,
                    dictationTone: value === "default" ? "" : value,
                  })
                }
              >
                <SelectTrigger id="dictation-tone" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="default">Keep raw transcript</SelectItem>
                  <SelectItem value="professional">Professional</SelectItem>
                  <SelectItem value="casual">Casual</SelectItem>
                  <SelectItem value="friendly">Friendly</SelectItem>
                  <SelectItem value="concise">Concise</SelectItem>
                </SelectContent>
              </Select>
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
        title="Per-app formatting"
        description="Match the active app name or bundle id. Uses macOS app context."
      >
        <div className="space-y-2">
          {appFormats.map((format, index) => (
            <div key={index} className="flex flex-wrap items-center gap-2">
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
                className="flex-1 font-mono text-xs"
              />
              <Select
                value={format.style}
                onValueChange={(value) =>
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
              >
                <SelectTrigger aria-label="Formatting style" className="w-44">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="sentence">Sentence case</SelectItem>
                  <SelectItem value="lower">lowercase</SelectItem>
                  <SelectItem value="upper">UPPERCASE</SelectItem>
                  <SelectItem value="raw">Keep as spoken</SelectItem>
                </SelectContent>
              </Select>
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
            Add app rule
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
              <ul className="divide-y divide-border/60">
                {items.map((item) => (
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
                        {formatDate(item.createdAt, i18n.language || "en-US")}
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
