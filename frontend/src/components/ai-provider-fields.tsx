import { useEffect, useState, type ReactNode } from "react"
import { Check, Plus, Search, Trash2 } from "lucide-react"
import { useTranslation } from "react-i18next"

import { CliPresetMark, ProviderMark } from "@/components/brand-icon"
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { ButtonGroup } from "@/components/ui/button-group"
import { Combobox } from "@/components/ui/combobox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { ChatGPTAccount } from "@/components/chatgpt-account"
import {
  ACP_AGENTS,
  AI_PROVIDER_PRESETS,
  BUILTIN_AGENT_IDS,
  CUSTOM_PROVIDERS,
  customProvidersOf,
  providerMarkKind,
} from "@/lib/ai"
import { api } from "@/lib/api"
import { cn } from "@/lib/utils"
import type {
  AcpAgentConfig,
  AiProvider,
  CustomProvider,
  Settings,
} from "@/lib/types"

/**
 * Provider setup shared by onboarding and Settings.
 *
 * API providers and ACP agents live in one list. Each provider has one detail
 * panel, and "Add provider" opens a picker like T3 Code. ACP agents carry
 * optional command, argument, and environment overrides.
 */
export function AiProviderFields({
  draft,
  onChange,
  idPrefix,
  headerAccessory,
  testAction,
  testStatus,
}: {
  draft: Settings
  onChange: (next: Settings) => void
  /** Keeps input ids unique when both screens are mounted. */
  idPrefix: string
  /** Left-side header slot. Callers pass the Active model popout. */
  headerAccessory?: ReactNode
  /** Right-side header slot. Settings passes the provider Test control. */
  testAction?: ReactNode
  /** Test result shown beside the model selector. */
  testStatus?: ReactNode
}) {
  const { t } = useTranslation()
  const [installed, setInstalled] = useState<Record<string, boolean>>({})
  const [dialogOpen, setDialogOpen] = useState(false)
  const [query, setQuery] = useState("")
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const [commandStatus, setCommandStatus] = useState<{
    command: string
    ok: boolean
  } | null>(null)

  const id = (name: string) => `${idPrefix}-${name}`
  const providers = customProvidersOf(draft)
  const activeAgentId = draft.activeAgentId ?? ""
  const activeApi =
    providers.find((entry) => entry.id === draft.activeCustomProviderId) ??
    providers[0]

  const fallbackKey = activeAgentId
    ? `agent:${activeAgentId}`
    : `api:${activeApi?.id ?? ""}`
  const selected = selectedKey ?? fallbackKey
  const selectedAgentId = selected.startsWith("agent:")
    ? selected.slice("agent:".length)
    : null
  const selectedApiId = selected.startsWith("api:")
    ? selected.slice("api:".length)
    : null
  const selectedAgent = selectedAgentId
    ? ACP_AGENTS.find((agent) => agent.id === selectedAgentId)
    : undefined
  const selectedApi = selectedApiId
    ? providers.find((entry) => entry.id === selectedApiId)
    : undefined
  const activeAgent = activeAgentId
    ? ACP_AGENTS.find((agent) => agent.id === activeAgentId)
    : undefined
  const agent = selectedAgent ?? activeAgent
  const apiProvider = selectedApi ?? activeApi
  const agentConfig = agent ? (draft.acpAgents?.[agent.id] ?? {}) : undefined
  const agentCommand = agent
    ? agentConfig?.command?.trim() || agent.command
    : ""
  const isAgentActive = agent ? activeAgentId === agent.id : false
  const isApiActive = apiProvider
    ? !activeAgentId && activeApi?.id === apiProvider.id
    : false

  useEffect(() => {
    let alive = true
    const detectable = ACP_AGENTS.filter((entry) => entry.detect)
    api.detectAgents(detectable.map((entry) => entry.detect)).then(
      (flags) => {
        if (!alive) {
          return
        }
        const found: Record<string, boolean> = {}
        detectable.forEach((entry, index) => {
          found[entry.id] = flags[index] === true
        })
        setInstalled(found)
      },
      () => {}
    )
    return () => {
      alive = false
    }
  }, [])

  useEffect(() => {
    const command = agentCommand.trim()
    if (!command) {
      return
    }
    let alive = true
    const timer = window.setTimeout(() => {
      api.detectAgents([command]).then(
        ([ok]) => {
          if (alive) {
            setCommandStatus({ command, ok: ok === true })
          }
        },
        () => {
          if (alive) {
            setCommandStatus({ command, ok: false })
          }
        }
      )
    }, 300)
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
  }, [agentCommand])
  const commandOk =
    commandStatus?.command === agentCommand.trim() ? commandStatus.ok : null

  const patchAgent = (agentId: string, patch: Partial<AcpAgentConfig>) => {
    const current = draft.acpAgents?.[agentId] ?? {}
    onChange({
      ...draft,
      acpAgents: {
        ...draft.acpAgents,
        [agentId]: { ...current, ...patch },
      },
    })
  }

  const activateAgent = (agentId: string) => {
    const enabled = draft.enabledAgents ?? []
    onChange({
      ...draft,
      activeAgentId: agentId,
      activeCustomProviderId: null,
      enabledAgents: enabled.includes(agentId)
        ? enabled
        : [...enabled, agentId],
      agentsConfigured: true,
      aiModel: "",
    })
  }

  const deactivateAgent = (agentId: string) => {
    if (activeAgentId !== agentId) {
      return
    }
    const fallback = activeApi ?? providers[0]
    onChange({
      ...draft,
      activeAgentId: "",
      activeCustomProviderId: fallback?.id ?? null,
      aiModel: "",
    })
    setSelectedKey(fallback ? `api:${fallback.id}` : null)
  }

  const addAgent = (agentId: string) => {
    const next = ACP_AGENTS.find((entry) => entry.id === agentId)
    if (!next) {
      return
    }
    const config = draft.acpAgents?.[agentId]
    if (agentId === "custom" && !config?.command?.trim()) {
      const enabled = draft.enabledAgents ?? []
      onChange({
        ...draft,
        enabledAgents: enabled.includes(agentId)
          ? enabled
          : [...enabled, agentId],
        agentsConfigured: true,
        acpAgents: {
          ...draft.acpAgents,
          custom: config ?? {
            name: "Custom ACP",
            command: "",
            args: [],
            env: [],
          },
        },
      })
      setSelectedKey(`agent:${agentId}`)
      setDialogOpen(false)
      return
    }
    activateAgent(agentId)
    setSelectedKey(`agent:${agentId}`)
    setDialogOpen(false)
  }

  const patchProvider = (
    entry: CustomProvider,
    patch: Partial<CustomProvider>
  ) => {
    const updated = { ...entry, ...patch }
    const list = providers.map((candidate) =>
      candidate.id === entry.id ? updated : candidate
    )
    onChange({ ...draft, customProviders: list })
  }

  const activateApi = (entry: CustomProvider) => {
    onChange({
      ...draft,
      customProviders: providers,
      activeAgentId: "",
      activeCustomProviderId: entry.id,
      agentsConfigured: true,
      aiModel: "",
    })
  }

  const deactivateApi = (entry: CustomProvider) => {
    if (activeAgentId || activeApi?.id !== entry.id) {
      return
    }
    const fallback = ACP_AGENTS.find(
      (candidate) =>
        (draft.enabledAgents ?? []).includes(candidate.id) &&
        Boolean(
          draft.acpAgents?.[candidate.id]?.command?.trim() || candidate.command
        )
    )
    if (!fallback) {
      return
    }
    activateAgent(fallback.id)
    setSelectedKey(`agent:${fallback.id}`)
  }

  const addApi = (preset?: {
    name: string
    baseUrl: string
    shape?: AiProvider
  }) => {
    if (preset) {
      const existing = providers.find(
        (entry) =>
          entry.name === preset.name && entry.baseUrl === preset.baseUrl
      )
      if (existing) {
        activateApi(existing)
        setSelectedKey(`api:${existing.id}`)
        setDialogOpen(false)
        return
      }
    }
    const entry: CustomProvider = {
      id: `custom-${crypto.randomUUID()}`,
      name: preset?.name ?? "",
      baseUrl: preset?.baseUrl ?? "https://",
      apiKey: "",
      shape: preset?.shape ?? "openai",
    }
    onChange({
      ...draft,
      customProviders: [...providers, entry],
      activeAgentId: "",
      activeCustomProviderId: entry.id,
      agentsConfigured: true,
      aiModel: "",
    })
    setSelectedKey(`api:${entry.id}`)
    setDialogOpen(false)
  }

  const removeProvider = (entry: CustomProvider) => {
    const remaining = providers.filter((candidate) => candidate.id !== entry.id)
    const next: CustomProvider = remaining[0] ?? {
      id: "default",
      name: "Custom provider",
      baseUrl: "https://api.openai.com/v1",
      apiKey: "",
      shape: "openai",
    }
    const list = remaining.length > 0 ? remaining : [next]
    const removingActive = !activeAgentId && (activeApi?.id ?? "") === entry.id
    onChange({
      ...draft,
      customProviders: list,
      activeAgentId: removingActive ? "" : draft.activeAgentId,
      activeCustomProviderId: removingActive
        ? next.id
        : (draft.activeCustomProviderId ?? next.id),
      aiModel: removingActive ? "" : draft.aiModel,
    })
    setSelectedKey(`api:${next.id}`)
  }

  const removeAgent = (agentId: string) => {
    const enabled = (draft.enabledAgents ?? []).filter(
      (candidate) => candidate !== agentId
    )
    const nextAgents = { ...draft.acpAgents }
    delete nextAgents[agentId]
    const removingActive = activeAgentId === agentId
    onChange({
      ...draft,
      enabledAgents: enabled,
      acpAgents: nextAgents,
      activeAgentId: removingActive ? "" : draft.activeAgentId,
      activeCustomProviderId: removingActive
        ? (activeApi?.id ?? providers[0]?.id ?? null)
        : draft.activeCustomProviderId,
      aiModel: removingActive ? "" : draft.aiModel,
    })
    setSelectedKey(
      removingActive ? `api:${activeApi?.id ?? providers[0]?.id ?? ""}` : null
    )
  }

  const needle = query.trim().toLowerCase()
  const matches = (...values: (string | undefined)[]) =>
    !needle ||
    values.some((value) => (value ?? "").toLowerCase().includes(needle))

  const builtinAgents = ACP_AGENTS.filter(
    (entry) =>
      (BUILTIN_AGENT_IDS as readonly string[]).includes(entry.id) &&
      matches(entry.label, entry.description, entry.command)
  )
  const moreAgents = ACP_AGENTS.filter(
    (entry) =>
      !(BUILTIN_AGENT_IDS as readonly string[]).includes(entry.id) &&
      entry.id !== "custom" &&
      matches(entry.label, entry.description, entry.command)
  )
  const apiPresets = AI_PROVIDER_PRESETS.filter((preset) =>
    matches(preset.name, preset.baseUrl)
  )

  const entries = [
    ...providers.map((entry) => ({
      key: `api:${entry.id}`,
      name: entry.name || t("settings.customProviderName"),
      hint: entry.baseUrl,
      icon: (
        <ProviderMark provider={providerMarkKind(entry)} className="size-4" />
      ),
      active: !activeAgentId && activeApi?.id === entry.id,
    })),
    ...ACP_AGENTS.filter(
      (entry) =>
        (draft.enabledAgents ?? []).includes(entry.id) ||
        activeAgentId === entry.id
    ).map((entry) => ({
      key: `agent:${entry.id}`,
      name: draft.acpAgents?.[entry.id]?.name || entry.label,
      hint: draft.acpAgents?.[entry.id]?.command || entry.command,
      icon: (
        <CliPresetMark
          agent={entry.id}
          command={draft.acpAgents?.[entry.id]?.command || entry.command}
          className="size-4"
        />
      ),
      active: activeAgentId === entry.id,
    })),
  ]

  const statusLabel = !agentCommand.trim()
    ? t("settings.providerNeedsCommand", { defaultValue: "Needs command" })
    : commandOk === true
      ? t("settings.providerInstalled", { defaultValue: "Installed" })
      : commandOk === false
        ? t("settings.providerNotInstalled", {
            defaultValue: "Not found",
          })
        : installed[agent?.id ?? ""] === true
          ? t("settings.providerInstalled", { defaultValue: "Installed" })
          : t("settings.providerChecking", { defaultValue: "Checking…" })

  const addProviderButton = (
    <Button
      size="sm"
      variant="outline"
      className="h-9 rounded-full px-3.5"
      onClick={() => setDialogOpen(true)}
    >
      <Plus className="size-4" strokeWidth={1.75} />
      {t("settings.addProvider", { defaultValue: "Add provider" })}
    </Button>
  )

  return (
    <div className="flex flex-col gap-6">
      {headerAccessory || testAction ? (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 flex-wrap items-center gap-3">
            {headerAccessory ? (
              <div className="min-w-0">{headerAccessory}</div>
            ) : null}
            {testStatus}
          </div>
          {testAction ? (
            <ButtonGroup>
              {addProviderButton}
              {testAction}
            </ButtonGroup>
          ) : (
            addProviderButton
          )}
        </div>
      ) : null}
      <div className="grid items-start gap-6 md:grid-cols-[minmax(0,15rem)_minmax(0,1fr)] xl:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]">
        <aside className="flex min-w-0 flex-col">
          <ScrollArea className="max-h-[28rem] rounded-2xl border border-border/70 bg-card/30 shadow-sm [&_[data-slot=scroll-area-viewport]]:max-h-[28rem]">
            {entries.map((entry) => (
              <button
                key={entry.key}
                type="button"
                onClick={() => setSelectedKey(entry.key)}
                className={cn(
                  "flex h-16 w-full items-center gap-3 border-b border-border/60 px-4 text-left transition-colors last:border-b-0",
                  selected === entry.key ? "bg-accent/60" : "hover:bg-accent/35"
                )}
              >
                <span className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-border/60 bg-background/70 text-muted-foreground shadow-sm">
                  {entry.icon}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">
                    {entry.name}
                  </span>
                  <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                    {entry.hint}
                  </span>
                </span>
                {entry.active ? (
                  <Check
                    className="size-4 shrink-0 text-primary"
                    strokeWidth={2}
                    aria-label={t("settings.customActive", {
                      defaultValue: "Active",
                    })}
                  />
                ) : null}
              </button>
            ))}
          </ScrollArea>
        </aside>

        <section className="min-w-0 rounded-2xl border border-border/70 bg-card/20 p-5 shadow-sm sm:p-6 lg:p-7">
          {agent ? (
            <div className="flex flex-col gap-6">
              <div className="flex flex-col gap-4 border-b border-border/60 pb-5 sm:flex-row sm:items-start sm:justify-between">
                <div className="flex min-w-0 items-start gap-3">
                  <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl border border-border/60 bg-background/70 text-muted-foreground shadow-sm">
                    <CliPresetMark
                      agent={agent.id}
                      command={agentCommand}
                      className="size-5"
                    />
                  </span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-base font-medium">
                        {agentConfig?.name || agent.label}
                      </span>
                      <Badge
                        variant={
                          !agentCommand.trim() || commandOk === false
                            ? "destructive"
                            : "secondary"
                        }
                        className="text-2xs"
                      >
                        {statusLabel}
                      </Badge>
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                      {agent.description}
                    </p>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Switch
                    checked={isAgentActive}
                    disabled={!isAgentActive && !agentCommand.trim()}
                    onCheckedChange={(checked) => {
                      if (checked) {
                        activateAgent(agent.id)
                      } else {
                        deactivateAgent(agent.id)
                      }
                    }}
                    aria-label={t("settings.customActive", {
                      defaultValue: "Active provider",
                    })}
                  />
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    className="size-9 rounded-xl"
                    aria-label={t("settings.removeProvider", {
                      defaultValue: "Remove provider",
                    })}
                    onClick={() => removeAgent(agent.id)}
                  >
                    <Trash2 className="size-4" strokeWidth={1.75} />
                  </Button>
                </div>
              </div>

              <Field>
                <FieldLabel htmlFor={id(`agent-name-${agent.id}`)}>
                  {t("settings.displayName", {
                    defaultValue: "Display name",
                  })}
                </FieldLabel>
                <Input
                  id={id(`agent-name-${agent.id}`)}
                  value={agentConfig?.name ?? ""}
                  onChange={(event) =>
                    patchAgent(agent.id, { name: event.target.value })
                  }
                  placeholder={agent.label}
                />
              </Field>

              <Field>
                <FieldLabel htmlFor={id(`agent-command-${agent.id}`)}>
                  {t("settings.command", { defaultValue: "Command" })}
                </FieldLabel>
                <Input
                  id={id(`agent-command-${agent.id}`)}
                  value={agentConfig?.command ?? ""}
                  onChange={(event) =>
                    patchAgent(agent.id, { command: event.target.value })
                  }
                  placeholder={
                    agent.command ||
                    t("settings.commandPlaceholder", {
                      defaultValue: "Program to run, as a name or full path",
                    })
                  }
                />
                <FieldDescription>
                  {agent.command
                    ? t("settings.commandDefaultHint", {
                        defaultValue:
                          "Leave empty to use the default command: {{command}}",
                        command: agent.command,
                      })
                    : t("settings.commandHint", {
                        defaultValue: "Program to run, as a name or full path.",
                      })}
                </FieldDescription>
              </Field>

              <Field>
                <FieldLabel htmlFor={id(`agent-args-${agent.id}`)}>
                  {t("settings.launchArguments", {
                    defaultValue: "Launch arguments",
                  })}
                </FieldLabel>
                <Textarea
                  id={id(`agent-args-${agent.id}`)}
                  value={(agentConfig?.args ?? []).join("\n")}
                  onChange={(event) =>
                    patchAgent(agent.id, {
                      args: event.target.value
                        .split("\n")
                        .map((line) => line.trim())
                        .filter(Boolean),
                    })
                  }
                  rows={2}
                  className="font-mono text-xs"
                />
                <FieldDescription>
                  {t("settings.launchArgumentsHint", {
                    defaultValue: "One argument per line. No shell expansion.",
                  })}
                </FieldDescription>
              </Field>

              <Accordion
                type="single"
                collapsible
                className="border-t border-border/60 pt-2"
              >
                <AccordionItem value="environment" className="border-b-0">
                  <AccordionTrigger className="py-4 hover:no-underline">
                    <span className="flex items-center gap-2">
                      {t("settings.environmentVariables", {
                        defaultValue: "Environment variables",
                      })}
                      <span className="text-xs font-normal text-muted-foreground tabular-nums">
                        {(agentConfig?.env ?? []).length}
                      </span>
                    </span>
                  </AccordionTrigger>
                  <AccordionContent className="pb-2">
                    <div className="space-y-3">
                      <div className="flex justify-end">
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-8 w-fit rounded-lg px-3"
                          onClick={() =>
                            patchAgent(agent.id, {
                              env: [
                                ...(agentConfig?.env ?? []),
                                { key: "", value: "" },
                              ],
                            })
                          }
                        >
                          <Plus className="size-3.5" strokeWidth={1.75} />
                          {t("settings.addVariable", {
                            defaultValue: "Add variable",
                          })}
                        </Button>
                      </div>
                      {(agentConfig?.env ?? []).map((pair, index) => (
                        <div
                          key={index}
                          className="space-y-2 rounded-xl border border-border/60 bg-background/40 p-3"
                        >
                          <div className="flex items-center gap-2">
                            <Input
                              value={pair.key}
                              onChange={(event) => {
                                const env = [...(agentConfig?.env ?? [])]
                                env[index] = {
                                  ...pair,
                                  key: event.target.value,
                                }
                                patchAgent(agent.id, { env })
                              }}
                              placeholder="KEY"
                              aria-label={t("settings.variableKey", {
                                defaultValue: "Variable name",
                              })}
                              className="h-9 min-w-0 flex-1 font-mono text-xs"
                            />
                            <Button
                              size="icon-sm"
                              variant="ghost"
                              className="size-9 shrink-0 rounded-lg"
                              aria-label={t("settings.removeVariable", {
                                defaultValue: "Remove variable",
                              })}
                              onClick={() =>
                                patchAgent(agent.id, {
                                  env: (agentConfig?.env ?? []).filter(
                                    (_, position) => position !== index
                                  ),
                                })
                              }
                            >
                              <Trash2 className="size-4" strokeWidth={1.75} />
                            </Button>
                          </div>
                          <Input
                            type="password"
                            autoComplete="off"
                            value={pair.value}
                            onChange={(event) => {
                              const env = [...(agentConfig?.env ?? [])]
                              env[index] = {
                                ...pair,
                                value: event.target.value,
                              }
                              patchAgent(agent.id, { env })
                            }}
                            placeholder="value"
                            aria-label={t("settings.variableValue", {
                              defaultValue: "Variable value",
                            })}
                            className="h-9 w-full font-mono text-xs"
                          />
                        </div>
                      ))}
                      <FieldDescription>
                        {t("settings.environmentVariablesHint", {
                          defaultValue:
                            "Set each time this provider starts, for example an API key or base URL.",
                        })}
                      </FieldDescription>
                    </div>
                  </AccordionContent>
                </AccordionItem>
              </Accordion>
            </div>
          ) : apiProvider ? (
            <div className="flex flex-col gap-6">
              <div className="flex flex-col gap-4 border-b border-border/60 pb-5 sm:flex-row sm:items-start sm:justify-between">
                <div className="flex min-w-0 items-start gap-3">
                  <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl border border-border/60 bg-background/70 text-muted-foreground shadow-sm">
                    <ProviderMark
                      provider={providerMarkKind(apiProvider)}
                      className="size-5"
                    />
                  </span>
                  <div className="min-w-0">
                    <span className="block truncate text-base font-medium">
                      {apiProvider.name || t("settings.customProviderName")}
                    </span>
                    <p className="mt-1 truncate text-xs text-muted-foreground">
                      {apiProvider.baseUrl}
                    </p>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Switch
                    checked={isApiActive}
                    onCheckedChange={(checked) => {
                      if (checked) {
                        activateApi(apiProvider)
                      } else {
                        deactivateApi(apiProvider)
                      }
                    }}
                    aria-label={t("settings.customActive", {
                      defaultValue: "Active provider",
                    })}
                  />
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    className="size-9 rounded-xl"
                    aria-label={t("settings.removeProvider", {
                      defaultValue: "Remove provider",
                    })}
                    onClick={() => removeProvider(apiProvider)}
                  >
                    <Trash2 className="size-4" strokeWidth={1.75} />
                  </Button>
                </div>
              </div>

              <div className="grid gap-5 sm:grid-cols-[minmax(0,1fr)_minmax(0,12rem)]">
                <Field className="gap-2.5">
                  <FieldLabel htmlFor={id(`provider-name-${apiProvider.id}`)}>
                    {t("settings.displayName", {
                      defaultValue: "Display name",
                    })}
                  </FieldLabel>
                  <Input
                    id={id(`provider-name-${apiProvider.id}`)}
                    value={apiProvider.name}
                    onChange={(event) =>
                      patchProvider(apiProvider, { name: event.target.value })
                    }
                    placeholder={t("settings.customProviderName")}
                    aria-label={t("settings.customProviderName")}
                  />
                </Field>
                <Field className="gap-2.5">
                  <FieldLabel htmlFor={id(`provider-shape-${apiProvider.id}`)}>
                    {t("settings.aiShape")}
                  </FieldLabel>
                  <Combobox
                    id={id(`provider-shape-${apiProvider.id}`)}
                    value={apiProvider.shape}
                    onChange={(value) => {
                      if (value === "system-one") {
                        patchProvider(apiProvider, {
                          shape: "openai",
                          baseUrl: "https://api.typesafe.ai/v1",
                          name: "",
                        })
                        return
                      }
                      patchProvider(apiProvider, {
                        shape: value as AiProvider,
                      })
                    }}
                    options={[
                      ...CUSTOM_PROVIDERS.map((option) => ({
                        value: option.value,
                        label: t(option.labelKey, {
                          defaultValue:
                            option.value === "chatgpt"
                              ? "ChatGPT"
                              : option.labelKey,
                        }),
                      })),
                      { value: "system-one", label: "System One" },
                    ]}
                    aria-label={t("settings.aiShape")}
                  />
                </Field>
              </div>

              {apiProvider.shape === "chatgpt" ? (
                <ChatGPTAccount />
              ) : (
                <>
                  <Field className="gap-2.5">
                    <FieldLabel htmlFor={id(`base-url-${apiProvider.id}`)}>
                      {t("settings.aiBaseUrl")}
                    </FieldLabel>
                    <Input
                      id={id(`base-url-${apiProvider.id}`)}
                      value={apiProvider.baseUrl}
                      onChange={(event) =>
                        patchProvider(apiProvider, {
                          baseUrl: event.target.value,
                        })
                      }
                    />
                  </Field>
                  <Field className="gap-2.5">
                    <FieldLabel htmlFor={id(`api-key-${apiProvider.id}`)}>
                      {t("settings.aiApiKey")}
                    </FieldLabel>
                    <Input
                      id={id(`api-key-${apiProvider.id}`)}
                      type="password"
                      autoComplete="off"
                      value={apiProvider.apiKey}
                      onChange={(event) =>
                        patchProvider(apiProvider, {
                          apiKey: event.target.value,
                        })
                      }
                    />
                    <FieldDescription>
                      {t("settings.aiApiKeyHint")}
                    </FieldDescription>
                    <FieldDescription>
                      {t("settings.keychainStored")}
                    </FieldDescription>
                  </Field>
                </>
              )}
            </div>
          ) : null}
        </section>
      </div>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="flex max-h-[88vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-3xl">
          <DialogHeader className="gap-2 border-b border-border/60 px-6 pt-6 pb-4">
            <DialogTitle className="font-serif text-2xl leading-tight">
              {t("settings.addProvider", { defaultValue: "Add provider" })}
            </DialogTitle>
            <DialogDescription className="max-w-[60ch] text-sm leading-relaxed">
              {t("settings.addProviderDescription", {
                defaultValue:
                  "Choose an ACP agent or an API provider, or set one up manually.",
              })}
            </DialogDescription>
          </DialogHeader>
          <div className="border-b border-border/60 px-6 py-4">
            <div className="flex items-center gap-3 rounded-xl border border-border/70 bg-background/50 px-3.5">
              <Search
                className="size-4 shrink-0 text-muted-foreground"
                strokeWidth={1.75}
              />
              <input
                autoFocus
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={t("settings.searchProviders", {
                  defaultValue: "Search providers",
                })}
                aria-label={t("settings.searchProviders", {
                  defaultValue: "Search providers",
                })}
                className="h-10 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
              />
            </div>
          </div>
          <div className="min-h-0 flex-1 space-y-8 overflow-y-auto px-6 py-6">
            {builtinAgents.length > 0 ? (
              <div className="space-y-3">
                <p className="text-sm font-medium">
                  {t("settings.builtinProviders", {
                    defaultValue: "Built-in providers",
                  })}
                </p>
                <div className="grid gap-3 sm:grid-cols-2">
                  {builtinAgents.map((entry) => {
                    const added =
                      (draft.enabledAgents ?? []).includes(entry.id) ||
                      activeAgentId === entry.id
                    return (
                      <button
                        key={entry.id}
                        type="button"
                        onClick={() => addAgent(entry.id)}
                        className="flex items-center gap-3 rounded-xl border border-border/70 bg-card/20 p-4 text-left transition-colors hover:bg-accent/50"
                      >
                        <span className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-border/60 bg-background/70 text-muted-foreground">
                          <CliPresetMark
                            agent={entry.id}
                            command={entry.command}
                            className="size-4"
                          />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium">
                            {entry.label}
                          </span>
                          <span className="mt-1 block truncate text-xs text-muted-foreground">
                            {entry.description}
                          </span>
                        </span>
                        {added ? (
                          <Badge
                            variant="secondary"
                            className="shrink-0 text-2xs"
                          >
                            {t("settings.providerAdded", {
                              defaultValue: "Added",
                            })}
                          </Badge>
                        ) : null}
                      </button>
                    )
                  })}
                </div>
              </div>
            ) : null}

            {moreAgents.length > 0 ? (
              <div className="space-y-3">
                <p className="text-sm font-medium">
                  {t("settings.moreAgents", { defaultValue: "More agents" })}
                </p>
                <div className="divide-y divide-border/60 overflow-hidden rounded-xl border border-border/70">
                  {moreAgents.map((entry) => {
                    const added =
                      (draft.enabledAgents ?? []).includes(entry.id) ||
                      activeAgentId === entry.id
                    return (
                      <button
                        key={entry.id}
                        type="button"
                        onClick={() => addAgent(entry.id)}
                        className="flex w-full items-center gap-3 px-4 py-3.5 text-left transition-colors hover:bg-accent/50"
                      >
                        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-border/60 bg-background/70 text-muted-foreground">
                          <CliPresetMark
                            agent={entry.id}
                            command={entry.command}
                            className="size-4"
                          />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium">
                            {entry.label}
                          </span>
                          <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                            {entry.description}
                          </span>
                        </span>
                        <span className="shrink-0 text-xs text-muted-foreground">
                          {added
                            ? t("settings.providerAdded", {
                                defaultValue: "Added",
                              })
                            : t("settings.providerChoose", {
                                defaultValue: "Choose",
                              })}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </div>
            ) : null}

            {apiPresets.length > 0 ? (
              <div className="space-y-3">
                <p className="text-sm font-medium">
                  {t("settings.apiProviders", {
                    defaultValue: "API providers",
                  })}
                </p>
                <div className="divide-y divide-border/60 overflow-hidden rounded-xl border border-border/70">
                  {apiPresets.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => addApi(preset)}
                      className="flex w-full items-center gap-3 px-4 py-3.5 text-left transition-colors hover:bg-accent/50"
                    >
                      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-border/60 bg-background/70 text-muted-foreground">
                        <ProviderMark
                          provider={providerMarkKind({
                            id: preset.id,
                            name: preset.name,
                            baseUrl: preset.baseUrl,
                            apiKey: "",
                            shape: preset.shape,
                          })}
                          className="size-4"
                        />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">
                          {preset.name}
                        </span>
                        <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                          {preset.baseUrl}
                        </span>
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            ) : null}

            <div className="space-y-3">
              <p className="text-sm font-medium">
                {t("settings.manualSetup", {
                  defaultValue: "Manual setup",
                })}
              </p>
              <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
                <Button
                  variant="outline"
                  className="h-10 justify-center rounded-xl px-4"
                  onClick={() => addAgent("custom")}
                >
                  {t("settings.customAcp", {
                    defaultValue: "Custom ACP command",
                  })}
                </Button>
                <Button
                  variant="outline"
                  className="h-10 justify-center rounded-xl px-4"
                  onClick={() => addApi()}
                >
                  {t("settings.customApi", {
                    defaultValue: "Custom API endpoint",
                  })}
                </Button>
              </div>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
