import { useEffect, useState, type ReactNode } from "react"
import { Check, Plus, Search, Trash2 } from "lucide-react"
import { useTranslation } from "react-i18next"

import { CliPresetMark, ProviderMark } from "@/components/brand-icon"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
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
}: {
  draft: Settings
  onChange: (next: Settings) => void
  /** Keeps input ids unique when both screens are mounted. */
  idPrefix: string
  /** Right-side header slot. Callers pass the Active model popout. */
  headerAccessory?: ReactNode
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

  return (
    <div className="flex flex-col gap-5">
      <div className="grid gap-4 lg:grid-cols-[minmax(0,15rem)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            {headerAccessory}
            <Button
              size="sm"
              variant="outline"
              onClick={() => setDialogOpen(true)}
            >
              <Plus className="size-3.5" strokeWidth={1.75} />
              {t("settings.addProvider", { defaultValue: "Add provider" })}
            </Button>
          </div>
          <div className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border/70">
            {entries.map((entry) => (
              <button
                key={entry.key}
                type="button"
                onClick={() => setSelectedKey(entry.key)}
                className={cn(
                  "flex w-full items-center gap-2.5 px-3 py-2.5 text-left transition-colors",
                  selected === entry.key ? "bg-accent/60" : "hover:bg-accent/30"
                )}
              >
                <span className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground">
                  {entry.icon}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">
                    {entry.name}
                  </span>
                  <span className="block truncate text-2xs text-muted-foreground">
                    {entry.hint}
                  </span>
                </span>
                {entry.active ? (
                  <Check
                    className="size-3.5 shrink-0 text-primary"
                    strokeWidth={2}
                    aria-label={t("settings.customActive", {
                      defaultValue: "Active",
                    })}
                  />
                ) : null}
              </button>
            ))}
          </div>
        </div>

        <div className="min-w-0 rounded-xl border border-border/70 p-4">
          {agent ? (
            <div className="flex flex-col gap-4">
              <div className="flex flex-wrap items-center gap-2">
                <CliPresetMark
                  agent={agent.id}
                  command={agentCommand}
                  className="size-5"
                />
                <span className="min-w-0 flex-1 truncate text-sm font-medium">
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
                <Button
                  size="sm"
                  variant="outline"
                  disabled={isAgentActive || !agentCommand.trim()}
                  onClick={() => activateAgent(agent.id)}
                >
                  {isAgentActive
                    ? t("settings.customActive", { defaultValue: "Active" })
                    : t("settings.useProvider", {
                        defaultValue: "Use for AI Notes",
                      })}
                </Button>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={t("settings.removeProvider", {
                    defaultValue: "Remove provider",
                  })}
                  onClick={() => removeAgent(agent.id)}
                >
                  <Trash2 className="size-3.5" strokeWidth={1.75} />
                </Button>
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

              <Field>
                <div className="flex items-center justify-between gap-2">
                  <FieldLabel>
                    {t("settings.environmentVariables", {
                      defaultValue: "Environment variables",
                    })}
                  </FieldLabel>
                  <Button
                    size="sm"
                    variant="outline"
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
                <div className="space-y-2">
                  {(agentConfig?.env ?? []).map((pair, index) => (
                    <div key={index} className="flex items-center gap-2">
                      <Input
                        value={pair.key}
                        onChange={(event) => {
                          const env = [...(agentConfig?.env ?? [])]
                          env[index] = { ...pair, key: event.target.value }
                          patchAgent(agent.id, { env })
                        }}
                        placeholder="KEY"
                        aria-label={t("settings.variableKey", {
                          defaultValue: "Variable name",
                        })}
                        className="h-8 w-40 font-mono text-xs"
                      />
                      <Input
                        type="password"
                        autoComplete="off"
                        value={pair.value}
                        onChange={(event) => {
                          const env = [...(agentConfig?.env ?? [])]
                          env[index] = { ...pair, value: event.target.value }
                          patchAgent(agent.id, { env })
                        }}
                        placeholder="value"
                        aria-label={t("settings.variableValue", {
                          defaultValue: "Variable value",
                        })}
                        className="h-8 flex-1 font-mono text-xs"
                      />
                      <Button
                        size="icon-sm"
                        variant="ghost"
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
                        <Trash2 className="size-3.5" strokeWidth={1.75} />
                      </Button>
                    </div>
                  ))}
                </div>
                <FieldDescription>
                  {t("settings.environmentVariablesHint", {
                    defaultValue:
                      "Set each time this provider starts, for example an API key or base URL.",
                  })}
                </FieldDescription>
              </Field>
            </div>
          ) : apiProvider ? (
            <div className="flex flex-col gap-4">
              <div className="flex flex-wrap items-center gap-2">
                <ProviderMark
                  provider={providerMarkKind(apiProvider)}
                  className="size-5"
                />
                <span className="min-w-0 flex-1 truncate text-sm font-medium">
                  {apiProvider.name || t("settings.customProviderName")}
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={isApiActive}
                  onClick={() => activateApi(apiProvider)}
                >
                  {isApiActive
                    ? t("settings.customActive", { defaultValue: "Active" })
                    : t("settings.useProvider", {
                        defaultValue: "Use for AI Notes",
                      })}
                </Button>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={t("settings.removeProvider", {
                    defaultValue: "Remove provider",
                  })}
                  onClick={() => removeProvider(apiProvider)}
                >
                  <Trash2 className="size-3.5" strokeWidth={1.75} />
                </Button>
              </div>

              <div className="flex items-center gap-2">
                <Input
                  value={apiProvider.name}
                  onChange={(event) =>
                    patchProvider(apiProvider, { name: event.target.value })
                  }
                  placeholder={t("settings.customProviderName")}
                  aria-label={t("settings.customProviderName")}
                  className="h-8 min-w-0 flex-1 text-sm"
                />
                <Combobox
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
                  className="h-8 w-44 shrink-0"
                />
              </div>

              {apiProvider.shape === "chatgpt" ? (
                <ChatGPTAccount />
              ) : (
                <>
                  <Field>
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
                  <Field>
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
        </div>
      </div>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="flex max-h-[85vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl">
          <DialogHeader className="gap-1 border-b border-border/60 px-5 pt-5 pb-3">
            <DialogTitle className="font-serif text-xl">
              {t("settings.addProvider", { defaultValue: "Add provider" })}
            </DialogTitle>
            <DialogDescription className="text-xs">
              {t("settings.addProviderDescription", {
                defaultValue:
                  "Choose an ACP agent or an API provider, or set one up manually.",
              })}
            </DialogDescription>
          </DialogHeader>
          <div className="border-b border-border/60 px-5 py-3">
            <div className="flex items-center gap-2 rounded-lg border border-border/70 px-2.5">
              <Search
                className="size-3.5 shrink-0 text-muted-foreground"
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
                className="h-8 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
              />
            </div>
          </div>
          <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4">
            {builtinAgents.length > 0 ? (
              <div className="space-y-2">
                <p className="text-xs font-medium">
                  {t("settings.builtinProviders", {
                    defaultValue: "Built-in providers",
                  })}
                </p>
                <div className="grid gap-2 sm:grid-cols-2">
                  {builtinAgents.map((entry) => {
                    const added =
                      (draft.enabledAgents ?? []).includes(entry.id) ||
                      activeAgentId === entry.id
                    return (
                      <button
                        key={entry.id}
                        type="button"
                        onClick={() => addAgent(entry.id)}
                        className="flex items-center gap-2 rounded-lg border border-border/70 px-3 py-2 text-left transition-colors hover:bg-accent/50"
                      >
                        <CliPresetMark
                          agent={entry.id}
                          command={entry.command}
                          className="size-4 shrink-0"
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm">
                            {entry.label}
                          </span>
                          <span className="block truncate text-2xs text-muted-foreground">
                            {entry.description}
                          </span>
                        </span>
                        {added ? (
                          <Badge variant="secondary" className="text-2xs">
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
              <div className="space-y-2">
                <p className="text-xs font-medium">
                  {t("settings.moreAgents", { defaultValue: "More agents" })}
                </p>
                <div className="divide-y divide-border/60 overflow-hidden rounded-lg border border-border/70">
                  {moreAgents.map((entry) => {
                    const added =
                      (draft.enabledAgents ?? []).includes(entry.id) ||
                      activeAgentId === entry.id
                    return (
                      <button
                        key={entry.id}
                        type="button"
                        onClick={() => addAgent(entry.id)}
                        className="flex w-full items-center gap-2.5 px-3 py-2 text-left transition-colors hover:bg-accent/50"
                      >
                        <CliPresetMark
                          agent={entry.id}
                          command={entry.command}
                          className="size-4 shrink-0"
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm">
                            {entry.label}
                          </span>
                          <span className="block truncate text-2xs text-muted-foreground">
                            {entry.description}
                          </span>
                        </span>
                        <span className="shrink-0 text-2xs text-muted-foreground">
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
              <div className="space-y-2">
                <p className="text-xs font-medium">
                  {t("settings.apiProviders", {
                    defaultValue: "API providers",
                  })}
                </p>
                <div className="divide-y divide-border/60 overflow-hidden rounded-lg border border-border/70">
                  {apiPresets.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => addApi(preset)}
                      className="flex w-full items-center gap-2.5 px-3 py-2 text-left transition-colors hover:bg-accent/50"
                    >
                      <ProviderMark
                        provider={providerMarkKind({
                          id: preset.id,
                          name: preset.name,
                          baseUrl: preset.baseUrl,
                          apiKey: "",
                          shape: preset.shape,
                        })}
                        className="size-4 shrink-0"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm">
                          {preset.name}
                        </span>
                        <span className="block truncate text-2xs text-muted-foreground">
                          {preset.baseUrl}
                        </span>
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            ) : null}

            <div className="space-y-2">
              <p className="text-xs font-medium">
                {t("settings.manualSetup", {
                  defaultValue: "Manual setup",
                })}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => addAgent("custom")}
                >
                  {t("settings.customAcp", {
                    defaultValue: "Custom ACP command",
                  })}
                </Button>
                <Button size="sm" variant="outline" onClick={() => addApi()}>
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
