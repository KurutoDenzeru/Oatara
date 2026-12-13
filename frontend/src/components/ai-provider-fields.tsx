import { useEffect, useRef, useState, type ReactNode } from "react"
import { Check, Plus, Trash2 } from "lucide-react"
import { useTranslation } from "react-i18next"

import { CliPresetMark } from "@/components/brand-icon"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { ACP_AGENTS, CUSTOM_PROVIDERS, customProvidersOf } from "@/lib/ai"
import { api } from "@/lib/api"
import type { AiProvider, CustomProvider, Settings } from "@/lib/types"

/**
 * Provider setup shared by onboarding and Settings.
 *
 * Custom providers are user-added endpoints, each with its own API shape.
 * The Agent tab carries ACP presets. The model is chosen once, in the
 * Active model popout above these fields.
 */
export function AiProviderFields({
  draft,
  onChange,
  onAgentToggle,
  idPrefix,
  headerAccessory,
}: {
  draft: Settings
  onChange: (next: Settings) => void
  /** Applies an agent toggle at once; omitted while onboarding, which saves on finish. */
  onAgentToggle?: (patch: Partial<Settings>) => void
  /** Keeps input ids unique when both screens are mounted. */
  idPrefix: string
  /** Right-side header slot. Callers pass the Active model popout. */
  headerAccessory?: ReactNode
}) {
  const { t } = useTranslation()
  const [installed, setInstalled] = useState<Record<string, boolean>>({})

  const id = (name: string) => `${idPrefix}-${name}`
  const provider = draft.aiProvider
  const group = provider === "acp" ? "agent" : "api"

  const providers = customProvidersOf(draft)
  const active =
    providers.find((entry) => entry.id === draft.activeCustomProviderId) ??
    providers[0]

  const chooseGroup = (next: string) => {
    if (next === "agent") {
      onChange({ ...draft, aiProvider: "acp", aiModel: "" })
      return
    }
    if (active) {
      onChange({
        ...draft,
        aiProvider: active.shape,
        activeCustomProviderId: active.id,
        aiBaseUrl: active.baseUrl,
        aiApiKey: active.apiKey,
      })
    }
  }

  const patchProvider = (
    entry: CustomProvider,
    patch: Partial<CustomProvider>
  ) => {
    const updated = { ...entry, ...patch }
    const list = providers.map((candidate) =>
      candidate.id === entry.id ? updated : candidate
    )
    onChange({
      ...draft,
      customProviders: list,
      ...(active?.id === entry.id
        ? {
            aiProvider: updated.shape,
            aiBaseUrl: updated.baseUrl,
            aiApiKey: updated.apiKey,
          }
        : {}),
    })
  }

  const selectProvider = (entry: CustomProvider) => {
    onChange({
      ...draft,
      customProviders: providers,
      activeCustomProviderId: entry.id,
      aiProvider: entry.shape,
      aiBaseUrl: entry.baseUrl,
      aiApiKey: entry.apiKey,
      aiModel: "",
    })
  }

  const providerSeq = useRef(0)
  const blankProvider = (): CustomProvider => {
    providerSeq.current += 1
    return {
      id: `custom-${providerSeq.current}`,
      name: "",
      baseUrl: "https://",
      apiKey: "",
      shape: "openai",
    }
  }

  const addProvider = (preset?: { name: string; baseUrl: string }) => {
    const entry: CustomProvider = preset
      ? { ...blankProvider(), name: preset.name, baseUrl: preset.baseUrl }
      : blankProvider()
    onChange({
      ...draft,
      customProviders: [...providers, entry],
      activeCustomProviderId: entry.id,
      aiProvider: entry.shape,
      aiBaseUrl: entry.baseUrl,
      aiApiKey: entry.apiKey,
      aiModel: "",
    })
  }

  const removeProvider = (entry: CustomProvider) => {
    const remaining = providers.filter((candidate) => candidate.id !== entry.id)
    const next = remaining[0] ?? blankProvider()
    const list = remaining.length > 0 ? remaining : [next]
    onChange({
      ...draft,
      customProviders: list,
      activeCustomProviderId: next.id,
      aiProvider: next.shape,
      aiBaseUrl: next.baseUrl,
      aiApiKey: next.apiKey,
      aiModel: "",
    })
  }

  // Only the agent tab needs the installed lookups, so skip them elsewhere.
  useEffect(() => {
    if (group !== "agent") {
      return
    }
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
        setInstalled(found)
      },
      () => {}
    )
    return () => {
      alive = false
    }
  }, [group])

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs value={group} onValueChange={chooseGroup}>
          <TabsList>
            <TabsTrigger value="api">{t("settings.aiApi")}</TabsTrigger>
            <TabsTrigger value="agent">{t("settings.aiAgent")}</TabsTrigger>
          </TabsList>
        </Tabs>
        {headerAccessory}
      </div>

      {group === "api" ? (
        <div className="flex flex-col gap-3">
          {providers.map((entry) => {
            const isActive = active?.id === entry.id
            return (
              <div
                key={entry.id}
                className="space-y-3 rounded-xl border border-border/70 p-3"
              >
                <div className="flex items-center gap-2">
                  <Input
                    value={entry.name}
                    onChange={(event) =>
                      patchProvider(entry, { name: event.target.value })
                    }
                    placeholder={t("settings.customProviderName")}
                    aria-label={t("settings.customProviderName")}
                    className="h-8 min-w-0 flex-1 text-sm"
                  />
                  <Select
                    value={entry.shape}
                    onValueChange={(value) => {
                      if (value === "system-one") {
                        patchProvider(entry, {
                          shape: "openai",
                          baseUrl: "https://api.typesafe.ai/v1",
                          name: "",
                        })
                        return
                      }
                      patchProvider(entry, {
                        shape: value as AiProvider,
                      })
                    }}
                  >
                    <SelectTrigger
                      className="h-8 w-44 shrink-0"
                      aria-label={t("settings.aiShape")}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {CUSTOM_PROVIDERS.map((option) => (
                        <SelectItem key={option.value} value={option.value}>
                          {t(option.labelKey)}
                        </SelectItem>
                      ))}
                      <SelectItem value="system-one">System One</SelectItem>
                    </SelectContent>
                  </Select>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={t("settings.customDelete")}
                    title={t("settings.customDelete")}
                    onClick={() => removeProvider(entry)}
                  >
                    <Trash2 className="size-3.5" strokeWidth={1.75} />
                  </Button>
                </div>
                <Field>
                  <FieldLabel htmlFor={id(`base-url-${entry.id}`)}>
                    {t("settings.aiBaseUrl")}
                  </FieldLabel>
                  <Input
                    id={id(`base-url-${entry.id}`)}
                    value={entry.baseUrl}
                    onChange={(event) =>
                      patchProvider(entry, { baseUrl: event.target.value })
                    }
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor={id(`api-key-${entry.id}`)}>
                    {t("settings.aiApiKey")}
                  </FieldLabel>
                  <Input
                    id={id(`api-key-${entry.id}`)}
                    type="password"
                    autoComplete="off"
                    value={entry.apiKey}
                    onChange={(event) =>
                      patchProvider(entry, { apiKey: event.target.value })
                    }
                  />
                  <FieldDescription>
                    {t("settings.aiApiKeyHint")}
                  </FieldDescription>
                  <FieldDescription>
                    {t("settings.keychainStored")}
                  </FieldDescription>
                </Field>
                <Button
                  size="sm"
                  variant={isActive ? "default" : "outline"}
                  disabled={isActive}
                  onClick={() => selectProvider(entry)}
                >
                  {isActive
                    ? t("settings.customActive")
                    : t("settings.customUse")}
                </Button>
              </div>
            )
          })}

          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => addProvider()}>
              <Plus className="size-3.5" strokeWidth={1.75} />
              {t("settings.customAdd")}
            </Button>
          </div>
        </div>
      ) : null}

      {provider === "acp" ? (
        <Field>
          <FieldDescription>{t("settings.aiAcpHint")}</FieldDescription>
          <div className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border/70">
            {ACP_AGENTS.map((preset) => {
              const enabledAgents = draft.enabledAgents ?? []
              const activeAgent = draft.aiAcpCommand === preset.command
              return (
                <div
                  key={preset.id}
                  className="flex items-center gap-3 px-3 py-2"
                >
                  <button
                    type="button"
                    onClick={() =>
                      onChange({
                        ...draft,
                        aiAcpCommand: preset.command,
                        aiModel: "",
                      })
                    }
                    className="flex min-w-0 flex-1 items-center gap-2 text-left"
                  >
                    <CliPresetMark
                      agent={preset.id}
                      command={preset.command}
                      className="size-3.5 shrink-0 text-muted-foreground"
                    />
                    <span className="truncate text-xs">{preset.label}</span>
                    {installed[preset.id] ? (
                      <Badge variant="secondary" className="text-2xs">
                        {t("onboarding.agents.installed")}
                      </Badge>
                    ) : null}
                    {activeAgent ? (
                      <Check className="size-3.5 shrink-0" strokeWidth={2} />
                    ) : null}
                  </button>
                  <Switch
                    checked={enabledAgents.includes(preset.id)}
                    onCheckedChange={(value) => {
                      const patch = {
                        agentsConfigured: true,
                        enabledAgents:
                          value === true
                            ? [...enabledAgents, preset.id]
                            : enabledAgents.filter((id) => id !== preset.id),
                      }
                      onChange({ ...draft, ...patch })
                      onAgentToggle?.(patch)
                    }}
                    aria-label={preset.label}
                  />
                </div>
              )
            })}
          </div>
          <FieldDescription>{t("settings.agentsHint")}</FieldDescription>
        </Field>
      ) : null}
    </div>
  )
}
