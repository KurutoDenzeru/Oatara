import { useCallback, useMemo, useState } from "react"
import {
  Check,
  ChevronDown,
  Loader2,
  RefreshCcw,
  Search,
  Star,
} from "lucide-react"
import { useTranslation } from "react-i18next"

import {
  AiModelMark,
  CliPresetMark,
  ProviderMark,
} from "@/components/brand-icon"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { Slider } from "@/components/ui/slider"
import { ACP_AGENTS, customProvidersOf, visibleAgents } from "@/lib/ai"
import { api } from "@/lib/api"
import { cn } from "@/lib/utils"
import type { AiModel, FavoriteModel, Settings } from "@/lib/types"

type Source =
  | { kind: "provider"; provider: string }
  | { kind: "agent"; command: string }

/** Fallback levels when the provider names no reasoning control. */
const EFFORTS = ["low", "medium", "high"]

function sourceKey(source: Source): string {
  return source.kind === "provider"
    ? `provider:${source.provider}`
    : `agent:${source.command}`
}

function encodeSource(source: Source): string {
  return source.kind === "provider"
    ? `p:${source.provider}`
    : `a:${source.command}`
}

function decodeSource(value: string): Source | null {
  if (value.startsWith("a:")) {
    return { kind: "agent", command: value.slice(2) }
  }
  if (!value.startsWith("p:")) {
    return null
  }
  const provider = value.slice(2)
  return provider ? { kind: "provider", provider } : null
}

/**
 * Model selection in the shape editors use: a source rail, a searchable list,
 * and the reasoning level beside it. The rail holds the custom providers and
 * the agents switched on in Settings.
 */
type Catalog = {
  models: AiModel[]
  efforts: string[]
  currentEffort: string
}

// An agent launch costs a process spawn, so its catalog outlives the popout.
// Reopening paints from here; a stale entry refreshes in the background.
const CATALOG_TTL_MS = 5 * 60_000
const catalogCache = new Map<string, { at: number; value: Catalog }>()

const SOURCE_STORAGE_KEY = "oatara:model-source"

function storedSource(): Source | null {
  try {
    return decodeSource(localStorage.getItem(SOURCE_STORAGE_KEY) ?? "")
  } catch {
    return null
  }
}

function rememberSource(source: Source) {
  try {
    localStorage.setItem(SOURCE_STORAGE_KEY, encodeSource(source))
  } catch {
    // Storage can be unavailable in some webviews.
  }
}
const nowMs = () => Date.now()

export function ModelPanel({
  settings,
  onSelect,
  onEffort,
  onFavorites,
  triggerClassName,
  label,
  iconOnly,
}: {
  settings: Settings
  onSelect: (next: {
    provider: string
    command?: string
    modelId: string
  }) => void | Promise<void>
  onEffort: (effort: Settings["thinkingEffort"]) => void | Promise<void>
  onFavorites: (favorites: FavoriteModel[]) => void | Promise<void>
  triggerClassName?: string
  /** Accessible name. Defaults to the Ask bar's "Model". */
  label?: string
  iconOnly?: boolean
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const [cache, setCache] = useState<Record<string, AiModel[]>>({})
  const [effortCache, setEffortCache] = useState<
    Record<string, { values: string[]; current: string }>
  >({})
  const [loadingKey, setLoadingKey] = useState<string | null>(null)
  const [favoritesView, setFavoritesView] = useState(false)

  const providers = customProvidersOf(settings)
  // A stock migrated entry (no name, no key) is not a user provider.
  const railProviders = providers.filter(
    (entry) =>
      !(entry.id === "default" && !entry.name.trim() && !entry.apiKey.trim())
  )
  const currentSource: Source =
    settings.aiProvider === "acp"
      ? { kind: "agent", command: settings.aiAcpCommand }
      : {
          kind: "provider",
          provider:
            settings.activeCustomProviderId ??
            railProviders[0]?.id ??
            settings.aiProvider,
        }
  const [active, setActive] = useState<Source>(() => {
    const stored = storedSource()
    if (
      stored?.kind === "provider" &&
      railProviders.some((entry) => entry.id === stored.provider)
    ) {
      return stored
    }
    const agents = visibleAgents(settings.enabledAgents)
    if (
      stored?.kind === "agent" &&
      agents.some((agent) => agent.command === stored.command)
    ) {
      return stored
    }
    if (
      currentSource.kind === "provider" &&
      !railProviders.some((entry) => entry.id === currentSource.provider)
    ) {
      if (railProviders[0]) {
        return { kind: "provider", provider: railProviders[0].id }
      }
      if (agents[0]) {
        return { kind: "agent", command: agents[0].command }
      }
    }
    return currentSource
  })
  const activeKey = sourceKey(active)
  const favorites = useMemo(
    () => settings.favoriteModels ?? [],
    [settings.favoriteModels]
  )

  const enabledAgents = visibleAgents(settings.enabledAgents)

  const currentModel = settings.aiModel
  const currentLabel =
    cache[sourceKey(currentSource)]?.find((model) => model.id === currentModel)
      ?.name ||
    currentModel.split("/").pop() ||
    t("home.askModel")

  const sourceLabel = (source: Source) =>
    source.kind === "agent"
      ? (ACP_AGENTS.find((agent) => agent.command === source.command)?.label ??
        source.command)
      : (providers.find((entry) => entry.id === source.provider)?.name ??
        source.provider)

  const load = useCallback(
    async (source: Source) => {
      const key = sourceKey(source)
      const entry =
        source.kind === "provider"
          ? providers.find((candidate) => candidate.id === source.provider)
          : undefined
      const payload =
        source.kind === "agent"
          ? {
              ...settings,
              aiProvider: "acp" as const,
              aiAcpCommand: source.command,
              aiModel: "",
            }
          : entry
            ? {
                ...settings,
                aiProvider: entry.shape,
                activeCustomProviderId: entry.id,
                aiBaseUrl: entry.baseUrl,
                aiApiKey: entry.apiKey,
                aiModel: "",
              }
            : {
                ...settings,
                aiProvider: source.provider as Settings["aiProvider"],
                activeCustomProviderId: null,
                aiModel: "",
              }
      const memo = catalogCache.get(key)
      if (memo) {
        setCache((current) => ({ ...current, [key]: memo.value.models }))
        setEffortCache((current) => ({
          ...current,
          [key]: {
            values: memo.value.efforts,
            current: memo.value.currentEffort,
          },
        }))
        if (nowMs() - memo.at < CATALOG_TTL_MS) {
          return
        }
      }
      setLoadingKey(key)
      try {
        // One agent session answers both models and levels. Local providers
        // list models over HTTP and always use the app's three levels.
        const catalog =
          source.kind === "agent"
            ? await api.aiCatalog(payload)
            : {
                models: await api.aiModelsFor(payload),
                efforts: EFFORTS,
                currentEffort: settings.thinkingEffort,
              }
        catalogCache.set(key, { at: nowMs(), value: catalog })
        setCache((current) => ({ ...current, [key]: catalog.models }))
        setEffortCache((current) => ({
          ...current,
          [key]: { values: catalog.efforts, current: catalog.currentEffort },
        }))
      } catch {
        if (memo) {
          return
        }
        setCache((current) => ({ ...current, [key]: [] }))
        setEffortCache((current) => ({
          ...current,
          [key]: { values: EFFORTS, current: settings.thinkingEffort },
        }))
      } finally {
        setLoadingKey((current) => (current === key ? null : current))
      }
    },
    [settings]
  )

  const levelInfo = effortCache[activeKey] ?? {
    values: EFFORTS,
    current: settings.thinkingEffort,
  }
  const levels = levelInfo.values.length > 0 ? levelInfo.values : EFFORTS
  // The saved level wins; otherwise show what the agent is actually using.
  const currentLevel = levels.includes(settings.thinkingEffort)
    ? settings.thinkingEffort
    : levels.includes(levelInfo.current)
      ? levelInfo.current
      : levels[0]
  const levelIndex = Math.max(0, levels.indexOf(currentLevel))
  const models = cache[activeKey]
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (!models) {
      return []
    }
    if (!needle) {
      return models
    }
    return models.filter(
      (model) =>
        model.name.toLowerCase().includes(needle) ||
        model.id.toLowerCase().includes(needle)
    )
  }, [models, query])

  const filteredFavorites = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return favorites.filter(
      (favorite) =>
        !needle ||
        favorite.name.toLowerCase().includes(needle) ||
        favorite.id.toLowerCase().includes(needle)
    )
  }, [favorites, query])

  const isCurrent = (source: Source, id: string) =>
    sourceKey(source) === sourceKey(currentSource) && currentModel === id

  const close = () => {
    setOpen(false)
    setQuery("")
    setFavoritesView(false)
  }

  const chooseFrom = async (source: Source, modelId: string) => {
    if (source.kind === "agent") {
      await onSelect({
        provider: "acp",
        command: source.command,
        modelId,
      })
    } else {
      await onSelect({ provider: source.provider, modelId })
    }
    close()
  }

  const toggleFavorite = async (source: Source, model: AiModel) => {
    const encoded = encodeSource(source)
    const exists = favorites.some(
      (favorite) => favorite.source === encoded && favorite.id === model.id
    )
    await onFavorites(
      exists
        ? favorites.filter(
            (favorite) =>
              !(favorite.source === encoded && favorite.id === model.id)
          )
        : [...favorites, { source: encoded, id: model.id, name: model.name }]
    )
  }

  const removeFavorite = async (favorite: FavoriteModel) => {
    await onFavorites(
      favorites.filter(
        (entry) =>
          !(entry.source === favorite.source && entry.id === favorite.id)
      )
    )
  }

  const chooseFavorite = async (favorite: FavoriteModel) => {
    const source = decodeSource(favorite.source)
    if (!source) {
      return
    }
    setActive(source)
    await chooseFrom(source, favorite.id)
  }

  const railItem = (source: Source, label: string, icon: React.ReactNode) => {
    const activeItem = !favoritesView && sourceKey(source) === activeKey
    return (
      <Tooltip key={sourceKey(source)}>
        <TooltipTrigger asChild>
          <button
            type="button"
            aria-label={label}
            onClick={() => {
              setActive(source)
              rememberSource(source)
              setFavoritesView(false)
              setQuery("")
              void load(source)
            }}
            className={cn(
              "flex size-8 shrink-0 items-center justify-center rounded-md transition-colors",
              activeItem
                ? "bg-accent text-foreground"
                : "text-muted-foreground hover:bg-accent/50 hover:text-foreground"
            )}
          >
            {icon}
          </button>
        </TooltipTrigger>
        <TooltipContent side="bottom">{label}</TooltipContent>
      </Tooltip>
    )
  }

  const empty = favoritesView
    ? t("home.askNoFavorites")
    : models?.length === 0
      ? t("settings.aiModelNone")
      : query
        ? t("settings.aiModelNoMatch")
        : t("settings.aiModelNone")

  return (
    <TooltipProvider delayDuration={200}>
      <Popover
        open={open}
        onOpenChange={(next) => {
          setOpen(next)
          if (next) {
            void load(active)
          }
        }}
      >
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={label ?? t("home.askModel")}
            title={iconOnly ? currentLabel : undefined}
            className={cn(
              "flex h-7 shrink-0 items-center gap-1 rounded-full px-2 text-2xs text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground",
              triggerClassName
            )}
          >
            <AiModelMark id={currentModel} className="size-3" />
            {iconOnly ? null : (
              <span className="max-w-36 truncate">{currentLabel}</span>
            )}
            {iconOnly ? null : (
              <ChevronDown className="ml-auto size-3.5" strokeWidth={2} />
            )}
          </button>
        </PopoverTrigger>
        <PopoverContent
          align="end"
          side="top"
          className="w-[min(440px,94vw)] overflow-hidden p-0"
          onKeyDown={(event) => {
            if (!event.metaKey) {
              return
            }
            const index = Number(event.key) - 1
            if (index < 0 || index > 4) {
              return
            }
            if (favoritesView) {
              const favorite = filteredFavorites[index]
              if (favorite) {
                event.preventDefault()
                void chooseFavorite(favorite)
              }
              return
            }
            const model = filtered[index]
            if (model) {
              event.preventDefault()
              void chooseFrom(active, model.id)
            }
          }}
        >
          <div className="flex items-center gap-1 overflow-x-auto border-b border-border/70 px-2 py-2">
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-label={t("home.askFavorites")}
                  onClick={() => {
                    setFavoritesView(true)
                    setQuery("")
                  }}
                  className={cn(
                    "flex size-8 shrink-0 items-center justify-center rounded-md transition-colors",
                    favoritesView
                      ? "bg-accent text-foreground"
                      : "text-muted-foreground hover:bg-accent/50 hover:text-foreground"
                  )}
                >
                  <Star
                    className={cn("size-4", favoritesView && "fill-current")}
                    strokeWidth={1.75}
                  />
                </button>
              </TooltipTrigger>
              <TooltipContent side="bottom">
                {t("home.askFavorites")}
              </TooltipContent>
            </Tooltip>
            {railProviders.length > 0 ? (
              <>
                <span className="mx-1 h-6 w-px shrink-0 bg-border" />
                {railProviders.map((entry) =>
                  railItem(
                    { kind: "provider", provider: entry.id },
                    entry.name || entry.id,
                    <ProviderMark provider={entry.shape} className="size-4" />
                  )
                )}
              </>
            ) : null}
            <span className="mx-1 h-6 w-px shrink-0 bg-border" />
            {enabledAgents.map((agent) =>
              railItem(
                { kind: "agent", command: agent.command },
                agent.label,
                <CliPresetMark
                  agent={agent.id}
                  command={agent.command}
                  className="size-4"
                />
              )
            )}
          </div>
          <div className="flex max-h-[min(300px,55vh)] min-h-[132px]">
            <div className="flex min-w-0 flex-1 flex-col">
              <div className="flex items-center gap-2 border-b border-border/70 px-3 py-2">
                <Search className="size-3.5 shrink-0 text-muted-foreground" />
                <input
                  autoFocus
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={t("settings.aiModelSearch")}
                  aria-label={t("settings.aiModelSearch")}
                  className="h-6 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
                />
                {favoritesView ? null : (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        aria-label={t("settings.aiModelRefresh")}
                        onClick={() => void load(active)}
                        className="flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-accent/60 hover:text-foreground"
                      >
                        {loadingKey === activeKey ? (
                          <Loader2
                            className="size-3.5 animate-spin"
                            strokeWidth={1.75}
                          />
                        ) : (
                          <RefreshCcw className="size-3.5" strokeWidth={1.75} />
                        )}
                      </button>
                    </TooltipTrigger>
                    <TooltipContent>
                      {t("settings.aiModelRefresh")}
                    </TooltipContent>
                  </Tooltip>
                )}
              </div>

              <div className="min-h-0 flex-1 overflow-y-auto p-1">
                {favoritesView ? (
                  filteredFavorites.length === 0 ? (
                    <p className="px-3 py-6 text-xs leading-relaxed text-muted-foreground">
                      {t("home.askNoFavorites")}
                    </p>
                  ) : (
                    filteredFavorites.map((favorite) => (
                      <div
                        key={`${favorite.source}:${favorite.id}`}
                        className="flex items-center gap-1 rounded-md hover:bg-accent/60"
                      >
                        <button
                          type="button"
                          onClick={() => void chooseFavorite(favorite)}
                          className="flex min-w-0 flex-1 items-start gap-2.5 px-2.5 py-2 text-left"
                        >
                          <AiModelMark
                            id={favorite.id}
                            className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
                          />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm">
                              {favorite.name}
                            </span>
                            <span className="block truncate font-mono text-2xs text-muted-foreground">
                              {sourceLabel(
                                decodeSource(favorite.source) ?? {
                                  kind: "provider",
                                  provider: providers[0]?.id ?? "openai",
                                }
                              )}
                            </span>
                          </span>
                        </button>
                        <button
                          type="button"
                          aria-label={t("home.unfavorite")}
                          onClick={() => void removeFavorite(favorite)}
                          className="mr-1.5 rounded p-1 text-muted-foreground hover:text-foreground"
                        >
                          <Star className="size-3.5 fill-current" />
                        </button>
                      </div>
                    ))
                  )
                ) : loadingKey === activeKey && !models ? (
                  <p className="flex items-center gap-2 px-3 py-6 text-xs text-muted-foreground">
                    <Loader2
                      className="size-3.5 animate-spin"
                      strokeWidth={1.75}
                    />
                    {t("common.loading")}
                  </p>
                ) : filtered.length === 0 ? (
                  <p className="px-3 py-6 text-xs leading-relaxed text-muted-foreground">
                    {empty}
                  </p>
                ) : (
                  filtered.map((model, index) => (
                    <div
                      key={model.id}
                      className="flex items-center gap-1 rounded-md hover:bg-accent/60"
                    >
                      <button
                        type="button"
                        onClick={() => void chooseFrom(active, model.id)}
                        className="flex min-w-0 flex-1 items-start gap-2.5 px-2.5 py-2 text-left"
                      >
                        <AiModelMark
                          id={model.id}
                          className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm">
                            {model.name}
                          </span>
                          {model.id !== model.name ? (
                            <span className="block truncate font-mono text-2xs text-muted-foreground">
                              {model.id}
                            </span>
                          ) : null}
                        </span>
                        {index < 5 ? (
                          <span className="mt-0.5 shrink-0 font-mono text-2xs text-muted-foreground/70">
                            ⌘{index + 1}
                          </span>
                        ) : null}
                        {isCurrent(active, model.id) ? (
                          <Check
                            className="mt-1 size-3.5 shrink-0"
                            strokeWidth={2}
                          />
                        ) : null}
                      </button>
                      <button
                        type="button"
                        aria-label={
                          favorites.some(
                            (favorite) =>
                              favorite.source === encodeSource(active) &&
                              favorite.id === model.id
                          )
                            ? t("home.unfavorite")
                            : t("home.favorite")
                        }
                        onClick={() => void toggleFavorite(active, model)}
                        className="mr-1.5 rounded p-1 text-muted-foreground hover:text-foreground"
                      >
                        <Star
                          className={cn(
                            "size-3.5",
                            favorites.some(
                              (favorite) =>
                                favorite.source === encodeSource(active) &&
                                favorite.id === model.id
                            ) && "fill-current"
                          )}
                          strokeWidth={1.75}
                        />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          <div className="border-t border-border/70 px-3 py-2.5">
            <div className="flex items-center justify-between gap-3">
              <p className="min-w-0 truncate text-2xs text-muted-foreground">
                {favoritesView ? t("home.askFavorites") : currentLabel}
              </p>
              <p className="shrink-0 text-2xs font-medium">
                {t("home.askEffort")}
              </p>
            </div>
            <div className="mt-2 flex items-center gap-3">
              <Slider
                value={[levelIndex]}
                min={0}
                max={Math.max(0, levels.length - 1)}
                step={1}
                onValueChange={([next]) => {
                  const level = levels[next]
                  if (level) {
                    void onEffort(level)
                  }
                }}
                aria-label={t("home.askEffort")}
                className="min-w-0 flex-1 [&_[data-slot=slider-thumb]]:size-3.5 [&_[data-slot=slider-thumb]]:border-primary [&_[data-slot=slider-thumb]]:bg-background [&_[data-slot=slider-thumb]]:shadow-sm [&_[data-slot=slider-track]]:h-1.5 [&_[data-slot=slider-track]]:bg-muted"
              />
              <span className="w-12 shrink-0 text-right text-2xs font-medium capitalize tabular-nums">
                {currentLevel}
              </span>
            </div>
            {levels.length > 1 ? (
              <div className="mt-1.5 flex items-center gap-3">
                <div className="flex min-w-0 flex-1 items-center justify-between">
                  {levels.map((level, index) => (
                    <button
                      key={level}
                      type="button"
                      onClick={() => void onEffort(level)}
                      aria-label={level}
                      aria-pressed={index === levelIndex}
                      className={cn(
                        "rounded px-1 py-0.5 text-2xs capitalize transition-colors",
                        index === levelIndex
                          ? "bg-primary/15 text-foreground"
                          : "text-muted-foreground/70 hover:text-muted-foreground"
                      )}
                    >
                      {level}
                    </button>
                  ))}
                </div>
                {/* Keeps the stops aligned with the track, not the value. */}
                <span aria-hidden className="w-12 shrink-0" />
              </div>
            ) : null}
          </div>
        </PopoverContent>
      </Popover>
    </TooltipProvider>
  )
}
