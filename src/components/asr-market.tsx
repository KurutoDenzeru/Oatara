import { useEffect, useMemo, useState } from "react"
import {
  CheckCircle2,
  ChevronDown,
  Download,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Flame,
  Trash2,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  Search,
} from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { AiModelMark, ModelMark } from "@/components/brand-icon"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { Input } from "@/components/ui/input"
import { Progress } from "@/components/ui/progress"
import { useQuery } from "@/hooks/use-query"
import { api, events } from "@/lib/api"
import { formatBytes } from "@/lib/format"
import type { AsrMarketModel, Family, FamilyStatus } from "@/lib/types"

type SortKey = "best" | "downloads" | "likes" | "recent"

const PAGE_SIZE = 10

type Entry =
  | { kind: "local"; family: FamilyStatus; market: AsrMarketModel | null }
  | { kind: "market"; model: AsrMarketModel }

const KNOWN_WORDS: Record<string, string> = {
  whisper: "Whisper",
  parakeet: "Parakeet",
  sensevoice: "SenseVoice",
  moonshine: "Moonshine",
  voxtral: "Voxtral",
  canary: "Canary",
  qwen3: "Qwen3",
  granite: "Granite",
  nemotron: "Nemotron",
  tdt: "TDT",
  asr: "ASR",
  llm: "LLM",
  gguf: "GGUF",
  wav2vec2: "Wav2vec2",
  cohere: "Cohere",
  transcribe: "Transcribe",
  distil: "Distil",
  turbo: "Turbo",
}

/** Proper title label for a Hub repo, in place of the raw model id. */
export function marketTitle(model: AsrMarketModel): string {
  return model.name
    .split(/[-_]+/)
    .filter(Boolean)
    .map((word) => {
      const known = KNOWN_WORDS[word.toLowerCase()]
      if (known) {
        return known
      }
      if (/^[\d.]/.test(word)) {
        return word.toUpperCase()
      }
      if (/^v\d/.test(word)) {
        return word.toUpperCase()
      }
      return word.charAt(0).toUpperCase() + word.slice(1)
    })
    .join(" ")
}

const LICENSE_LABELS: Record<string, string> = {
  "apache-2.0": "Apache-2.0",
  mit: "MIT",
  "cc-by-4.0": "CC-BY-4.0",
  "cc-by-nc-4.0": "CC-BY-NC-4.0",
  "cc-by-sa-4.0": "CC-BY-SA-4.0",
  "bsd-3-clause": "BSD-3-Clause",
  "bsd-2-clause": "BSD-2-Clause",
  "cc0-1.0": "CC0-1.0",
  "mpl-2.0": "MPL-2.0",
  isc: "ISC",
  unlicense: "Unlicense",
  "lgpl-3.0-only": "LGPL-3.0",
  "lgpl-3.0-or-later": "LGPL-3.0+",
  "gpl-3.0": "GPL-3.0",
  "gpl-3.0-only": "GPL-3.0",
  "gpl-3.0-or-later": "GPL-3.0+",
}

/** One license label for badges: Apache-2.0, MIT, CC-BY-4.0. */
export function licenseLabel(raw: string): string {
  const key = raw
    .toLowerCase()
    .replace(/\s*\(.*\)\s*$/, "")
    .trim()
  return LICENSE_LABELS[key] ?? raw
}

function compact(count: number): string {
  return new Intl.NumberFormat(undefined, {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(count)
}

/** A Hub repo that a sherpa-onnx family installs from its own release. */
function matchesFamily(family: string, model: AsrMarketModel): boolean {
  const name = model.name.toLowerCase()
  switch (family) {
    case "parakeet":
      return name.includes("parakeet") && !name.includes("-v2")
    case "sense_voice":
      return name.includes("sensevoice")
    case "whisper":
      return name.startsWith("whisper-small") || name === "whisper"
    case "whisper_medium":
      return name.startsWith("whisper-medium")
    case "cohere_transcribe":
      return name.includes("cohere")
    case "canary_flash":
      return name.includes("canary-180m-flash")
    case "whisper_tiny":
      return name.startsWith("whisper-tiny")
    case "whisper_base":
      return name.startsWith("whisper-base")
    case "whisper_large":
      return name === "whisper-large-v3"
    case "whisper_turbo":
      return (
        name.includes("whisper-large-v3-turbo") ||
        name.startsWith("whisper-turbo")
      )
    case "distil_whisper":
      return name.includes("distil-whisper")
    case "parakeet_v2":
      return name.includes("parakeet") && name.includes("-v2")
    case "moonshine_tiny":
      return name.includes("moonshine-tiny")
    case "qwen3_asr":
      return name.includes("qwen3-asr") || name.includes("qwen3_asr")
    default:
      return false
  }
}

/** Vendors with a cached brand mark in AiModelMark. Others keep the avatar. */
const VENDOR_HINT =
  /openai|whisper|gpt|codex|nvidia|nemotron|parakeet|canary|qwen|alibaba|mistral|meta|llama|google|gemini|deepseek|anthropic|claude|moonshot|kimi|minimax|glm|z-ai|zhipu|grok|xai|perplexity|hugging|ollama|lmstudio|cohere/

function hasVendorMark(id: string): boolean {
  return VENDOR_HINT.test(id.toLowerCase())
}

function downloadsOf(entry: Entry): number {
  return entry.kind === "local"
    ? (entry.market?.downloads ?? 0)
    : entry.model.downloads
}

function likesOf(entry: Entry): number {
  return entry.kind === "local" ? (entry.market?.likes ?? 0) : entry.model.likes
}

function recentOf(entry: Entry): string {
  const model = entry.kind === "local" ? entry.market : entry.model
  return model?.lastModified ?? model?.createdAt ?? ""
}

interface AsrModelsListProps {
  families: FamilyStatus[]
  installing: { family: string; done: number; total: number } | null
  onInstall: (family: Family) => void
  onUninstall?: (model: FamilyStatus) => void
  recommendedFamily?: Family | null
  showTips?: boolean
  bordered?: boolean
}

/**
 * One list for speech models: the installable families Muesli manages, then
 * open-weight market models from Hugging Face. Local rows always render, so
 * an installed model stays manageable when a market listing fails or a Hub
 * repo is delisted. Market rows open the Hub page.
 */
export function AsrModelsList({
  families,
  installing,
  onInstall,
  onUninstall,
  recommendedFamily = null,
  showTips = false,
  bordered = false,
}: AsrModelsListProps) {
  const { t, i18n } = useTranslation()
  const market = useQuery(() => api.asrMarket(), [])
  const downloadedQuery = useQuery(api.downloadedMarketModels, [])
  const [downloadedExtra, setDownloadedExtra] = useState<string[] | null>(null)
  const downloaded = useMemo(
    () => new Set(downloadedExtra ?? downloadedQuery.data ?? []),
    [downloadedExtra, downloadedQuery.data]
  )
  const [marketProgress, setMarketProgress] = useState<{
    id: string
    done: number
    total: number
  } | null>(null)

  useEffect(() => {
    const unlisten = events.modelProgress((payload) => {
      if (payload.family.startsWith("market:")) {
        setMarketProgress({
          id: payload.family.slice(7),
          done: payload.done,
          total: payload.total,
        })
      }
    })
    return () => {
      void unlisten.then((stop) => stop())
    }
  }, [])
  const [filter, setFilter] = useState("")
  const [sort, setSort] = useState<SortKey>("best")
  const [installableOnly, setInstallableOnly] = useState(false)
  const [page, setPage] = useState(1)
  const [spinning, setSpinning] = useState(false)

  const entries = useMemo<Entry[]>(() => {
    const catalog = market.data ?? []
    const used = new Set<string>()
    const locals: Entry[] = families.map((family) => {
      const match =
        catalog.find(
          (model) => !used.has(model.id) && matchesFamily(family.family, model)
        ) ?? null
      if (match) {
        used.add(match.id)
      }
      return { kind: "local", family, market: match }
    })
    const marketOnly: Entry[] = catalog
      .filter((model) => !used.has(model.id))
      .map((model) => ({ kind: "market" as const, model }))

    const needle = filter.trim().toLowerCase()
    const matchesFilter = (entry: Entry) => {
      if (!needle) {
        return true
      }
      const haystack =
        entry.kind === "local"
          ? [
              entry.family.label,
              entry.family.family,
              entry.family.license,
              entry.market?.id ?? "",
            ]
          : [
              marketTitle(entry.model),
              entry.model.id,
              entry.model.author,
              entry.model.license,
              entry.model.library ?? "",
            ]
      return haystack.some((value) => value.toLowerCase().includes(needle))
    }

    let all = [...locals, ...marketOnly].filter(matchesFilter)
    if (installableOnly) {
      all = all.filter((entry) => entry.kind === "local")
    }
    switch (sort) {
      case "downloads":
        return all.sort((a, b) => downloadsOf(b) - downloadsOf(a))
      case "likes":
        return all.sort((a, b) => likesOf(b) - likesOf(a))
      case "recent":
        return all.sort((a, b) => recentOf(b).localeCompare(recentOf(a)))
      default:
        return [
          ...all.filter((entry) => entry.kind === "local"),
          ...all.filter((entry) => entry.kind === "market"),
        ]
    }
  }, [market.data, families, filter, installableOnly, sort])

  const sortLabel =
    sort === "downloads"
      ? t("settings.asrSortDownloads")
      : sort === "likes"
        ? t("settings.asrSortLikes")
        : sort === "recent"
          ? t("settings.asrSortRecent")
          : t("settings.asrSortBest")

  const pageCount = Math.max(1, Math.ceil(entries.length / PAGE_SIZE))
  const currentPage = Math.min(page, pageCount)
  const pageEntries = entries.slice(
    (currentPage - 1) * PAGE_SIZE,
    currentPage * PAGE_SIZE
  )

  const refresh = () => {
    market.reload()
    setSpinning(true)
    window.setTimeout(() => setSpinning(false), 600)
  }

  const downloadModel = async (model: AsrMarketModel) => {
    try {
      setDownloadedExtra(await api.downloadMarketModel(model.id))
    } catch {
      toast.error(t("settings.asrMarketError"))
    } finally {
      setMarketProgress(null)
    }
  }

  const removeDownloaded = async (model: AsrMarketModel) => {
    setRemovingId(model.id)
    try {
      setDownloadedExtra(await api.removeMarketModel(model.id))
    } catch {
      toast.error(t("settings.asrMarketError"))
    } finally {
      setRemovingId(null)
    }
  }

  const [pausedIds, setPausedIds] = useState<ReadonlySet<string>>(new Set())
  const [pausedFamilies, setPausedFamilies] = useState<ReadonlySet<string>>(
    new Set()
  )

  const [confirmRemove, setConfirmRemove] = useState<AsrMarketModel | null>(
    null
  )
  const [removingId, setRemovingId] = useState<string | null>(null)

  const togglePause = async (model: AsrMarketModel) => {
    const paused = !pausedIds.has(model.id)
    setPausedIds((current) => {
      const next = new Set(current)
      if (paused) {
        next.add(model.id)
      } else {
        next.delete(model.id)
      }
      return next
    })
    try {
      if (paused) {
        await api.pauseMarketDownload(model.id)
      } else {
        await api.resumeMarketDownload(model.id)
      }
    } catch {
      setPausedIds((current) => {
        const next = new Set(current)
        if (paused) {
          next.delete(model.id)
        } else {
          next.add(model.id)
        }
        return next
      })
    }
  }

  const toggleFamilyPause = async (model: FamilyStatus) => {
    const paused = !pausedFamilies.has(model.family)
    setPausedFamilies((current) => {
      const next = new Set(current)
      if (paused) {
        next.add(model.family)
      } else {
        next.delete(model.family)
      }
      return next
    })
    try {
      if (paused) {
        await api.pauseModelInstall(model.family)
      } else {
        await api.resumeModelInstall(model.family)
      }
    } catch {
      setPausedFamilies((current) => {
        const next = new Set(current)
        if (paused) {
          next.delete(model.family)
        } else {
          next.add(model.family)
        }
        return next
      })
    }
  }

  const open = (url: string) => {
    api.openUrl(url).catch(() => {
      toast.error(t("settings.asrMarketError"))
    })
  }

  const formatUpdated = (model: AsrMarketModel) => {
    const raw = model.lastModified ?? model.createdAt
    if (!raw) {
      return null
    }
    return new Intl.DateTimeFormat(i18n.language, {
      day: "numeric",
      month: "short",
      year: "numeric",
    }).format(new Date(raw))
  }

  const localRow = (entry: Extract<Entry, { kind: "local" }>) => {
    const model = entry.family
    const market = entry.market
    const progress =
      installing?.family === model.id && installing.total > 0
        ? Math.round((installing.done / installing.total) * 100)
        : null
    const recommended =
      recommendedFamily !== null && model.family === recommendedFamily
    const updated = market ? formatUpdated(market) : null
    const familyPaused = pausedFamilies.has(model.family)
    return (
      <div
        key={model.id}
        className="flex items-center gap-3 py-4 first:pt-0 last:pb-0"
      >
        <span className="flex size-8 shrink-0 items-center justify-center text-muted-foreground">
          <ModelMark family={model.family} className="size-4" />
        </span>
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium">{model.label}</span>
            {recommended ? (
              <Badge variant="secondary" className="text-2xs">
                {t("onboarding.model.recommended")}
              </Badge>
            ) : null}
            <Badge variant="outline" className="text-2xs">
              {licenseLabel(model.license)}
            </Badge>
          </div>
          {showTips ? (
            <p className="max-w-[52ch] text-xs leading-relaxed text-muted-foreground">
              {t(`onboarding.model.tips.${model.family}`)}
            </p>
          ) : null}
          <p className="text-xs text-muted-foreground">
            {t("settings.license")}: {model.license}
          </p>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground tabular-nums">
            <span>
              {model.installed
                ? t("settings.sizeOnDisk", {
                    size: formatBytes(model.diskBytes),
                  })
                : t("settings.sizeDownload", {
                    size: formatBytes(model.sizeBytes),
                  })}
            </span>
            {entry.market ? (
              <span>
                {t("settings.asrDownloads", {
                  count: compact(entry.market.downloads),
                })}
              </span>
            ) : null}
          </div>
          {updated ? (
            <p className="text-xs text-muted-foreground">
              {t("settings.asrUpdated", { date: updated })}
            </p>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center">
          {progress !== null ? (
            <div className="flex items-center gap-2">
              <div className="w-40 space-y-1">
                <Progress value={progress} />
                <p className="text-2xs text-muted-foreground tabular-nums">
                  {t("settings.installingSize", {
                    percent: progress,
                    done: formatBytes(installing?.done ?? 0),
                    total:
                      installing && installing.total > 0
                        ? formatBytes(installing.total)
                        : "…",
                  })}
                </p>
              </div>
              <button
                type="button"
                className="flex size-8 shrink-0 items-center justify-center rounded-full border border-border transition-colors hover:bg-accent"
                aria-label={
                  familyPaused
                    ? t("settings.asrResume")
                    : t("settings.asrPause")
                }
                title={
                  familyPaused
                    ? t("settings.asrResume")
                    : t("settings.asrPause")
                }
                onClick={() => void toggleFamilyPause(model)}
              >
                {familyPaused ? (
                  <Play className="size-3.5" strokeWidth={1.75} />
                ) : (
                  <Pause className="size-3.5" strokeWidth={1.75} />
                )}
              </button>
            </div>
          ) : model.installed ? (
            onUninstall ? (
              <div className="flex items-center overflow-hidden rounded-full border border-border">
                <button
                  type="button"
                  className="flex h-8 items-center rounded-l-full px-3 text-xs font-medium transition-colors hover:bg-accent"
                  onClick={() => onUninstall(model)}
                >
                  {t("settings.uninstall")}
                </button>
                {entry.market ? (
                  <>
                    <span aria-hidden className="h-5 w-px bg-border" />
                    <button
                      type="button"
                      className="flex h-8 w-9 items-center justify-center transition-colors hover:bg-accent"
                      aria-label={`${t("settings.asrView")}: ${entry.market.id}`}
                      title={t("settings.asrView")}
                      onClick={() => market && open(market.url)}
                    >
                      <ExternalLink className="size-3.5" strokeWidth={1.75} />
                    </button>
                  </>
                ) : null}
              </div>
            ) : (
              <div className="flex items-center gap-1">
                <Badge variant="secondary" className="gap-1 text-2xs">
                  <CheckCircle2 className="size-3" strokeWidth={2} />
                  {t("settings.modelInstalled")}
                </Badge>
                {entry.market ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`${t("settings.asrView")}: ${entry.market.id}`}
                    title={t("settings.asrView")}
                    onClick={() => market && open(market.url)}
                  >
                    <ExternalLink className="size-3.5" strokeWidth={1.75} />
                  </Button>
                ) : null}
              </div>
            )
          ) : (
            <div className="flex items-center overflow-hidden rounded-full border border-border">
              <button
                type="button"
                className="flex h-8 items-center gap-1.5 rounded-l-full px-3 text-xs font-medium transition-colors hover:bg-accent disabled:pointer-events-none disabled:opacity-50"
                disabled={installing !== null}
                onClick={() => onInstall(model.family)}
              >
                <Download className="size-3.5" strokeWidth={1.75} />
                {t("settings.install")}
              </button>
              {entry.market ? (
                <>
                  <span aria-hidden className="h-5 w-px bg-border" />
                  <button
                    type="button"
                    className="flex h-8 w-9 items-center justify-center transition-colors hover:bg-accent"
                    aria-label={`${t("settings.asrView")}: ${entry.market.id}`}
                    title={t("settings.asrView")}
                    onClick={() => market && open(market.url)}
                  >
                    <ExternalLink className="size-3.5" strokeWidth={1.75} />
                  </button>
                </>
              ) : null}
            </div>
          )}
        </div>
      </div>
    )
  }

  const marketRow = (entry: Extract<Entry, { kind: "market" }>) => {
    const model = entry.model
    const updated = formatUpdated(model)
    const paused = pausedIds.has(model.id)
    return (
      <div
        key={model.id}
        className="relative flex items-center gap-3 py-4 first:pt-0 last:pb-0"
      >
        {hasVendorMark(model.id) ? (
          <span className="flex size-8 shrink-0 items-center justify-center text-muted-foreground">
            <AiModelMark id={model.id} className="size-4" />
          </span>
        ) : (
          <Avatar className="size-8 shrink-0">
            <AvatarImage
              src={model.avatarUrl}
              alt={model.author}
              className={model.author === "openai" ? "dark:invert" : undefined}
            />
            <AvatarFallback className="text-2xs">
              {model.author.slice(0, 1).toUpperCase()}
            </AvatarFallback>
          </Avatar>
        )}
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="min-w-0 truncate text-sm font-medium">
              {marketTitle(model)}
            </span>
            <Badge variant="outline" className="text-2xs">
              {licenseLabel(model.license)}
            </Badge>
            {model.trendingScore && model.trendingScore > 0 ? (
              <span className="inline-flex items-center gap-0.5 text-2xs font-medium text-amber-500">
                <Flame className="size-3" strokeWidth={2} />
                {compact(model.trendingScore)}
              </span>
            ) : null}
          </div>
          <p className="text-xs text-muted-foreground">
            {model.author}
            {model.library ? ` · ${model.library}` : ""}
          </p>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground tabular-nums">
            {model.sizeBytes > 0 ? (
              <span>
                {t("settings.sizeDownload", {
                  size: formatBytes(model.sizeBytes),
                })}
              </span>
            ) : null}
            <span>
              {t("settings.asrDownloads", { count: compact(model.downloads) })}
            </span>
            <span>
              {t("settings.asrLikes", { count: compact(model.likes) })}
            </span>
          </div>
          {updated ? (
            <p className="text-xs text-muted-foreground">
              {t("settings.asrUpdated", { date: updated })}
            </p>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center overflow-hidden rounded-full border border-border">
          {removingId === model.id ? (
            <span className="flex h-8 items-center gap-1.5 rounded-l-full px-3 text-xs font-medium">
              <Loader2 className="size-3.5 animate-spin" strokeWidth={1.75} />
              {t("settings.asrUninstalling")}
            </span>
          ) : downloaded.has(model.id) ? (
            <button
              type="button"
              className="flex h-8 items-center gap-1.5 rounded-l-full px-3 text-xs font-medium transition-colors hover:bg-accent"
              aria-label={`${t("settings.asrRemove")}: ${model.id}`}
              title={t("settings.asrRemove")}
              onClick={() => setConfirmRemove(model)}
            >
              <Trash2 className="size-3.5" strokeWidth={1.75} />
              {t("settings.asrRemove")}
            </button>
          ) : marketProgress?.id === model.id ? (
            <button
              type="button"
              className="flex h-8 items-center gap-1.5 rounded-l-full px-3 text-xs font-medium tabular-nums transition-colors hover:bg-accent"
              aria-label={
                paused ? t("settings.asrResume") : t("settings.asrPause")
              }
              title={paused ? t("settings.asrResume") : t("settings.asrPause")}
              onClick={() => void togglePause(model)}
            >
              {paused ? (
                <Play className="size-3.5" strokeWidth={1.75} />
              ) : (
                <Pause className="size-3.5" strokeWidth={1.75} />
              )}
              {paused
                ? t("settings.asrPaused")
                : marketProgress.total > 0
                  ? t("settings.asrDownloading", {
                      percent: Math.min(
                        100,
                        Math.round(
                          (marketProgress.done / marketProgress.total) * 100
                        )
                      ),
                    })
                  : t("settings.asrInstalling")}
            </button>
          ) : (
            <button
              type="button"
              className="flex h-8 items-center gap-1.5 rounded-l-full px-3 text-xs font-medium transition-colors hover:bg-accent"
              aria-label={`${t("settings.asrDownloadFiles")}: ${model.id}`}
              title={t("settings.asrDownloadFiles")}
              onClick={() => void downloadModel(model)}
            >
              <Download className="size-3.5" strokeWidth={1.75} />
              {t("settings.asrDownload")}
            </button>
          )}
          <span aria-hidden className="h-5 w-px bg-border" />
          <button
            type="button"
            className="flex h-8 w-9 items-center justify-center transition-colors hover:bg-accent"
            aria-label={`${t("settings.asrView")}: ${model.id}`}
            title={t("settings.asrView")}
            onClick={() => open(model.url)}
          >
            <ExternalLink className="size-3.5" strokeWidth={1.75} />
          </button>
        </div>
        {marketProgress?.id === model.id ? (
          <Progress
            value={
              marketProgress.total > 0
                ? Math.min(
                    100,
                    Math.round(
                      (marketProgress.done / marketProgress.total) * 100
                    )
                  )
                : null
            }
            className="absolute right-0 bottom-0 left-0 h-1 rounded-none"
          />
        ) : null}
        {removingId === model.id ? (
          <div className="absolute right-0 bottom-0 left-0 h-1 overflow-hidden bg-muted">
            <div className="animate-remove-slide h-full w-1/3 bg-primary" />
          </div>
        ) : null}
      </div>
    )
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <Search
            className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
            strokeWidth={1.75}
          />
          <Input
            value={filter}
            onChange={(event) => {
              setFilter(event.target.value)
              setPage(1)
            }}
            placeholder={t("settings.asrFilter")}
            aria-label={t("settings.asrFilter")}
            className="h-8 pl-8 text-xs"
          />
        </div>
        <div className="flex shrink-0 items-center overflow-hidden rounded-full border border-border">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                size="sm"
                variant="ghost"
                className="h-9 shrink-0 rounded-none px-4 text-xs"
              >
                {sortLabel}
                <ChevronDown className="size-3.5" strokeWidth={1.75} />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-64">
              <DropdownMenuLabel>{t("settings.asrSort")}</DropdownMenuLabel>
              <DropdownMenuRadioGroup
                value={sort}
                onValueChange={(value) => {
                  setSort(value as SortKey)
                  setPage(1)
                }}
              >
                <DropdownMenuRadioItem value="best">
                  {t("settings.asrSortBest")}
                </DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="downloads">
                  {t("settings.asrSortDownloads")}
                </DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="likes">
                  {t("settings.asrSortLikes")}
                </DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="recent">
                  {t("settings.asrSortRecent")}
                </DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
              <DropdownMenuSeparator />
              <DropdownMenuCheckboxItem
                checked={installableOnly}
                onCheckedChange={(checked) => {
                  setInstallableOnly(checked === true)
                  setPage(1)
                }}
              >
                {t("settings.asrOnlyInstallable")}
              </DropdownMenuCheckboxItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <span aria-hidden className="h-5 w-px bg-border" />
          <TooltipProvider delayDuration={300}>
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  className="flex h-9 w-10 items-center justify-center transition-colors hover:bg-accent"
                  aria-label={t("settings.asrRetry")}
                  onClick={refresh}
                >
                  <RefreshCw
                    className={`size-3.5 ${spinning ? "animate-spin" : ""}`}
                    strokeWidth={1.75}
                  />
                </button>
              </TooltipTrigger>
              <TooltipContent side="bottom">
                {t("settings.asrRetry")}
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
        </div>
      </div>

      <div
        className={bordered ? "rounded-xl border border-border/70 px-3" : ""}
      >
        <div className="divide-y divide-border/60">
          {pageEntries.map((entry) =>
            entry.kind === "local" ? localRow(entry) : marketRow(entry)
          )}
          {entries.length === 0 ? (
            <p className="py-6 text-xs text-muted-foreground">
              {t("settings.asrFilterEmpty")}
            </p>
          ) : null}
          {market.loading ? (
            <p className="flex items-center gap-2 py-4 text-xs text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin" strokeWidth={1.75} />
              {t("settings.asrLoading")}
            </p>
          ) : null}
        </div>
      </div>

      {pageCount > 1 ? (
        <nav
          className="flex items-center justify-between"
          aria-label={t("settings.asrPageLabel")}
        >
          <Button
            size="sm"
            variant="outline"
            disabled={currentPage <= 1}
            onClick={() => setPage((value) => Math.max(1, value - 1))}
          >
            <ChevronLeft className="size-3.5" strokeWidth={1.75} />
            {t("settings.asrPrev")}
          </Button>
          <span className="text-2xs text-muted-foreground tabular-nums">
            {t("settings.asrPage", {
              current: currentPage,
              total: pageCount,
            })}
          </span>
          <Button
            size="sm"
            variant="outline"
            disabled={currentPage >= pageCount}
            onClick={() => setPage((value) => Math.min(pageCount, value + 1))}
          >
            {t("settings.asrNext")}
            <ChevronRight className="size-3.5" strokeWidth={1.75} />
          </Button>
        </nav>
      ) : null}

      {market.error ? (
        <div className="flex items-center justify-between gap-3">
          <p className="text-2xs text-destructive">
            {t("settings.asrMarketError")}
          </p>
          <Button size="sm" variant="ghost" onClick={() => market.reload()}>
            {t("settings.asrRetry")}
          </Button>
        </div>
      ) : null}

      <AlertDialog
        open={confirmRemove !== null}
        onOpenChange={(open) => {
          if (!open) {
            setConfirmRemove(null)
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("settings.uninstallTitle", {
                model: confirmRemove ? marketTitle(confirmRemove) : "",
              })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("settings.uninstallBody")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              disabled={
                confirmRemove !== null && removingId === confirmRemove.id
              }
              onClick={() => {
                if (confirmRemove) {
                  void removeDownloaded(confirmRemove)
                }
              }}
            >
              {t("settings.asrRemove")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
