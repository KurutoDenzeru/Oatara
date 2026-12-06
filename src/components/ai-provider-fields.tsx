import { useEffect, useState } from "react"
import { Check } from "lucide-react"
import { useTranslation } from "react-i18next"

import { CliPresetMark, ProviderMark } from "@/components/brand-icon"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { ACP_AGENTS } from "@/lib/ai"
import { api } from "@/lib/api"
import type { OllamaStatus, Settings } from "@/lib/types"

/**
 * Provider setup shared by onboarding and Settings.
 *
 * Local is Ollama or LM Studio, API is the OpenAI shapes, and Agent is ACP.
 * The model list is whatever the backend reported, so nobody types an id from
 * memory.
 */
export function AiProviderFields({
  draft,
  onChange,
  onAgentToggle,
  idPrefix,
}: {
  draft: Settings
  onChange: (next: Settings) => void
  /** Applies an agent toggle at once; omitted while onboarding, which saves on finish. */
  onAgentToggle?: (patch: Partial<Settings>) => void
  /** Keeps input ids unique when both screens are mounted. */
  idPrefix: string
}) {
  const { t } = useTranslation()
  const [ollama, setOllama] = useState<OllamaStatus | null>(null)
  const [checking, setChecking] = useState(false)
  const [installed, setInstalled] = useState<Record<string, boolean>>({})

  const id = (name: string) => `${idPrefix}-${name}`
  const provider = draft.aiProvider
  const group =
    provider === "ollama" || provider === "lmStudio"
      ? "local"
      : provider === "acp"
        ? "agent"
        : "api"

  const choose = (next: Settings["aiProvider"]) =>
    onChange({ ...draft, aiProvider: next, aiModel: "" })

  const chooseGroup = (next: string) => {
    if (next === "local") {
      choose(group === "local" ? provider : "ollama")
      return
    }
    if (next === "api") {
      choose(group === "api" ? provider : "openai")
      return
    }
    choose("acp")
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

  const checkOllama = async () => {
    setChecking(true)
    try {
      setOllama(await api.ollamaStatus(draft.ollamaUrl))
    } catch (error) {
      setOllama({ reachable: false, models: [], detail: String(error) })
    } finally {
      setChecking(false)
    }
  }

  // The model is chosen once, in the Active model popout above these fields.
  // This panel only carries connection settings.

  return (
    <div className="flex flex-col gap-5">
      <Tabs value={group} onValueChange={chooseGroup}>
        <TabsList>
          <TabsTrigger value="local">{t("settings.aiLocal")}</TabsTrigger>
          <TabsTrigger value="api">{t("settings.aiApi")}</TabsTrigger>
          <TabsTrigger value="agent">{t("settings.aiAgent")}</TabsTrigger>
        </TabsList>
      </Tabs>

      {group === "local" ? (
        <Tabs
          value={provider}
          onValueChange={(value) => choose(value as Settings["aiProvider"])}
        >
          <TabsList>
            <TabsTrigger value="ollama" className="gap-1.5">
              <ProviderMark provider="ollama" className="size-3.5" />
              {t("settings.aiOllama")}
            </TabsTrigger>
            <TabsTrigger value="lmStudio" className="gap-1.5">
              <ProviderMark provider="lmStudio" className="size-3.5" />
              {t("settings.aiLmStudio")}
            </TabsTrigger>
          </TabsList>
        </Tabs>
      ) : null}

      {group === "api" ? (
        <Tabs
          value={provider}
          onValueChange={(value) => choose(value as Settings["aiProvider"])}
        >
          <TabsList>
            <TabsTrigger value="openai">{t("settings.aiOpenai")}</TabsTrigger>
            <TabsTrigger value="openaiResponses">
              {t("settings.aiResponses")}
            </TabsTrigger>
            <TabsTrigger value="anthropic">
              {t("settings.aiAnthropic")}
            </TabsTrigger>
            <TabsTrigger value="gemini">{t("settings.aiGemini")}</TabsTrigger>
          </TabsList>
        </Tabs>
      ) : null}

      {provider === "ollama" ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor={id("ollama-url")}>
              {t("settings.ollamaUrl")}
            </FieldLabel>
            <Input
              id={id("ollama-url")}
              value={draft.ollamaUrl}
              onChange={(event) =>
                onChange({ ...draft, ollamaUrl: event.target.value })
              }
            />
          </Field>
          <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
            <Button
              size="sm"
              variant="outline"
              disabled={checking}
              onClick={() => void checkOllama()}
            >
              {t("settings.ollamaCheck")}
            </Button>
            {ollama ? (
              <span
                className={
                  ollama.reachable
                    ? "text-xs text-success"
                    : "text-xs text-destructive"
                }
              >
                {ollama.reachable
                  ? `${t("settings.ollamaOk")} · ${ollama.models.slice(0, 4).join(", ")}`
                  : `${t("settings.ollamaDown")} — ${ollama.detail}`}
              </span>
            ) : null}
          </div>
        </div>
      ) : null}

      {provider === "lmStudio" ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor={id("lm-studio-url")}>
              {t("settings.lmStudioUrl")}
            </FieldLabel>
            <Input
              id={id("lm-studio-url")}
              value={draft.lmStudioUrl}
              onChange={(event) =>
                onChange({ ...draft, lmStudioUrl: event.target.value })
              }
            />
            <FieldDescription>{t("settings.lmStudioHint")}</FieldDescription>
          </Field>
        </div>
      ) : null}

      {group === "api" ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor={id("ai-base-url")}>
              {t("settings.aiBaseUrl")}
            </FieldLabel>
            <Input
              id={id("ai-base-url")}
              value={draft.aiBaseUrl}
              onChange={(event) =>
                onChange({ ...draft, aiBaseUrl: event.target.value })
              }
            />
          </Field>
          <Field className="sm:col-span-2">
            <FieldLabel htmlFor={id("ai-api-key")}>
              {t("settings.aiApiKey")}
            </FieldLabel>
            <Input
              id={id("ai-api-key")}
              type="password"
              autoComplete="off"
              value={draft.aiApiKey}
              onChange={(event) =>
                onChange({ ...draft, aiApiKey: event.target.value })
              }
            />
            <FieldDescription>{t("settings.aiApiKeyHint")}</FieldDescription>
          </Field>
        </div>
      ) : null}

      {provider === "acp" ? (
        <Field>
          <FieldDescription>{t("settings.aiAcpHint")}</FieldDescription>
          <div className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border/70">
            {ACP_AGENTS.map((preset) => {
              const enabledAgents = draft.enabledAgents ?? []
              const active = draft.aiAcpCommand === preset.command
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
                    {active ? (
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
