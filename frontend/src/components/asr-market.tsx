import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  BadgeCheck,
  Boxes,
  CheckCircle2,
  ChevronDown,
  Cpu,
  Download,
  ExternalLink,
  Feather,
  FileText,
  Flame,
  Gpu,
  Info,
  Languages,
  Laptop,
  Layers,
  MemoryStick,
  Monitor,
  Package,
  ShieldCheck,
  Trash2,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  Timer,
  X,
  Zap,
} from "lucide-react"
import {
  siApple,
  siHuggingface,
  siIntel,
  siLinux,
  siNvidia,
} from "simple-icons"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import {
  AiModelMark,
  BrandIcon,
  BrandLogo,
  ModelMark,
  ModelScopeMark,
} from "@/components/brand-icon"
import { ExpandableSearch } from "@/components/expandable-search"
import { InfoArt } from "@/components/info-art"
import { InfoPopover } from "@/components/info-popover"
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { ButtonGroup } from "@/components/ui/button-group"
import { Combobox } from "@/components/ui/combobox"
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
import { Progress } from "@/components/ui/progress"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useQuery } from "@/hooks/use-query"
import windowsLogo from "@/assets/brands/windows.svg?url"
import { api, events } from "@/lib/api"
import { formatBytes } from "@/lib/format"
import {
  inlineToHtml,
  parseModelCardBlocks,
  type ModelCardBlock,
} from "@/lib/markdown"
import { cn, isDownloadCancelled } from "@/lib/utils"
import type {
  AsrHardware,
  AsrMarketModel,
  AsrModelDetails,
  Family,
  FamilyStatus,
  Language,
} from "@/lib/types"

type SortKey = "best" | "size" | "accuracy" | "speed" | "recent"
export type MarketSource = "huggingface" | "modelscope"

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
  if (model.displayName) {
    return model.displayName
  }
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

function secondsPer30sText(seconds: number): string {
  const value = seconds < 10 ? seconds.toFixed(2) : seconds.toFixed(1)
  return `${value} s / 30 s`
}

const GRADE_CEILINGS = { A: 5, B: 10, C: 20, D: 30 } as const
const SUB_GRADE_STEP = Math.cbrt(2)

/** Compact accuracy grade from Handy's benchmark bands: A+ through F. */
export function accuracyGrade(errorPercent: number): string {
  if (errorPercent >= GRADE_CEILINGS.D) {
    return "F"
  }
  if (errorPercent >= GRADE_CEILINGS.C) {
    return "D"
  }
  const letters: [string, number][] = [
    ["A", GRADE_CEILINGS.A],
    ["B", GRADE_CEILINGS.B],
    ["C", GRADE_CEILINGS.C],
  ]
  const [letter, ceiling] = letters.find(([, limit]) => errorPercent < limit)!
  const modifier =
    errorPercent < ceiling / SUB_GRADE_STEP ** 2
      ? "+"
      : errorPercent < ceiling / SUB_GRADE_STEP
        ? ""
        : "-"
  return `${letter}${modifier}`
}

/** A Hub repo that a sherpa-onnx family installs from its own release. */
function matchesFamily(family: string, model: AsrMarketModel): boolean {
  const name = model.name.toLowerCase()
  switch (family) {
    case "parakeet":
      return (
        name.includes("parakeet") &&
        !name.includes("-v2") &&
        !name.includes("unified") &&
        !name.includes("ultra")
      )
    case "sense_voice":
      return name.includes("sensevoice")
    case "whisper":
      return name.startsWith("whisper-small") || name === "whisper"
    case "whisper_medium":
      return name.startsWith("whisper-medium")
    case "cohere_transcribe":
      return (
        name.includes("cohere") &&
        !name.includes("nano") &&
        !name.includes("2.0")
      )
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
      return (
        (name.includes("qwen3-asr") || name.includes("qwen3_asr")) &&
        name.includes("0.6b")
      )
    case "paraformer":
      return name.includes("paraformer")
    default:
      return false
  }
}

/** Vendors with a cached brand mark in AiModelMark. Others keep the avatar. */
const VENDOR_HINT =
  /openai|whisper|gpt|codex|nvidia|nemotron|parakeet|canary|qwen|alibaba|fun-asr|sensevoice|funaudiollm|mistral|voxtral|meta|llama|google|gemini|medasr|deepseek|anthropic|claude|moonshot|kimi|minimax|glm|z-ai|zhipu|grok|xai|perplexity|hugging|ollama|lmstudio|cohere|salesforce|sov|microsoft|azure|mai-transcribe|amazon|aws|nova|deepgram|elevenlabs|speechmatics|ibm|granite|sber|gigaam|moonshine|usefulsensors|useful-sensors|mediatek|breeze|baidu|openmoss|moss|oruk|assemblyai|assembly-ai|soniox|gladia|kyutai|rev[-_/.]|handy-computer|handy/

function hasVendorMark(id: string): boolean {
  return VENDOR_HINT.test(id.toLowerCase())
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

function engineOfModel(model: AsrMarketModel): string {
  const engine = model.engine || "ONNX"
  if (engine === "Transformers" && model.id.toLowerCase().includes("mlx")) {
    return "MLX"
  }
  return engine
}

function engineOf(entry: Entry): string {
  return entry.kind === "local"
    ? entry.family.engine || "ONNX"
    : engineOfModel(entry.model)
}

type OSName = "darwin" | "windows" | "linux"

const ALL_OS: OSName[] = ["darwin", "windows", "linux"]
const OS_LABELS: Record<OSName, string> = {
  darwin: "macOS",
  windows: "Windows",
  linux: "Linux",
}
const ENGINE_ORDER = [
  "ONNX",
  "GGML",
  "GGUF",
  "NeMo",
  "Transformers",
  "MLX",
  "CTranslate2",
  "OpenVINO",
]
const ENGINE_INFO: Record<
  string,
  { os: OSName[]; description: string; tags: string[] }
> = {
  ONNX: {
    os: ALL_OS,
    description:
      "Native sherpa-onnx models. Fast and small on CPU, with no Python.",
    tags: ["Best for CPU", "Lightweight", "Fast"],
  },
  GGML: {
    os: ALL_OS,
    description:
      "Native whisper.cpp models. Good CPU speed and Metal on macOS, with no Python.",
    tags: ["Good for CPU", "Metal on macOS", "Lightweight"],
  },
  GGUF: {
    os: ALL_OS,
    description:
      "Quantized models through transcribe.cpp. Small files and GPU support, with Python or uv.",
    tags: ["Small files", "GPU acceleration", "Quantized"],
  },
  NeMo: {
    os: ALL_OS,
    description:
      "NVIDIA NeMo archives. Strong accuracy for NVIDIA models, with Python or uv.",
    tags: ["NVIDIA models", "High accuracy"],
  },
  Transformers: {
    os: ALL_OS,
    description:
      "PyTorch Transformers models. Broad coverage with high memory use, with Python or uv.",
    tags: ["Broad model support", "High memory"],
  },
  MLX: {
    os: ["darwin"],
    description:
      "Apple Silicon GPU models through mlx-audio. Fast and memory efficient, with Python or uv.",
    tags: ["Apple Silicon", "Fast", "Low memory"],
  },
  CTranslate2: {
    os: ALL_OS,
    description:
      "Faster-Whisper models. Efficient CPU inference and CUDA on NVIDIA, with Python or uv.",
    tags: ["CPU efficient", "CUDA on NVIDIA"],
  },
  OpenVINO: {
    os: ["windows", "linux"],
    description:
      "Intel OpenVINO models. Efficient on Intel CPU and GPU, with Python or uv.",
    tags: ["Intel CPU/GPU", "Low memory"],
  },
}

function engineSupported(engine: string, os: string, arch: string): boolean {
  const info = ENGINE_INFO[engine]
  if (!info) {
    return false
  }
  if (!os) {
    return true
  }
  if (!info.os.includes(os as OSName)) {
    return false
  }
  return !(engine === "MLX" && arch && arch !== "arm64")
}

function currentPlatform(hardware?: AsrHardware): {
  os: string
  arch: string
} {
  if (hardware?.os) {
    return {
      os: hardware.os.toLowerCase(),
      arch: (hardware.arch ?? "").toLowerCase(),
    }
  }
  const ua = (
    typeof navigator !== "undefined" ? navigator.userAgent : ""
  ).toLowerCase()
  if (ua.includes("mac")) {
    return { os: "darwin", arch: "" }
  }
  if (ua.includes("win")) {
    return { os: "windows", arch: "" }
  }
  if (ua.includes("linux")) {
    return { os: "linux", arch: "" }
  }
  return { os: "", arch: "" }
}

function OSIcon({ os }: { os: OSName }) {
  return (
    <span
      title={OS_LABELS[os]}
      aria-label={OS_LABELS[os]}
      className="inline-flex items-center"
    >
      {os === "darwin" ? (
        <BrandIcon icon={siApple} className="size-3 shrink-0" />
      ) : os === "linux" ? (
        <BrandIcon icon={siLinux} className="size-3 shrink-0" />
      ) : (
        <BrandLogo url={windowsLogo} className="size-3 shrink-0" />
      )}
    </span>
  )
}

function EngineOSIcons({ engine }: { engine: string }) {
  const supported = ENGINE_INFO[engine]?.os ?? []
  return (
    <span className="inline-flex items-center gap-0.5">
      {supported.map((os) => (
        <OSIcon key={os} os={os} />
      ))}
    </span>
  )
}

function EngineTag({ tag }: { tag: string }) {
  const icon = (() => {
    switch (tag) {
      case "Best for CPU":
      case "Good for CPU":
      case "CPU efficient":
        return <Cpu className="size-3" strokeWidth={1.75} />
      case "Lightweight":
        return <Feather className="size-3" strokeWidth={1.75} />
      case "Fast":
        return <Zap className="size-3" strokeWidth={1.75} />
      case "Metal on macOS":
      case "Apple Silicon":
        return <BrandIcon icon={siApple} className="size-3" />
      case "NVIDIA models":
      case "CUDA on NVIDIA":
        return <BrandIcon icon={siNvidia} className="size-3" />
      case "Intel CPU/GPU":
        return <BrandIcon icon={siIntel} className="size-3" />
      case "GPU acceleration":
        return <Gpu className="size-3" strokeWidth={1.75} />
      case "Small files":
        return <Package className="size-3" strokeWidth={1.75} />
      case "Quantized":
        return <Boxes className="size-3" strokeWidth={1.75} />
      case "Broad model support":
        return <Layers className="size-3" strokeWidth={1.75} />
      case "High memory":
      case "Low memory":
        return <MemoryStick className="size-3" strokeWidth={1.75} />
      case "High accuracy":
        return <ShieldCheck className="size-3" strokeWidth={1.75} />
      default:
        return null
    }
  })()
  return (
    <Badge variant="secondary" className="gap-1 text-2xs font-normal">
      {icon}
      {tag}
    </Badge>
  )
}

function EngineTags({ engine }: { engine: string }) {
  const info = ENGINE_INFO[engine]
  if (!info) {
    return null
  }
  return (
    <div className="flex flex-wrap gap-1">
      {info.tags.map((tag) => (
        <EngineTag key={tag} tag={tag} />
      ))}
    </div>
  )
}

function sizeOf(entry: Entry): number {
  if (entry.kind === "local") {
    const size = entry.family.installed
      ? entry.family.diskBytes
      : entry.family.sizeBytes
    return size > 0 ? size : Number.POSITIVE_INFINITY
  }
  return entry.model.sizeBytes > 0
    ? entry.model.sizeBytes
    : Number.POSITIVE_INFINITY
}

interface MetricModel {
  benchmarkAccuracy?: Record<string, number>
  benchmarkSeconds?: Record<string, number>
  benchmarkWer?: number
  benchmarkSpeed?: number
  description?: string
}

/** Catalog metadata for a row: the family row wins over its market match. */
function metricModelOf(entry: Entry): MetricModel {
  if (entry.kind === "local") {
    return {
      benchmarkAccuracy:
        entry.family.benchmarkAccuracy ?? entry.market?.benchmarkAccuracy,
      benchmarkSeconds:
        entry.family.benchmarkSeconds ?? entry.market?.benchmarkSeconds,
      benchmarkWer: entry.market?.benchmarkWer,
      benchmarkSpeed: entry.market?.benchmarkSpeed,
      description: entry.family.description ?? entry.market?.description,
    }
  }
  return {
    benchmarkAccuracy: entry.model.benchmarkAccuracy,
    benchmarkSeconds: entry.model.benchmarkSeconds,
    benchmarkWer: entry.model.benchmarkWer,
    benchmarkSpeed: entry.model.benchmarkSpeed,
    description: entry.model.description,
  }
}

function errorPercentOf(
  entry: Entry,
  recommendation: { wer: number } | undefined,
  lang: string
): number | undefined {
  const model = metricModelOf(entry)
  const measured = model.benchmarkAccuracy?.[lang]
  if (measured !== undefined) {
    return measured
  }
  if (model.benchmarkAccuracy) {
    return undefined
  }
  if (model.benchmarkWer !== undefined) {
    return model.benchmarkWer * 100
  }
  return recommendation?.wer !== undefined
    ? recommendation.wer * 100
    : undefined
}

function secondsPer30sOf(
  entry: Entry,
  recommendation: { speed: number } | undefined,
  tier: string
): number | undefined {
  const model = metricModelOf(entry)
  const seconds = model.benchmarkSeconds?.[tier]
  if (seconds !== undefined && seconds > 0) {
    return seconds
  }
  if (model.benchmarkSpeed !== undefined && model.benchmarkSpeed > 0) {
    return 30 / model.benchmarkSpeed
  }
  return recommendation?.speed && recommendation.speed > 0
    ? 30 / recommendation.speed
    : undefined
}

function supportsLanguage(entry: Entry, language: string): boolean {
  const languages =
    entry.kind === "local"
      ? entry.family.languages
      : (entry.model.languages ?? [])
  if (languages.length === 0) {
    return true
  }
  return languages.some((code) => {
    const normalized = code.toLowerCase()
    return (
      normalized === language ||
      (language === "fil" && normalized === "tl") ||
      (language === "tl" && normalized === "fil")
    )
  })
}

function hardwareFitFor(
  sizeBytes: number,
  hardware: AsrHardware | null | undefined
): { fits: boolean; needed: number } | null {
  if (!hardware?.memoryTotalBytes || !sizeBytes) {
    return null
  }
  const needed = sizeBytes + Math.floor(sizeBytes / 5) + 256 * 1024 * 1024
  const budget = Math.floor(hardware.memoryTotalBytes * 0.75)
  return { fits: needed <= budget, needed }
}

function modelCardBlock(block: ModelCardBlock, index: number) {
  switch (block.kind) {
    case "html":
      return (
        <div
          key={index}
          className="[&_a]:mx-0.5 [&_img]:inline-block [&_img]:max-h-5 [&_img]:align-middle"
          dangerouslySetInnerHTML={{ __html: block.html }}
        />
      )
    case "heading":
      return (
        <h3
          key={index}
          className={cn(
            "font-semibold text-foreground",
            block.level === 1
              ? "text-base"
              : block.level === 2
                ? "text-sm"
                : "text-xs"
          )}
          dangerouslySetInnerHTML={{ __html: inlineToHtml(block.text) }}
        />
      )
    case "list": {
      const ListTag = block.ordered ? "ol" : "ul"
      return (
        <ListTag
          key={index}
          className={cn(
            "space-y-1 pl-4",
            block.ordered ? "list-decimal" : "list-disc"
          )}
        >
          {block.items.map((item, itemIndex) => (
            <li
              key={itemIndex}
              dangerouslySetInnerHTML={{ __html: inlineToHtml(item) }}
            />
          ))}
        </ListTag>
      )
    }
    case "quote":
      return (
        <blockquote
          key={index}
          className="border-l-2 border-border pl-3 text-muted-foreground"
          dangerouslySetInnerHTML={{ __html: inlineToHtml(block.text) }}
        />
      )
    case "code":
      return (
        <pre
          key={index}
          className="overflow-x-auto rounded-lg border border-border/60 bg-muted/50 p-3 font-mono text-2xs"
        >
          {block.text}
        </pre>
      )
    case "table":
      return (
        <div
          key={index}
          className="overflow-x-auto rounded-lg border border-border/70"
        >
          <table className="w-full border-collapse text-left text-2xs">
            <thead>
              <tr className="border-b border-border/70 bg-muted/30">
                {block.head.map((cell, cellIndex) => (
                  <th
                    key={cellIndex}
                    scope="col"
                    aria-label={cell}
                    className="px-2.5 py-2 font-medium text-foreground"
                  >
                    <span
                      dangerouslySetInnerHTML={{ __html: inlineToHtml(cell) }}
                    />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, rowIndex) => (
                <tr
                  key={rowIndex}
                  className="border-b border-border/50 last:border-b-0"
                >
                  {block.head.map((_, cellIndex) => (
                    <td
                      key={cellIndex}
                      aria-label={row[cellIndex] || "—"}
                      className="px-2.5 py-1.5 align-top text-muted-foreground"
                    >
                      <span
                        dangerouslySetInnerHTML={{
                          __html: inlineToHtml(row[cellIndex] ?? ""),
                        }}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )
    case "rule":
      return <hr key={index} className="border-border/60" />
    default:
      return (
        <p
          key={index}
          dangerouslySetInnerHTML={{ __html: inlineToHtml(block.text) }}
        />
      )
  }
}

function ModelCard({ source }: { source: string }) {
  const blocks = useMemo(() => parseModelCardBlocks(source), [source])
  return (
    <div className="space-y-3 text-xs leading-relaxed text-foreground/90 [&_a]:text-primary [&_a]:underline [&_code]:rounded [&_code]:bg-muted/70 [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-2xs">
      {blocks.map((block, index) => modelCardBlock(block, index))}
    </div>
  )
}

export function MarketSourceTabs({
  source,
  onSourceChange,
  className,
}: {
  source: MarketSource
  onSourceChange: (source: MarketSource) => void
  className?: string
}) {
  return (
    <Tabs
      value={source}
      onValueChange={(value) => onSourceChange(value as MarketSource)}
      className={cn("shrink-0", className)}
    >
      <TabsList>
        <TabsTrigger value="huggingface">
          <BrandIcon icon={siHuggingface} className="size-3.5" />
          Hugging Face
        </TabsTrigger>
        <TabsTrigger value="modelscope">
          <ModelScopeMark className="size-3.5" />
          ModelScope
        </TabsTrigger>
      </TabsList>
    </Tabs>
  )
}

interface AsrModelsListProps {
  families: FamilyStatus[]
  loading?: boolean
  installing: {
    family: string
    done: number
    total: number
    speedBps: number
    phase?: string
  } | null
  onInstall: (family: Family) => void
  onUninstall?: (model: FamilyStatus) => void
  language?: string
  languages?: Language[]
  uninstallingFamily?: string | null
  hideHeader?: boolean
  source?: MarketSource
  onSourceChange?: (source: MarketSource) => void
}

/**
 * One list for speech models: the installable families Oatara manages, then
 * open-weight market models from Hugging Face. Local rows always render, so
 * an installed model stays manageable when a market listing fails or a Hub
 * repo is delisted. Market rows open the Hub page.
 */
export function AsrModelsList({
  families,
  loading = false,
  installing,
  onInstall,
  onUninstall,
  language,
  languages: languageOptions = [],
  uninstallingFamily = null,
  hideHeader = false,
  source: sourceProp,
  onSourceChange,
}: AsrModelsListProps) {
  const { t, i18n } = useTranslation()
  const [filter, setFilter] = useState("")
  const [localSource, setLocalSource] = useState<MarketSource>("huggingface")
  const source = sourceProp ?? localSource
  const setSource = useCallback(
    (next: MarketSource) => {
      if (sourceProp === undefined) {
        setLocalSource(next)
      }
      onSourceChange?.(next)
    },
    [sourceProp, onSourceChange]
  )
  const [engineFilter, setEngineFilter] = useState("all")
  const [languageFilter, setLanguageFilter] = useState("all")
  const [sort, setSort] = useState<SortKey>("best")
  const [engineOpen, setEngineOpen] = useState(false)
  const [engineInfoOpen, setEngineInfoOpen] = useState(false)
  const [marketSource, setMarketSource] = useState<MarketSource>("huggingface")
  const sourceRef = useRef(source)
  useEffect(() => {
    sourceRef.current = source
  }, [source])
  const market = useQuery(async () => {
    try {
      const models = await api.asrMarket(source)
      if (sourceRef.current === source) {
        setMarketSource(source)
      }
      return models
    } catch (failure) {
      if (sourceRef.current === source) {
        setMarketSource(source)
      }
      throw failure
    }
  }, [source])
  useEffect(() => {
    if (!market.error) {
      return
    }
    toast.error(t("settings.asrMarketError"), {
      id: "asr-market",
      description: market.error,
    })
  }, [market.error, t])
  const listLoading = loading || market.loading || marketSource !== source
  const recommendationsQuery = useQuery(
    () => api.asrRecommendations(language ?? "auto"),
    [language]
  )
  const recommendations = useMemo(
    () => recommendationsQuery.data ?? [],
    [recommendationsQuery.data]
  )
  const hardware = recommendations[0]?.hardware
  const platform = useMemo(() => currentPlatform(hardware), [hardware])
  const engineIsSupported = useCallback(
    (engine: string) => engineSupported(engine, platform.os, platform.arch),
    [platform.os, platform.arch]
  )
  const benchmarkTier =
    hardware && !hardware.gpuAccelerated ? "cpu" : "accelerated"
  const displayLanguage =
    languageFilter !== "all"
      ? languageFilter
      : language && language !== "auto"
        ? language
        : "en"
  const languageLabel = (code: string) =>
    languageOptions.find((option) => option.code === code)?.label ??
    (code === "en" ? "English" : code.toUpperCase())
  const recommendationFor = useCallback(
    (entry: Entry) =>
      recommendations.find((recommendation) => {
        if (recommendation.kind === "family") {
          return (
            entry.kind === "local" &&
            entry.family.family === recommendation.family
          )
        }
        if (entry.kind === "market") {
          return entry.model.id === recommendation.marketId
        }
        return entry.market?.id === recommendation.marketId
      }),
    [recommendations]
  )
  const isRecommended = useCallback(
    (entry: Entry) => {
      const role = recommendationFor(entry)?.role
      return (
        role === "recommended" ||
        role === "fastest" ||
        role === "faster" ||
        role === "accurate" ||
        role === "smallest"
      )
    },
    [recommendationFor]
  )
  const recommendationRank = useCallback(
    (entry: Entry) => {
      const index = recommendations.findIndex((recommendation) => {
        if (recommendation.kind === "family") {
          return (
            entry.kind === "local" &&
            entry.family.family === recommendation.family
          )
        }
        if (entry.kind === "market") {
          return entry.model.id === recommendation.marketId
        }
        return entry.market?.id === recommendation.marketId
      })
      return index < 0 ? Number.MAX_SAFE_INTEGER : index
    },
    [recommendations]
  )
  const recommendedTitleFor = (entry: Entry) => {
    const recommendation = recommendationFor(entry)
    if (!recommendation?.benchmark) {
      return undefined
    }
    const error = errorPercentOf(entry, recommendation, displayLanguage)
    const seconds = secondsPer30sOf(entry, recommendation, benchmarkTier)
    return [
      error !== undefined ? `${error.toFixed(2)}% error` : null,
      seconds !== undefined ? secondsPer30sText(seconds) : null,
    ]
      .filter(Boolean)
      .join(" · ")
  }
  const roleLabelFor = (entry: Entry) => {
    const role = recommendationFor(entry)?.role
    if (role === "fastest") {
      return t("settings.asrRoleFastest", { defaultValue: "Fastest" })
    }
    if (role === "faster") {
      return t("settings.asrRoleFaster", { defaultValue: "Faster" })
    }
    if (role === "accurate") {
      return t("settings.asrRoleAccurate", { defaultValue: "Most accurate" })
    }
    if (role === "smallest") {
      return t("settings.asrRoleSmallest", { defaultValue: "Smallest" })
    }
    if (role === "recommended") {
      return t("onboarding.model.recommended")
    }
    return ""
  }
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
  const [installedOnly, setInstalledOnly] = useState(false)
  const [spinning, setSpinning] = useState(false)
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const [details, setDetails] = useState<AsrModelDetails | null>(null)
  const [detailsError, setDetailsError] = useState<{
    id: string
    message: string
  } | null>(null)
  const [detailsNonce, setDetailsNonce] = useState(0)
  const [detailsFetchedId, setDetailsFetchedId] = useState<string | null>(null)
  const [filesOpen, setFilesOpen] = useState(false)
  const [modelCardOpen, setModelCardOpen] = useState(false)
  const [visibleCount, setVisibleCount] = useState(15)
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

  const availableEngines = useMemo(() => {
    const found = new Set<string>()
    for (const family of families) {
      const engine = family.engine || "ONNX"
      if (engineIsSupported(engine)) {
        found.add(engine)
      }
    }
    for (const model of market.data ?? []) {
      const engine = engineOfModel(model)
      if (engineIsSupported(engine)) {
        found.add(engine)
      }
    }
    return [
      ...ENGINE_ORDER.filter((engine) => found.has(engine)),
      ...Array.from(found)
        .filter((engine) => !ENGINE_ORDER.includes(engine))
        .sort(),
    ]
  }, [families, market.data, engineIsSupported])

  const engineCounts = useMemo(() => {
    const counts: Record<string, number> = {}
    const catalog = market.data ?? []
    const used = new Set<string>()
    for (const family of families) {
      const match =
        catalog.find(
          (model) => !used.has(model.id) && matchesFamily(family.family, model)
        ) ?? null
      if (match) {
        used.add(match.id)
      }
      const engine = family.engine || "ONNX"
      if (!engineIsSupported(engine)) {
        continue
      }
      counts[engine] = (counts[engine] ?? 0) + 1
    }
    for (const model of catalog) {
      if (used.has(model.id)) {
        continue
      }
      const engine = engineOfModel(model)
      if (!engineIsSupported(engine)) {
        continue
      }
      counts[engine] = (counts[engine] ?? 0) + 1
    }
    return counts
  }, [families, market.data, engineIsSupported])

  const totalEngineCount = useMemo(
    () => Object.values(engineCounts).reduce((sum, count) => sum + count, 0),
    [engineCounts]
  )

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
              entry.family.description ?? "",
              entry.market?.id ?? "",
            ]
          : [
              marketTitle(entry.model),
              entry.model.id,
              entry.model.author,
              entry.model.license,
              entry.model.library ?? "",
              entry.model.description ?? "",
            ]
      return haystack.some((value) => value.toLowerCase().includes(needle))
    }

    let all = [...locals, ...marketOnly]
      .filter((entry) => engineIsSupported(engineOf(entry)))
      .filter(matchesFilter)
    if (engineFilter !== "all") {
      all = all.filter((entry) => engineOf(entry) === engineFilter)
    }
    if (languageFilter !== "all") {
      all = all.filter((entry) => supportsLanguage(entry, languageFilter))
    }
    if (installedOnly) {
      all = all.filter((entry) => isInstalledEntry(entry, downloaded))
    }
    const fitsOf = (entry: Entry) =>
      hardwareFitFor(sizeOf(entry), hardware)?.fits ?? true
    const byBestThenRecent = (a: Entry, b: Entry) => {
      const recommendationRankA = recommendationRank(a)
      const recommendationRankB = recommendationRank(b)
      if (recommendationRankA !== recommendationRankB) {
        return recommendationRankA - recommendationRankB
      }
      const installedRank =
        Number(isInstalledEntry(b, downloaded)) -
        Number(isInstalledEntry(a, downloaded))
      if (installedRank !== 0) return installedRank
      const fitRank = Number(fitsOf(b)) - Number(fitsOf(a))
      if (fitRank !== 0) return fitRank
      const recent = recentOf(b).localeCompare(recentOf(a))
      if (recent !== 0) return recent
      const sizeA = sizeOf(a)
      const sizeB = sizeOf(b)
      if (sizeA !== sizeB) return sizeA < sizeB ? -1 : 1
      return 0
    }
    const installed = all
      .filter((entry) => isInstalledEntry(entry, downloaded))
      .sort(byBestThenRecent)
    const rest = all
      .filter((entry) => !isInstalledEntry(entry, downloaded))
      .sort(byBestThenRecent)
    switch (sort) {
      case "size":
        return [...all].sort((a, b) => sizeOf(a) - sizeOf(b))
      case "accuracy":
        return [...all].sort(
          (a, b) =>
            (errorPercentOf(a, recommendationFor(a), displayLanguage) ??
              Infinity) -
            (errorPercentOf(b, recommendationFor(b), displayLanguage) ??
              Infinity)
        )
      case "speed":
        return [...all].sort(
          (a, b) =>
            (secondsPer30sOf(a, recommendationFor(a), benchmarkTier) ??
              Infinity) -
            (secondsPer30sOf(b, recommendationFor(b), benchmarkTier) ??
              Infinity)
        )
      case "recent":
        return [
          ...installed.sort((a, b) => recentOf(b).localeCompare(recentOf(a))),
          ...rest.sort((a, b) => recentOf(b).localeCompare(recentOf(a))),
        ]
      default:
        return [...all].sort(byBestThenRecent)
    }
  }, [
    market.data,
    families,
    filter,
    engineFilter,
    languageFilter,
    installedOnly,
    sort,
    downloaded,
    hardware,
    displayLanguage,
    benchmarkTier,
    engineIsSupported,
    recommendationFor,
    recommendationRank,
  ])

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
    sort === "size"
      ? t("settings.asrSortSmallest", { defaultValue: "Smallest" })
      : sort === "accuracy"
        ? t("settings.asrSortAccuracy", { defaultValue: "Most accurate" })
        : sort === "speed"
          ? t("settings.asrSortSpeed", { defaultValue: "Fastest" })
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
    toast.loading(
      t("settings.asrFetching", {
        defaultValue: "Fetching models live…",
      }),
      { id: "asr-market" }
    )
    void api
      .refreshAsrMarket(source)
      .then((models) => {
        market.setData(models)
        recommendationsQuery.reload()
        toast.dismiss("asr-market")
      })
      .catch(() =>
        toast.error(t("settings.asrMarketError"), { id: "asr-market" })
      )
  }

  const retryDetails = () => {
    toast.loading(
      t("settings.asrDetailsFetching", {
        defaultValue: "Fetching model details live…",
      }),
      { id: "asr-details" }
    )
    setDetailsFetchedId(null)
    setDetailsNonce((count) => count + 1)
  }

  const downloadModel = async (model: AsrMarketModel) => {
    try {
      setDownloadedExtra(await api.downloadMarketModel(model.id, source))
    } catch (failure) {
      if (!isDownloadCancelled(failure)) {
        toast.error(t("settings.asrMarketError"))
      }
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

  const cancelMarketDownload = async (model: AsrMarketModel) => {
    setPausedIds((current) => {
      const next = new Set(current)
      next.delete(model.id)
      return next
    })
    try {
      await api.cancelMarketDownload(model.id)
    } catch {
      toast.error(t("settings.asrMarketError"))
    }
  }

  const cancelFamilyDownload = async (model: FamilyStatus) => {
    setPausedFamilies((current) => {
      const next = new Set(current)
      next.delete(model.family)
      return next
    })
    try {
      await api.cancelModelInstall(model.family)
    } catch {
      toast.error(t("settings.asrMarketError"))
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

  const formatDate = (raw: string | null | undefined) => {
    if (!raw) {
      return null
    }
    return new Intl.DateTimeFormat(i18n.language, {
      day: "numeric",
      month: "short",
      year: "numeric",
    }).format(new Date(raw))
  }

  const formatUpdated = (model: AsrMarketModel) =>
    formatDate(model.lastModified ?? model.createdAt)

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
  const progressLabel = (
    done: number,
    total: number,
    speedBps: number,
    paused: boolean
  ) => {
    const parts: string[] = []
    if (paused) {
      parts.push(t("settings.asrPaused"))
    }
    if (total > 0) {
      parts.push(
        `${Math.min(100, Math.round((done / total) * 100))}%`,
        `${formatBytes(done)} / ${formatBytes(total)}`
      )
    }
    if (!paused) {
      const speed = speedLabel(speedBps)
      if (speed) {
        parts.push(speed)
      }
      const eta = downloadEta(done, total, speedBps)
      if (eta) {
        parts.push(eta)
      }
    }
    return parts.join(" · ")
  }
  const entryKey = (entry: Entry) =>
    entry.kind === "local"
      ? `local:${entry.family.family}`
      : `market:${entry.model.id}`

  const selectedEntry =
    selectedKey === null
      ? null
      : (entries.find((entry) => entryKey(entry) === selectedKey) ?? null)
  const selectedMarketId = selectedEntry
    ? selectedEntry.kind === "local"
      ? (selectedEntry.market?.id ?? null)
      : selectedEntry.model.id
    : null
  const selectedDetails =
    selectedMarketId && details?.id === selectedMarketId ? details : null
  const selectedDetailsError =
    selectedMarketId && detailsError?.id === selectedMarketId
      ? detailsError.message
      : null
  const dialogLoading =
    selectedEntry !== null &&
    selectedMarketId !== null &&
    detailsFetchedId !== selectedMarketId

  useEffect(() => {
    let alive = true
    const timer = window.setTimeout(() => {
      setFilesOpen(false)
      setModelCardOpen(false)
      if (!selectedMarketId) {
        setDetails(null)
        setDetailsError(null)
        setDetailsFetchedId(null)
        return
      }
      setDetails(null)
      setDetailsError(null)
      api.asrModelDetails(selectedMarketId, source).then(
        (next) => {
          if (alive) {
            setDetails(next)
            setDetailsFetchedId(selectedMarketId)
            toast.dismiss("asr-details")
          }
        },
        (failure: unknown) => {
          if (alive) {
            setDetailsError({ id: selectedMarketId, message: String(failure) })
            setDetailsFetchedId(selectedMarketId)
            toast.error(
              t("settings.asrDetailsOffline", {
                defaultValue:
                  "Could not fetch model details. Check your connection.",
              }),
              { id: "asr-details" }
            )
          }
        }
      )
    }, 0)
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
  }, [selectedMarketId, detailsNonce, source, t])

  const dialogMarket = selectedEntry
    ? selectedEntry.kind === "local"
      ? selectedEntry.market
      : selectedEntry.model
    : null

  const compactRow = (entry: Entry) => {
    const model = metricModelOf(entry)
    const marketModel = entry.kind === "local" ? entry.market : entry.model
    const title =
      entry.kind === "local" ? entry.family.label : marketTitle(entry.model)
    const updated = marketModel ? formatUpdated(marketModel) : null
    const installed = isInstalledEntry(entry, downloaded)
    const recommendation = recommendationFor(entry)
    const size = sizeOf(entry)
    const error = errorPercentOf(entry, recommendation, displayLanguage)
    const seconds = secondsPer30sOf(entry, recommendation, benchmarkTier)
    const accuracy =
      error !== undefined
        ? `${languageLabel(displayLanguage)}: ${accuracyGrade(error)} (${error.toFixed(2)}% error)`
        : null
    const speed = seconds !== undefined ? secondsPer30sText(seconds) : null
    const sizeText =
      size !== Number.POSITIVE_INFINITY ? formatBytes(size) : null
    const metrics = [engineOf(entry), accuracy, speed, sizeText, updated]
      .filter(Boolean)
      .join(" · ")
    const selected =
      selectedEntry !== null && entryKey(selectedEntry) === entryKey(entry)
    return (
      <button
        key={entryKey(entry)}
        type="button"
        onClick={() => setSelectedKey(selected ? null : entryKey(entry))}
        aria-expanded={selected}
        className={`flex w-full items-start gap-3 rounded-lg px-3 py-3 text-left transition-colors hover:bg-accent ${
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
              <Badge
                variant="outline"
                className="shrink-0 gap-1 text-2xs text-emerald-600 dark:text-emerald-400"
              >
                <CheckCircle2 className="size-3" strokeWidth={2} />
                {t("settings.modelInstalled")}
              </Badge>
            ) : null}
            {isRecommended(entry) ? (
              <Badge
                variant="secondary"
                className="shrink-0 gap-1 text-2xs"
                title={recommendedTitleFor(entry)}
              >
                <BadgeCheck className="size-3" strokeWidth={2} />
                {roleLabelFor(entry)}
              </Badge>
            ) : null}
          </span>
          {model.description ? (
            <span className="mt-0.5 block truncate text-2xs text-muted-foreground">
              {model.description}
            </span>
          ) : null}
          <span className="mt-0.5 block truncate text-2xs text-muted-foreground tabular-nums">
            {metrics}
          </span>
        </span>
      </button>
    )
  }

  const detailAction = (entry: Entry, sizeOverride?: number) => {
    const actionSize = sizeOverride ?? sizeOf(entry)
    const actionSizeLabel =
      Number.isFinite(actionSize) && actionSize > 0
        ? formatBytes(actionSize)
        : null
    const localInstalling =
      entry.kind === "local" &&
      installing?.family === entry.family.id &&
      installing.total > 0
        ? installing
        : null
    const localProcessing =
      localInstalling !== null &&
      localInstalling.phase !== undefined &&
      localInstalling.phase !== "download"
    return (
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
          ) : localInstalling ? (
            <div className="flex min-w-0 items-center gap-2">
              <div className="min-w-36 flex-1">
                <div className="space-y-1">
                  <p className="text-2xs text-muted-foreground tabular-nums">
                    {localProcessing
                      ? t("settings.modelProcessing")
                      : progressLabel(
                          localInstalling.done,
                          localInstalling.total,
                          localInstalling.speedBps,
                          pausedFamilies.has(entry.family.family)
                        )}
                  </p>
                  <Progress
                    value={
                      localProcessing
                        ? 100
                        : Math.round(
                            (localInstalling.done / localInstalling.total) * 100
                          )
                    }
                  />
                </div>
              </div>
              <ButtonGroup>
                {localProcessing ? null : (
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
                )}
                <Button
                  size="icon-sm"
                  variant="outline"
                  aria-label="Cancel download"
                  title="Cancel download"
                  onClick={() => void cancelFamilyDownload(entry.family)}
                >
                  <X className="size-3.5" strokeWidth={1.75} />
                </Button>
              </ButtonGroup>
            </div>
          ) : (
            <Button
              size="sm"
              disabled={installing !== null}
              onClick={() => onInstall(entry.family.family)}
            >
              <Download className="size-3.5" strokeWidth={1.75} />
              {t("settings.install")}
              {actionSizeLabel ? ` · ${actionSizeLabel}` : ""}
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
                  {progressLabel(
                    marketProgress.done,
                    marketProgress.total,
                    marketProgress.speedBps,
                    pausedIds.has(entry.model.id)
                  )}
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
            <ButtonGroup>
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
              <Button
                size="icon-sm"
                variant="outline"
                aria-label="Cancel download"
                title="Cancel download"
                onClick={() => void cancelMarketDownload(entry.model)}
              >
                <X className="size-3.5" strokeWidth={1.75} />
              </Button>
            </ButtonGroup>
          </div>
        ) : (
          <Button size="sm" onClick={() => void downloadModel(entry.model)}>
            <Download className="size-3.5" strokeWidth={1.75} />
            {t("settings.asrDownload")}
            {actionSizeLabel ? ` · ${actionSizeLabel}` : ""}
          </Button>
        )}
      </div>
    )
  }

  const detailParts = (entry: Entry) => {
    const model = metricModelOf(entry)
    const marketModel = entry.kind === "local" ? entry.market : entry.model
    const title =
      entry.kind === "local" ? entry.family.label : marketTitle(entry.model)
    const installed = isInstalledEntry(entry, downloaded)
    const size =
      entry.kind === "local"
        ? entry.family.installed
          ? entry.family.diskBytes
          : entry.family.sizeBytes
        : entry.model.sizeBytes
    const detailsSize =
      selectedDetails?.files.reduce((total, file) => total + file.size, 0) ?? 0
    const effectiveSize = detailsSize > 0 ? detailsSize : size
    const fit = hardwareFitFor(effectiveSize, hardware)
    const recommendation = recommendationFor(entry)
    const error = errorPercentOf(entry, recommendation, displayLanguage)
    const seconds = secondsPer30sOf(entry, recommendation, benchmarkTier)
    const hasBenchmark = error !== undefined || seconds !== undefined
    const updated = formatDate(
      selectedDetails?.lastModified ??
        marketModel?.lastModified ??
        marketModel?.createdAt
    )
    const downloads = selectedDetails?.downloads ?? marketModel?.downloads ?? 0
    const likes = selectedDetails?.likes ?? marketModel?.likes ?? 0
    const modelId =
      selectedDetails?.id ??
      (entry.kind === "local" ? entry.family.id : entry.model.id)
    const header = (
      <div className="flex items-start gap-3">
        <span className="flex size-11 shrink-0 items-center justify-center rounded-xl border border-border/60 bg-muted/40 text-muted-foreground">
          {entry.kind === "local" ? (
            <ModelMark family={entry.family.family} className="size-6" />
          ) : hasVendorMark(entry.model.id) ? (
            <AiModelMark id={entry.model.id} className="size-6" />
          ) : (
            <Avatar className="size-8">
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
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="min-w-0 truncate text-lg font-semibold">{title}</h3>
            {installed ? (
              <Badge
                variant="outline"
                className="shrink-0 gap-1 text-2xs text-emerald-600 dark:text-emerald-400"
              >
                <CheckCircle2 className="size-3" strokeWidth={2} />
                {t("settings.modelInstalled")}
              </Badge>
            ) : null}
            {isRecommended(entry) ? (
              <Badge
                variant="secondary"
                className="shrink-0 gap-1 text-2xs"
                title={recommendedTitleFor(entry)}
              >
                <BadgeCheck className="size-3" strokeWidth={2} />
                {roleLabelFor(entry)}
              </Badge>
            ) : null}
            <Badge variant="outline" className="shrink-0 text-2xs">
              {engineOf(entry)}
            </Badge>
            {marketModel?.supportsTranslation ? (
              <Badge
                variant="outline"
                className="shrink-0 gap-1 text-2xs font-normal"
              >
                <Languages className="size-3" strokeWidth={1.75} />
                {t("settings.asrTranslation", { defaultValue: "Translation" })}
              </Badge>
            ) : null}
            {marketModel?.supportsTokenTimestamps ? (
              <Badge
                variant="outline"
                className="shrink-0 gap-1 text-2xs font-normal"
              >
                <Timer className="size-3" strokeWidth={1.75} />
                {t("settings.asrTokenTimestamps", {
                  defaultValue: "Token timestamps",
                })}
              </Badge>
            ) : null}
          </div>
          <p className="mt-0.5 truncate font-mono text-xs text-muted-foreground">
            {modelId}
          </p>
          {model.description ? (
            <p className="mt-1 text-xs text-muted-foreground">
              {model.description}
            </p>
          ) : null}
          {marketModel || selectedDetails ? (
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <Badge
                variant="outline"
                className="gap-1 text-2xs font-normal text-muted-foreground"
              >
                <Download className="size-3" strokeWidth={1.75} />
                {t("settings.asrDownloads", { count: compact(downloads) })}
              </Badge>
              <Badge
                variant="outline"
                className="text-2xs font-normal text-muted-foreground"
              >
                {t("settings.asrLikes", { count: compact(likes) })}
              </Badge>
              {marketModel?.trendingScore && marketModel.trendingScore > 0 ? (
                <Badge
                  variant="outline"
                  className="gap-1 text-2xs font-normal text-muted-foreground"
                >
                  <Flame className="size-3" strokeWidth={2} />
                  {compact(marketModel.trendingScore)}
                </Badge>
              ) : null}
              {updated ? (
                <Badge
                  variant="outline"
                  className="text-2xs font-normal text-muted-foreground"
                >
                  {t("settings.asrUpdated", { date: updated })}
                </Badge>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    )
    const body = (
      <div className="space-y-6">
        <div
          className={cn(
            "grid gap-3",
            hasBenchmark ? "sm:grid-cols-2" : "grid-cols-1"
          )}
        >
          {hardware ? (
            <div className="rounded-xl border border-border/70 bg-muted/20 p-3">
              <div className="flex items-center gap-2 text-xs font-medium">
                <Laptop
                  className="size-3.5 text-muted-foreground"
                  strokeWidth={1.75}
                />
                {t("settings.asrHardware", { defaultValue: "Hardware" })}
              </div>
              <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-muted-foreground">
                <span className="inline-flex items-center gap-1.5">
                  <Cpu className="size-3" strokeWidth={1.75} />
                  {t("settings.asrCpu", { defaultValue: "CPU" })} ·{" "}
                  {hardware.cpu || hardware.arch}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Boxes className="size-3" strokeWidth={1.75} />
                  {t("settings.asrCores", { defaultValue: "Cores" })} ·{" "}
                  {hardware.cpuCores}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <MemoryStick className="size-3" strokeWidth={1.75} />
                  {t("settings.asrMemory", { defaultValue: "Memory" })} ·{" "}
                  {formatBytes(hardware.memoryTotalBytes)}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Monitor className="size-3" strokeWidth={1.75} />
                  {t("settings.asrGpu", { defaultValue: "GPU" })} ·{" "}
                  {hardware.gpu || hardware.accelerator || "CPU"}
                </span>
              </div>
              {fit ? (
                <p
                  className={cn(
                    "mt-2 text-xs",
                    fit.fits
                      ? "text-emerald-600 dark:text-emerald-400"
                      : "text-destructive"
                  )}
                >
                  {fit.fits
                    ? `Fits this device. Needs about ${formatBytes(fit.needed)} of memory.`
                    : `Not enough memory. Needs about ${formatBytes(fit.needed)} of memory; this device has ${formatBytes(hardware.memoryTotalBytes)}.`}
                </p>
              ) : null}
            </div>
          ) : null}

          {hasBenchmark ? (
            <div className="rounded-xl border border-border/70 bg-muted/20 p-3">
              <div className="flex items-center gap-2 text-xs font-medium">
                <BadgeCheck
                  className="size-3.5 text-muted-foreground"
                  strokeWidth={1.75}
                />
                {t("settings.asrBenchmark", { defaultValue: "Benchmark" })}
              </div>
              <div className="mt-3 grid grid-cols-2 gap-3 text-xs tabular-nums">
                <div>
                  <span className="block text-2xs tracking-wide text-muted-foreground uppercase">
                    {languageLabel(displayLanguage)} error
                  </span>
                  <span className="text-foreground">
                    {error !== undefined
                      ? `${accuracyGrade(error)} (${error.toFixed(2)}% error)`
                      : t("settings.asrNotBenchmarked", {
                          defaultValue: "Not benchmarked",
                        })}
                  </span>
                </div>
                <div>
                  <span className="block text-2xs tracking-wide text-muted-foreground uppercase">
                    Speed
                  </span>
                  <span className="text-foreground">
                    {seconds !== undefined
                      ? secondsPer30sText(seconds)
                      : t("settings.asrNotBenchmarked", {
                          defaultValue: "Not benchmarked",
                        })}
                  </span>
                </div>
              </div>
              <p className="mt-2 text-2xs text-muted-foreground">
                Lower error rate and shorter time are better.
              </p>
              <p className="mt-1 truncate text-2xs text-muted-foreground">
                {t("settings.asrBenchmarkSource", {
                  model:
                    recommendation?.benchmark ?? "Handy reference benchmark",
                  defaultValue: "Based on {{model}}",
                })}
              </p>
            </div>
          ) : null}
        </div>

        {marketModel && !marketModel.runnable ? (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs text-amber-700 dark:text-amber-400">
            {t("settings.asrDownloadOnly")}
          </div>
        ) : null}

        {selectedMarketId ? (
          selectedDetails ? (
            <div className="space-y-3">
              <div className="overflow-hidden rounded-xl border border-border/70">
                <button
                  type="button"
                  aria-expanded={filesOpen}
                  onClick={() => setFilesOpen((open) => !open)}
                  className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left text-xs font-medium"
                >
                  <span className="flex items-center gap-2">
                    <FileText
                      className="size-3.5 text-muted-foreground"
                      strokeWidth={1.75}
                    />
                    {t("settings.asrFiles", { defaultValue: "Files" })}
                    <span className="text-2xs font-normal text-muted-foreground">
                      {selectedDetails.files.length}
                      {detailsSize > 0 ? ` · ${formatBytes(detailsSize)}` : ""}
                    </span>
                  </span>
                  <ChevronDown
                    className={cn(
                      "size-4 text-muted-foreground transition-transform",
                      filesOpen && "rotate-180"
                    )}
                    strokeWidth={1.75}
                  />
                </button>
                {filesOpen ? (
                  <div className="max-h-48 overflow-y-auto border-t border-border/60">
                    {selectedDetails.files.map((file) => (
                      <div
                        key={file.name}
                        className="flex items-center justify-between gap-3 border-b border-border/50 px-3 py-1.5 text-2xs last:border-b-0"
                      >
                        <span className="min-w-0 truncate font-mono text-muted-foreground">
                          {file.name}
                        </span>
                        {file.size > 0 ? (
                          <span className="shrink-0 text-muted-foreground tabular-nums">
                            {formatBytes(file.size)}
                          </span>
                        ) : null}
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
              <div className="overflow-hidden rounded-xl border border-border/70">
                <button
                  type="button"
                  aria-expanded={modelCardOpen}
                  onClick={() => setModelCardOpen((open) => !open)}
                  className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left text-xs font-medium"
                >
                  <span className="flex items-center gap-2">
                    <FileText
                      className="size-3.5 text-muted-foreground"
                      strokeWidth={1.75}
                    />
                    {t("settings.asrModelCard", {
                      defaultValue: "Model card",
                    })}
                  </span>
                  <ChevronDown
                    className={cn(
                      "size-4 text-muted-foreground transition-transform",
                      modelCardOpen && "rotate-180"
                    )}
                    strokeWidth={1.75}
                  />
                </button>
                {modelCardOpen ? (
                  <div className="border-t border-border/60 p-4">
                    {selectedDetails.readme ? (
                      <div className="max-h-72 overflow-y-auto">
                        <ModelCard source={selectedDetails.readme} />
                      </div>
                    ) : (
                      <p className="text-xs text-muted-foreground">
                        {t("settings.asrNoReadme", {
                          defaultValue: "No model card available.",
                        })}
                      </p>
                    )}
                  </div>
                ) : null}
              </div>
            </div>
          ) : selectedDetailsError ? (
            <div className="flex items-center justify-between gap-3 rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2">
              <p className="text-xs text-destructive">
                {t("settings.asrDetailsError", {
                  defaultValue: "Could not load model details.",
                })}
              </p>
              <Button size="sm" variant="ghost" onClick={retryDetails}>
                {t("settings.asrRetry")}
              </Button>
            </div>
          ) : null
        ) : null}
      </div>
    )
    return { header, body, effectiveSize }
  }

  const selectedParts = selectedEntry ? detailParts(selectedEntry) : null
  const sourceTabs = (
    <MarketSourceTabs source={source} onSourceChange={setSource} />
  )

  return (
    <TooltipProvider delayDuration={300}>
      <div className={hideHeader ? "space-y-0" : "space-y-5"}>
        <div>
          {hideHeader ? null : (
            <div className="px-1 pb-1">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-1.5">
                  <h2 className="text-sm font-medium tracking-tight">
                    {t("settings.asrMarket")}
                  </h2>
                  <InfoPopover
                    label="About speech models"
                    title="Speech models"
                    description="These models turn speech into text on your device. Choose one that matches your language and computer."
                    note="Downloads stay on your device. Suggested models fit your computer."
                    poweredBy={{
                      name:
                        source === "modelscope" ? "ModelScope" : "Hugging Face",
                      icon:
                        source === "modelscope" ? (
                          <ModelScopeMark className="size-3.5" />
                        ) : (
                          <BrandIcon
                            icon={siHuggingface}
                            className="size-3.5"
                          />
                        ),
                    }}
                    art={<InfoArt kind="asr" />}
                  />
                </div>
                {sourceTabs}
              </div>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                {t("settings.modelsHint")}{" "}
                {t("settings.asrBenchmarkNote", {
                  tier: benchmarkTier === "cpu" ? "CPU" : "GPU",
                  defaultValue:
                    "Grades and seconds per 30 s use Handy's reference {{tier}}, not your hardware.",
                })}
              </p>
            </div>
          )}
          <div className="flex min-w-0 flex-col">
            {hideHeader && sourceProp === undefined ? (
              <div className="mb-3 flex justify-end">{sourceTabs}</div>
            ) : null}
            {listLoading ? (
              <div
                className={hideHeader ? "space-y-3" : "mt-4 space-y-3"}
                aria-busy="true"
              >
                <div className="flex items-center gap-2">
                  <Skeleton className="size-9 shrink-0 rounded-full" />
                  <Skeleton className="h-9 w-64 max-w-full rounded-full" />
                </div>
                <div className="rounded-xl border border-border/60 bg-muted/20 p-2.5">
                  <Skeleton className="mb-2 h-3 w-16" />
                  <div className="flex flex-wrap gap-2">
                    {Array.from({ length: 9 }, (_, index) => (
                      <Skeleton key={index} className="h-8 w-24 rounded-full" />
                    ))}
                  </div>
                </div>
                <div className="space-y-2 rounded-xl border border-border/60 bg-background/40 p-2">
                  {Array.from({ length: 6 }, (_, index) => (
                    <div
                      key={index}
                      className="flex items-start gap-3 px-3 py-3"
                      aria-hidden
                    >
                      <Skeleton className="size-7 shrink-0 rounded-full" />
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <Skeleton className="h-3.5 w-48" />
                        <Skeleton className="h-3 w-72 max-w-full" />
                        <Skeleton className="h-3 w-56 max-w-full" />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="flex min-w-0 flex-col">
                <div
                  className={
                    hideHeader
                      ? "flex items-center gap-2"
                      : "mt-4 flex items-center gap-2"
                  }
                >
                  <div className="flex min-w-0 flex-1 items-center">
                    <ExpandableSearch
                      value={filter}
                      onChange={(value) => {
                        setFilter(value)
                        setSelectedKey(null)
                        setVisibleCount(15)
                      }}
                      placeholder={t("settings.asrFilter")}
                      ariaLabel={t("settings.asrFilter")}
                      fill
                    />
                  </div>
                  <div className="flex shrink-0 items-center overflow-hidden rounded-full border border-border">
                    <Combobox
                      value={languageFilter}
                      onChange={(value) => {
                        setLanguageFilter(value)
                        setSelectedKey(null)
                        setVisibleCount(15)
                      }}
                      aria-label={t("settings.asrLanguages")}
                      className="h-9 w-auto shrink-0 rounded-none border-0 bg-transparent px-3 text-xs shadow-none hover:bg-accent aria-expanded:bg-accent dark:bg-transparent dark:hover:bg-accent dark:aria-expanded:bg-accent"
                      contentClassName="min-w-56"
                      options={[
                        {
                          value: "all",
                          label: t("settings.asrAllLanguages", {
                            defaultValue: "All languages",
                          }),
                          icon: (
                            <Languages
                              className="size-3.5"
                              strokeWidth={1.75}
                            />
                          ),
                        },
                        ...languageOptions.map((language) => ({
                          value: language.code,
                          label: language.label,
                          icon: (
                            <Languages
                              className="size-3.5"
                              strokeWidth={1.75}
                            />
                          ),
                        })),
                      ]}
                    />
                    <span aria-hidden className="h-5 w-px bg-border" />
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-9 shrink-0 rounded-none px-3 text-xs"
                        >
                          {sortLabel}
                          <ChevronDown
                            className="size-3.5"
                            strokeWidth={1.75}
                          />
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
                            setVisibleCount(15)
                          }}
                        >
                          <DropdownMenuRadioItem value="best">
                            {t("settings.asrSortBest")}
                          </DropdownMenuRadioItem>
                          <DropdownMenuRadioItem value="size">
                            {t("settings.asrSortSmallest", {
                              defaultValue: "Smallest",
                            })}
                          </DropdownMenuRadioItem>
                          <DropdownMenuRadioItem value="accuracy">
                            {t("settings.asrSortAccuracy", {
                              defaultValue: "Most accurate",
                            })}
                          </DropdownMenuRadioItem>
                          <DropdownMenuRadioItem value="speed">
                            {t("settings.asrSortSpeed", {
                              defaultValue: "Fastest",
                            })}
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
                            setVisibleCount(15)
                          }}
                        >
                          {t("settings.asrInstalledOnly")}
                        </DropdownMenuCheckboxItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                    <span aria-hidden className="h-5 w-px bg-border" />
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
                  </div>
                </div>
                <div className="mt-3 overflow-hidden rounded-xl border border-border/60 bg-muted/20">
                  <div className="flex items-center justify-between gap-2 px-3 py-2.5">
                    <button
                      type="button"
                      aria-expanded={engineOpen}
                      aria-label={t("settings.asrEngine", {
                        defaultValue: "Engine",
                      })}
                      onClick={() => setEngineOpen((open) => !open)}
                      className="flex flex-1 items-center justify-between gap-2 text-left"
                    >
                      <span className="flex items-center gap-2 text-2xs font-medium tracking-wider text-muted-foreground uppercase">
                        {t("settings.asrEngine", { defaultValue: "Engine" })}
                        <span className="text-2xs font-normal text-muted-foreground tabular-nums">
                          {totalEngineCount}
                        </span>
                      </span>
                      <ChevronDown
                        className={cn(
                          "size-4 text-muted-foreground transition-transform",
                          engineOpen && "rotate-180"
                        )}
                        strokeWidth={1.75}
                      />
                    </button>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <button
                          type="button"
                          aria-label={t("settings.asrEngineInfo", {
                            defaultValue: "Engine info",
                          })}
                          onClick={() => setEngineInfoOpen(true)}
                          className="flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                        >
                          <Info className="size-3.5" strokeWidth={1.75} />
                        </button>
                      </TooltipTrigger>
                      <TooltipContent side="bottom">
                        {t("settings.asrEngineInfoHint", {
                          defaultValue:
                            "Compare engines, OS support, and Python needs.",
                        })}
                      </TooltipContent>
                    </Tooltip>
                  </div>
                  {engineOpen ? (
                    <div className="flex flex-wrap gap-2 border-t border-border/60 px-3 py-2.5">
                      {["all", ...availableEngines].map((engine) => {
                        const active = engineFilter === engine
                        const count =
                          engine === "all"
                            ? totalEngineCount
                            : (engineCounts[engine] ?? 0)
                        const info = ENGINE_INFO[engine]
                        return (
                          <Tooltip key={engine}>
                            <TooltipTrigger asChild>
                              <button
                                type="button"
                                aria-label={
                                  engine === "all"
                                    ? t("settings.asrAllEngines", {
                                        defaultValue: "All engines",
                                      })
                                    : engine
                                }
                                aria-pressed={active}
                                onClick={() => {
                                  setEngineFilter(engine)
                                  setSelectedKey(null)
                                  setVisibleCount(15)
                                }}
                                className={cn(
                                  "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs transition-colors",
                                  active
                                    ? "border-primary/50 bg-primary/10 text-foreground shadow-sm"
                                    : "border-border/70 bg-background/60 text-muted-foreground hover:border-border hover:bg-background hover:text-foreground"
                                )}
                              >
                                <span>
                                  {engine === "all"
                                    ? t("settings.asrAllEngines", {
                                        defaultValue: "All engines",
                                      })
                                    : engine}
                                </span>
                                <span className="text-2xs text-muted-foreground tabular-nums">
                                  {count}
                                </span>
                              </button>
                            </TooltipTrigger>
                            <TooltipContent side="bottom" className="max-w-64">
                              {engine === "all" ? (
                                <p className="text-2xs text-muted-foreground">
                                  {t("settings.asrAllEnginesHint", {
                                    defaultValue:
                                      "Every engine supported on this OS.",
                                  })}
                                </p>
                              ) : (
                                <div className="space-y-1.5">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="text-xs font-medium text-foreground">
                                      {engine}
                                    </span>
                                    <EngineOSIcons engine={engine} />
                                  </div>
                                  <EngineTags engine={engine} />
                                  <p className="text-2xs text-muted-foreground">
                                    {info?.description}
                                  </p>
                                </div>
                              )}
                            </TooltipContent>
                          </Tooltip>
                        )
                      })}
                    </div>
                  ) : null}
                </div>
                <div
                  className="mt-3 max-h-[28rem] min-h-0 space-y-1 overflow-y-auto overscroll-contain rounded-xl border border-border/60 bg-background/40 p-2"
                  ref={listRef}
                >
                  {entries
                    .slice(0, visibleCount)
                    .map((entry) => compactRow(entry))}
                  {visibleCount < entries.length ? (
                    <div data-list-end aria-hidden className="h-1" />
                  ) : null}
                  {loadingMore ? (
                    <div
                      className="flex items-center gap-2 px-3 py-3 text-xs text-muted-foreground"
                      role="status"
                    >
                      <Loader2
                        className="size-3.5 animate-spin"
                        strokeWidth={1.75}
                      />
                      {t("settings.asrLoadingMore")}
                    </div>
                  ) : null}
                  {entries.length === 0 ? (
                    <p className="px-3 py-8 text-xs text-muted-foreground">
                      {t("settings.asrFilterEmpty")}
                    </p>
                  ) : null}
                </div>
              </div>
            )}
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
          <DialogContent
            className="flex max-h-[88vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-3xl"
            overlayClassName="bg-black/40 backdrop-blur-md"
          >
            {selectedParts ? (
              dialogLoading ? (
                <div className="flex min-h-0 flex-1 flex-col" aria-busy="true">
                  <div className="shrink-0 border-b border-border/60 bg-popover px-6 py-4 pr-12">
                    <div className="flex items-start gap-3">
                      <Skeleton className="size-11 shrink-0 rounded-xl" />
                      <div className="min-w-0 flex-1 space-y-2">
                        <Skeleton className="h-5 w-48 max-w-full" />
                        <Skeleton className="h-3 w-64 max-w-full" />
                        <Skeleton className="h-3 w-80 max-w-full" />
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          <Skeleton className="h-5 w-24 rounded-full" />
                          <Skeleton className="h-5 w-20 rounded-full" />
                          <Skeleton className="h-5 w-28 rounded-full" />
                        </div>
                      </div>
                    </div>
                  </div>
                  <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-6 py-5">
                    <div className="grid gap-3 sm:grid-cols-2">
                      {[0, 1].map((card) => (
                        <div
                          key={card}
                          className="space-y-2 rounded-xl border border-border/70 bg-muted/20 p-3"
                        >
                          <Skeleton className="h-3.5 w-24" />
                          <Skeleton className="h-3 w-full" />
                          <Skeleton className="h-3 w-2/3" />
                        </div>
                      ))}
                    </div>
                    <div className="space-y-2 rounded-xl border border-border/70 p-3">
                      <Skeleton className="h-3.5 w-28" />
                      <Skeleton className="h-24 w-full" />
                    </div>
                  </div>
                  <DialogFooter className="mx-0 mb-0 shrink-0 rounded-none border-t border-border/60 bg-popover px-6 py-3 sm:justify-between">
                    <Skeleton className="h-8 w-36" />
                    <Skeleton className="h-8 w-28" />
                  </DialogFooter>
                </div>
              ) : (
                <>
                  <div className="shrink-0 border-b border-border/60 bg-popover px-6 py-4 pr-12">
                    {selectedParts.header}
                  </div>
                  <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
                    {selectedParts.body}
                  </div>
                  <DialogFooter className="mx-0 mb-0 shrink-0 rounded-none border-t border-border/60 bg-popover px-6 py-3 sm:justify-between">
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
                    {selectedEntry
                      ? detailAction(selectedEntry, selectedParts.effectiveSize)
                      : null}
                  </DialogFooter>
                </>
              )
            ) : null}
          </DialogContent>
        </Dialog>

        <Dialog open={engineInfoOpen} onOpenChange={setEngineInfoOpen}>
          <DialogContent className="flex max-h-[80vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-3xl">
            <div className="shrink-0 border-b border-border/60 bg-popover px-6 py-4 pr-12">
              <DialogHeader>
                <DialogTitle>
                  {t("settings.asrEnginesTitle", {
                    defaultValue: "ASR engines",
                  })}
                </DialogTitle>
                <DialogDescription>
                  {t("settings.asrEnginesDescription", {
                    defaultValue:
                      "Engines available on this system, with their strengths and Python needs.",
                  })}
                </DialogDescription>
              </DialogHeader>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
              <div className="grid gap-3 sm:grid-cols-2">
                {ENGINE_ORDER.filter((engine) => engineIsSupported(engine)).map(
                  (engine) => {
                    const info = ENGINE_INFO[engine]
                    if (!info) {
                      return null
                    }
                    return (
                      <div
                        key={engine}
                        className="rounded-lg border border-border/70 p-3"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-medium">{engine}</span>
                          <EngineOSIcons engine={engine} />
                        </div>
                        <div className="mt-1.5">
                          <EngineTags engine={engine} />
                        </div>
                        <p className="mt-1.5 text-xs text-muted-foreground">
                          {info.description}
                        </p>
                      </div>
                    )
                  }
                )}
              </div>
            </div>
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
    </TooltipProvider>
  )
}
