import { useEffect, useMemo, useRef, useState } from "react"
import {
  CheckCircle2,
  ChevronDown,
  Download,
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
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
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
    case "paraformer":
      return name.includes("paraformer")
    default:
      return false
  }
}

/** Vendors with a cached brand mark in AiModelMark. Others keep the avatar. */
const VENDOR_HINT =
  /openai|whisper|gpt|codex|nvidia|nemotron|parakeet|canary|qwen|alibaba|mistral|voxtral|meta|llama|google|gemini|deepseek|anthropic|claude|moonshot|kimi|minimax|glm|z-ai|zhipu|grok|xai|perplexity|hugging|ollama|lmstudio|cohere/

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

function isInstalledEntry(entry: Entry, downloaded: Set<string>): boolean {
  return entry.kind === "local"
    ? entry.family.installed
    : downloaded.has(entry.model.id)
}

function engineOf(entry: Entry): string {
  return entry.kind === "local"
    ? entry.family.engine || "ONNX"
    : entry.model.engine || "ONNX"
}

function bestScore(entry: Entry): number {
  const model = entry.kind === "local" ? entry.market : entry.model
  if (!model) return 0
  return model.trendingScore ?? model.downloads
}

// Parent families outrank children in Best Match. A generic repo must
// never outrank its curated local counterpart on trending score alone.
const FAMILY_RANK: string[] = [
  "parakeet",
  "whisper",
  "cohere_transcribe",
  "sense_voice",
  "qwen3_asr",
  "canary_flash",
  "whisper_medium",
  "whisper_large",
  "whisper_turbo",
  "distil_whisper",
  "whisper_base",
  "whisper_tiny",
  "parakeet_v2",
  "moonshine_tiny",
  "paraformer",
]

function parentRank(entry: Entry): number {
  // Locals rank by family order. A parent family beats its children.
  if (entry.kind === "local") {
    const index = FAMILY_RANK.indexOf(entry.family.family)
    return index >= 0 ? index : FAMILY_RANK.length
  }
  // Market rows rank below every local row.
  return FAMILY_RANK.length + 1
}

interface AsrModelsListProps {
  families: FamilyStatus[]
  installing: { family: string; done: number; total: number } | null
  onInstall: (family: Family) => void
  onUninstall?: (model: FamilyStatus) => void
  recommendedFamily?: Family | null
  uninstallingFamily?: string | null
}

/**
 * One list for speech models: the installable families Oatara manages, then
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
  uninstallingFamily = null,
}: AsrModelsListProps) {
  const { t, i18n } = useTranslation()
  const market = useQuery(() => api.asrMarket(), [])
  const downloadedQuery = useQuery(api.downloadedMarketModels, [])
  const reloadDownloaded = downloadedQuery.reload
  const [downloadedExtra, setDownloadedExtra] = useState<string[] | null>(null)
  const downloaded = useMemo(
    () => new Set(downloadedExtra ?? downloadedQuery.data ?? []),
    [downloadedExtra, downloadedQuery.data]
  )
  const [marketProgress, setMarketProgress] = useState<{
    id: string
    done: number
    total: number
    speedBps: number
  } | null>(null)
  const speedSample = useRef<{ done: number; at: number; ema: number } | null>(
    null
  )

  useEffect(() => {
    const apply = (payload: {
      family: string
      done: number
      total: number
    }) => {
      if (!payload.family.startsWith("market:")) {
        return
      }
      const now = performance.now()
      const prev = speedSample.current
      let ema = prev?.ema ?? 0
      if (prev && now > prev.at && payload.done >= prev.done) {
        const instant = ((payload.done - prev.done) * 1000) / (now - prev.at)
        ema = prev.ema > 0 ? prev.ema * 0.7 + instant * 0.3 : instant
      }
      speedSample.current = { done: payload.done, at: now, ema }
      setMarketProgress(() => {
        const next = {
          id: payload.family.slice(7),
          done: payload.done,
          total: payload.total,
          speedBps: ema,
        }
        if (next.total > 0 && next.done >= next.total) {
          return null
        }
        return next
      })
    }
    const unlistenProgress = events.modelProgress(apply)
    const unlistenDone = events.modelDone(() => {
      setMarketProgress(null)
      speedSample.current = null
    })
    return () => {
      void unlistenProgress.then((stop) => stop())
      void unlistenDone.then((stop) => stop())
    }
  }, [])
  const [filter, setFilter] = useState("")
  const [sort, setSort] = useState<SortKey>("best")
  const [installedOnly, setInstalledOnly] = useState(false)
  const [spinning, setSpinning] = useState(false)
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const [visibleCount, setVisibleCount] = useState(10)
  const [loadingMore, setLoadingMore] = useState(false)
  const loadingMoreRef = useRef(false)
  const refreshTimer = useRef<number | undefined>(undefined)
  useEffect(
    () => () => {
      if (refreshTimer.current !== undefined) {
        window.clearTimeout(refreshTimer.current)
      }
    },
    []
  )

  // The market card is always visible. Keep downloaded state fresh on
  // focus, so uninstalls from other screens show here at once.
  useEffect(() => {
    const refetch = () => reloadDownloaded()
    window.addEventListener("focus", refetch)
    document.addEventListener("visibilitychange", refetch)
    return () => {
      window.removeEventListener("focus", refetch)
      document.removeEventListener("visibilitychange", refetch)
    }
  }, [reloadDownloaded])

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
    if (installedOnly) {
      all = all.filter((entry) => isInstalledEntry(entry, downloaded))
    }
    const byBestThenRecent = (a: Entry, b: Entry) => {
      const rank = parentRank(a) - parentRank(b)
      if (rank !== 0) return rank
      const score = bestScore(b) - bestScore(a)
      if (score !== 0) return score
      const recent = recentOf(b).localeCompare(recentOf(a))
      if (recent !== 0) return recent
      return downloadsOf(b) - downloadsOf(a)
    }
    const installed = all
      .filter((entry) => isInstalledEntry(entry, downloaded))
      .sort(byBestThenRecent)
    const rest = all
      .filter((entry) => !isInstalledEntry(entry, downloaded))
      .sort(byBestThenRecent)
    switch (sort) {
      case "downloads":
        return [
          ...installed.sort((a, b) => downloadsOf(b) - downloadsOf(a)),
          ...rest.sort((a, b) => downloadsOf(b) - downloadsOf(a)),
        ]
      case "likes":
        return [
          ...installed.sort((a, b) => likesOf(b) - likesOf(a)),
          ...rest.sort((a, b) => likesOf(b) - likesOf(a)),
        ]
      case "recent":
        return [
          ...installed.sort((a, b) => recentOf(b).localeCompare(recentOf(a))),
          ...rest.sort((a, b) => recentOf(b).localeCompare(recentOf(a))),
        ]
      default:
        return [...installed, ...rest]
    }
  }, [market.data, families, filter, installedOnly, sort, downloaded])

  const listRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    const root = listRef.current
    if (!root || visibleCount >= entries.length) {
      return
    }
    const sentinel = root.querySelector("[data-list-end]")
    if (!sentinel) {
      return
    }
    let timer: number | undefined
    const observer = new IntersectionObserver(
      (found) => {
        if (!found[0]?.isIntersecting || loadingMoreRef.current) {
          return
        }
        loadingMoreRef.current = true
        setLoadingMore(true)
        observer.disconnect()
        timer = window.setTimeout(() => {
          loadingMoreRef.current = false
          setLoadingMore(false)
          setVisibleCount((count) => Math.min(entries.length, count + 10))
        }, 450)
      },
      { root, threshold: 0.1 }
    )
    observer.observe(sentinel)
    return () => {
      observer.disconnect()
      if (timer !== undefined) {
        window.clearTimeout(timer)
        loadingMoreRef.current = false
        setLoadingMore(false)
      }
    }
  }, [entries.length, visibleCount])

  const sortLabel =
    sort === "downloads"
      ? t("settings.asrSortDownloads")
      : sort === "likes"
        ? t("settings.asrSortLikes")
        : sort === "recent"
          ? t("settings.asrSortRecent")
          : t("settings.asrSortBest")

  // The dialog list scrolls. Pagination state is gone.

  const refresh = () => {
    setSpinning(true)
    if (refreshTimer.current !== undefined) {
      window.clearTimeout(refreshTimer.current)
    }
    refreshTimer.current = window.setTimeout(() => setSpinning(false), 600)
    void api
      .refreshAsrMarket()
      .then((models) => market.setData(models))
      .catch(() => toast.error(t("settings.asrMarketError")))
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

  const downloadEta = (done: number, total: number, speedBps: number) => {
    if (total <= 0 || speedBps <= 0 || done >= total) {
      return null
    }
    const seconds = Math.round((total - done) / speedBps)
    if (seconds < 60) {
      return t("settings.asrEtaSeconds", { count: seconds })
    }
    const minutes = Math.round(seconds / 60)
    return t("settings.asrEtaMinutes", { count: minutes })
  }

  const speedLabel = (speedBps: number) =>
    speedBps > 0 ? `${formatBytes(speedBps)}/s` : null
  const entryKey = (entry: Entry) =>
    entry.kind === "local"
      ? `local:${entry.family.family}`
      : `market:${entry.model.id}`

  const selectedEntry =
    selectedKey === null
      ? null
      : (entries.find((entry) => entryKey(entry) === selectedKey) ?? null)

  const dialogMarket = selectedEntry
    ? selectedEntry.kind === "local"
      ? selectedEntry.market
      : selectedEntry.model
    : null

  const compactRow = (entry: Entry) => {
    const marketModel = entry.kind === "local" ? entry.market : entry.model
    const title =
      entry.kind === "local" ? entry.family.label : marketTitle(entry.model)
    const updated = marketModel ? formatUpdated(marketModel) : null
    const installed = isInstalledEntry(entry, downloaded)
    const selected =
      selectedEntry !== null && entryKey(selectedEntry) === entryKey(entry)
    return (
      <button
        key={entryKey(entry)}
        type="button"
        onClick={() => setSelectedKey(selected ? null : entryKey(entry))}
        aria-expanded={selected}
        className={`flex w-full items-start gap-2.5 rounded-lg px-3 py-2.5 text-left transition-colors hover:bg-accent ${
          selected ? "bg-primary/10" : ""
        }`}
      >
        {entry.kind === "local" ? (
          <span className="flex size-7 shrink-0 items-center justify-center text-muted-foreground">
            <ModelMark family={entry.family.family} className="size-4" />
          </span>
        ) : hasVendorMark(entry.model.id) ? (
          <span className="flex size-7 shrink-0 items-center justify-center text-muted-foreground">
            <AiModelMark id={entry.model.id} className="size-4" />
          </span>
        ) : (
          <span className="flex size-7 shrink-0 items-center justify-center">
            <Avatar className="size-6">
              <AvatarImage
                src={entry.model.avatarUrl}
                alt={entry.model.author}
              />
              <AvatarFallback className="text-2xs">
                {entry.model.author.slice(0, 1).toUpperCase()}
              </AvatarFallback>
            </Avatar>
          </span>
        )}
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            <span className="min-w-0 truncate text-xs font-medium">
              {title}
            </span>
            {installed ? (
              <CheckCircle2
                className="size-3.5 shrink-0 text-emerald-500"
                strokeWidth={2}
              />
            ) : null}
            {entry.kind === "local" &&
            recommendedFamily !== null &&
            entry.family.family === recommendedFamily ? (
              <Badge variant="secondary" className="shrink-0 text-2xs">
                {t("onboarding.model.recommended")}
              </Badge>
            ) : null}
          </span>
          <span className="block truncate text-2xs text-muted-foreground">
            {updated ?? ""}
          </span>
        </span>
      </button>
    )
  }

  const detailAction = (entry: Entry) => (
    <div className="flex flex-wrap items-center gap-2">
      {entry.kind === "local" ? (
        entry.family.installed ? (
          onUninstall ? (
            <Button
              size="sm"
              variant="outline"
              disabled={uninstallingFamily === entry.family.family}
              onClick={() => onUninstall(entry.family)}
            >
              {uninstallingFamily === entry.family.family ? (
                <>
                  <Loader2
                    className="size-3.5 animate-spin"
                    strokeWidth={1.75}
                  />
                  {t("settings.asrUninstalling")}
                </>
              ) : (
                t("settings.uninstall")
              )}
            </Button>
          ) : (
            <Badge variant="secondary" className="gap-1 text-2xs">
              <CheckCircle2 className="size-3" strokeWidth={2} />
              {t("settings.modelInstalled")}
            </Badge>
          )
        ) : installing?.family === entry.family.id && installing.total > 0 ? (
          <div className="flex items-center gap-2">
            <div className="w-36">
              <Progress
                value={Math.round((installing.done / installing.total) * 100)}
              />
            </div>
            <Button
              size="icon-sm"
              variant="outline"
              aria-label={
                pausedFamilies.has(entry.family.family)
                  ? t("settings.asrResume")
                  : t("settings.asrPause")
              }
              title={
                pausedFamilies.has(entry.family.family)
                  ? t("settings.asrResume")
                  : t("settings.asrPause")
              }
              onClick={() => void toggleFamilyPause(entry.family)}
            >
              {pausedFamilies.has(entry.family.family) ? (
                <Play className="size-3.5" strokeWidth={1.75} />
              ) : (
                <Pause className="size-3.5" strokeWidth={1.75} />
              )}
            </Button>
          </div>
        ) : (
          <Button
            size="sm"
            disabled={installing !== null}
            onClick={() => onInstall(entry.family.family)}
          >
            <Download className="size-3.5" strokeWidth={1.75} />
            {t("settings.install")}
          </Button>
        )
      ) : removingId === entry.model.id ? (
        <span className="flex items-center gap-1.5 text-xs font-medium">
          <Loader2 className="size-3.5 animate-spin" strokeWidth={1.75} />
          {t("settings.asrUninstalling")}
        </span>
      ) : downloaded.has(entry.model.id) ? (
        <Button
          size="sm"
          variant="outline"
          onClick={() => setConfirmRemove(entry.model)}
        >
          <Trash2 className="size-3.5" strokeWidth={1.75} />
          {t("settings.asrRemove")}
        </Button>
      ) : marketProgress?.id === entry.model.id ? (
        <div className="flex items-center gap-2">
          <div className="min-w-36 flex-1">
            <div className="space-y-1">
              <p className="text-2xs text-muted-foreground tabular-nums">
                {pausedIds.has(entry.model.id)
                  ? t("settings.asrPaused")
                  : (downloadEta(
                      marketProgress.done,
                      marketProgress.total,
                      marketProgress.speedBps
                    ) ?? "")}
                {speedLabel(marketProgress.speedBps)
                  ? ` · ${speedLabel(marketProgress.speedBps)}`
                  : ""}
              </p>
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
              />
            </div>
          </div>
          <Button
            size="icon-sm"
            variant="outline"
            aria-label={
              pausedIds.has(entry.model.id)
                ? t("settings.asrResume")
                : t("settings.asrPause")
            }
            title={
              pausedIds.has(entry.model.id)
                ? t("settings.asrResume")
                : t("settings.asrPause")
            }
            onClick={() => void togglePause(entry.model)}
          >
            {pausedIds.has(entry.model.id) ? (
              <Play className="size-3.5" strokeWidth={1.75} />
            ) : (
              <Pause className="size-3.5" strokeWidth={1.75} />
            )}
          </Button>
        </div>
      ) : (
        <Button size="sm" onClick={() => void downloadModel(entry.model)}>
          <Download className="size-3.5" strokeWidth={1.75} />
          {t("settings.asrDownload")}
        </Button>
      )}
    </div>
  )

  const detailPane = (entry: Entry) => {
    const marketModel = entry.kind === "local" ? entry.market : entry.model
    const title =
      entry.kind === "local" ? entry.family.label : marketTitle(entry.model)
    const languages =
      entry.kind === "local"
        ? entry.family.languages
        : (entry.model.languages ?? [])
    const size =
      entry.kind === "local"
        ? entry.family.installed
          ? entry.family.diskBytes
          : entry.family.sizeBytes
        : entry.model.sizeBytes
    const updated = marketModel ? formatUpdated(marketModel) : null
    return (
      <div className="space-y-5">
        <div className="flex items-start gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-border/60 bg-muted/40 text-muted-foreground">
            {entry.kind === "local" ? (
              <ModelMark family={entry.family.family} className="size-5" />
            ) : hasVendorMark(entry.model.id) ? (
              <AiModelMark id={entry.model.id} className="size-5" />
            ) : (
              <Avatar className="size-7">
                <AvatarImage
                  src={entry.model.avatarUrl}
                  alt={entry.model.author}
                />
                <AvatarFallback className="text-xs">
                  {entry.model.author.slice(0, 1).toUpperCase()}
                </AvatarFallback>
              </Avatar>
            )}
          </span>
          <div className="min-w-0 flex-1">
            <h3 className="truncate text-base font-medium">{title}</h3>
            {entry.kind === "local" &&
            recommendedFamily !== null &&
            entry.family.family === recommendedFamily ? (
              <Badge variant="secondary" className="mt-1 text-2xs">
                {t("onboarding.model.recommended")}
              </Badge>
            ) : null}
            {marketModel ? (
              <p className="truncate text-xs text-muted-foreground">
                {marketModel.id}
              </p>
            ) : null}
          </div>
        </div>
        {marketModel ? (
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground tabular-nums">
            <span>
              {t("settings.asrDownloads", {
                count: compact(marketModel.downloads),
              })}
            </span>
            <span>
              {t("settings.asrLikes", { count: compact(marketModel.likes) })}
            </span>
            {marketModel.trendingScore && marketModel.trendingScore > 0 ? (
              <span className="inline-flex items-center gap-0.5 font-medium text-muted-foreground">
                <Flame className="size-3" strokeWidth={2} />
                {compact(marketModel.trendingScore)}
              </span>
            ) : null}
            {updated ? (
              <span>{t("settings.asrUpdated", { date: updated })}</span>
            ) : null}
          </div>
        ) : null}
        <div className="flex flex-wrap gap-1.5">
          <span className="rounded-full border border-border/60 bg-muted/40 px-2.5 py-1 text-xs">
            {t("settings.asrLanguages")} ·{" "}
            {languages.length > 0 ? languages.join(", ") : "—"}
          </span>
          <span className="rounded-full border border-border/60 bg-muted/40 px-2.5 py-1 text-xs">
            {t("settings.license")} ·{" "}
            {entry.kind === "local"
              ? entry.family.license
              : licenseLabel(entry.model.license)}
          </span>
          <span className="rounded-full border border-border/60 bg-muted/40 px-2.5 py-1 text-xs">
            {t("settings.asrEngine")} · {engineOf(entry)}
          </span>
          {size > 0 ? (
            <span className="rounded-full border border-border/60 bg-muted/40 px-2.5 py-1 text-xs tabular-nums">
              {formatBytes(size)}
            </span>
          ) : null}
          {marketModel ? (
            <button
              type="button"
              onClick={() => open(marketModel.url)}
              className="flex items-center gap-1 rounded-full border border-border/60 bg-muted/40 px-2.5 py-1 text-xs transition-colors hover:border-primary/40"
            >
              {t("settings.asrPublisher")} · {marketModel.author}
              <ExternalLink className="size-3" strokeWidth={1.75} />
            </button>
          ) : null}
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-5">
      <div>
        <div className="flex items-center gap-2 px-1 py-2">
          <span className="text-xs font-medium">{t("settings.asrMarket")}</span>
          <span className="flex-1" />
          <span className="text-2xs text-muted-foreground tabular-nums">
            {entries.length} {t("settings.asrMarket").toLowerCase()}
          </span>
        </div>
        <div className="flex min-w-0 flex-col">
          <div className="flex min-w-0 flex-col">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-0 flex-1">
                <Search
                  className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
                  strokeWidth={1.75}
                />
                <Input
                  value={filter}
                  onChange={(event) => {
                    setFilter(event.target.value)
                    setSelectedKey(null)
                    setVisibleCount(10)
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
                      className="h-9 shrink-0 rounded-none px-3 text-xs"
                    >
                      {sortLabel}
                      <ChevronDown className="size-3.5" strokeWidth={1.75} />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-64">
                    <DropdownMenuLabel>
                      {t("settings.asrSort")}
                    </DropdownMenuLabel>
                    <DropdownMenuRadioGroup
                      value={sort}
                      onValueChange={(value) => {
                        setSort(value as SortKey)
                        setSelectedKey(null)
                        setVisibleCount(10)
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
                      checked={installedOnly}
                      onCheckedChange={(checked) => {
                        setInstalledOnly(checked === true)
                        setSelectedKey(null)
                        setVisibleCount(10)
                      }}
                    >
                      {t("settings.asrInstalledOnly")}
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
              className="max-h-96 min-h-0 overflow-y-auto overscroll-contain py-2"
              ref={listRef}
            >
              {entries.slice(0, visibleCount).map((entry) => compactRow(entry))}
              {visibleCount < entries.length ? (
                <div data-list-end aria-hidden className="h-1" />
              ) : null}
              {loadingMore ? (
                <div
                  className="flex items-center gap-2 px-3 py-2.5 text-xs text-muted-foreground"
                  role="status"
                >
                  <Loader2
                    className="size-3.5 animate-spin"
                    strokeWidth={1.75}
                  />
                  {t("settings.asrLoadingMore")}
                </div>
              ) : null}
              {entries.length === 0 && !market.loading ? (
                <p className="px-3 py-6 text-xs text-muted-foreground">
                  {t("settings.asrFilterEmpty")}
                </p>
              ) : null}
              {market.loading
                ? [0, 1, 2, 3, 4, 5].map((row) => (
                    <div
                      key={row}
                      className="flex items-center gap-2.5 px-3 py-2.5"
                      aria-hidden
                    >
                      <Skeleton className="size-4 shrink-0 rounded-full" />
                      <Skeleton className="h-3.5 w-32" />
                    </div>
                  ))
                : null}
            </div>
            {market.error ? (
              <div className="flex shrink-0 items-center justify-between gap-3 py-2">
                <p className="text-2xs text-destructive">
                  {t("settings.asrMarketError")}
                </p>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => market.reload()}
                >
                  {t("settings.asrRetry")}
                </Button>
              </div>
            ) : null}
          </div>
        </div>
      </div>

      <Dialog
        open={selectedEntry !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            setSelectedKey(null)
          }
        }}
      >
        <DialogContent className="sm:max-w-2xl">
          {selectedEntry ? detailPane(selectedEntry) : null}
          <DialogFooter className="sm:justify-between">
            {dialogMarket ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => open(dialogMarket.url)}
              >
                <ExternalLink className="size-3.5" strokeWidth={1.75} />
                {t("settings.asrView")}
              </Button>
            ) : (
              <span />
            )}
            {selectedEntry ? detailAction(selectedEntry) : null}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={confirmRemove !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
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
