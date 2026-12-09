import {
  siAlibabacloud,
  siAnthropic,
  siDeepseek,
  siGooglegemini,
  siBox,
  siDiscord,
  siDropbox,
  siGithub,
  siGooglecalendar,
  siGoogledrive,
  siGooglemeet,
  siGotomeeting,
  siIcloud,
  siLmstudio,
  siMeta,
  siMistralai,
  siNextcloud,
  siHuggingface,
  siKimi,
  siMinimax,
  siNvidia,
  siOllama,
  siPerplexity,
  siQwen,
  siWebex,
  siX,
  siZoom,
  type SimpleIcon,
} from "simple-icons"
import {
  AudioLines,
  CalendarDays,
  Cloud,
  FolderOpen,
  Hash,
  Phone,
  Server,
  Sparkles,
  Terminal,
  Video,
} from "lucide-react"

import { agentIconUrl, BRAND_ICON_URLS } from "@/lib/agent-icons"
import { cn } from "@/lib/utils"

/** A monochrome brand glyph from Simple Icons. Decorative next to a label. */
export function BrandIcon({
  icon,
  className,
}: {
  icon: SimpleIcon
  className?: string
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      focusable="false"
      className={cn("size-4 shrink-0", className)}
    >
      <path d={icon.path} />
    </svg>
  )
}

function keyOf(value: string | null | undefined): string {
  return (value ?? "").toLowerCase()
}

/** Brand mark for a meeting app, with a glyph for brands Simple Icons omits. */
export function MeetingAppMark({
  app,
  className,
}: {
  app?: string | null
  className?: string
}) {
  const key = keyOf(app)
  const brand = key.includes("zoom")
    ? siZoom
    : key.includes("meet")
      ? siGooglemeet
      : key.includes("webex")
        ? siWebex
        : key.includes("goto")
          ? siGotomeeting
          : key.includes("discord")
            ? siDiscord
            : null
  if (brand) {
    return <BrandIcon icon={brand} className={className} />
  }
  const Icon = key.includes("slack")
    ? Hash
    : key.includes("skype")
      ? Phone
      : Video
  return (
    <Icon
      className={cn("size-4 shrink-0", className)}
      strokeWidth={1.75}
      aria-hidden
    />
  )
}

/** Model-family mark. Whisper is OpenAI; Simple Icons no longer ships it. */
export function ModelMark({
  family,
  className,
}: {
  family: string
  className?: string
}) {
  if (family === "parakeet" || family === "parakeet_v2") {
    return <BrandIcon icon={siNvidia} className={className} />
  }
  if (family === "sense_voice") {
    return <BrandIcon icon={siAlibabacloud} className={className} />
  }
  if (family === "canary_flash") {
    return <BrandIcon icon={siNvidia} className={className} />
  }
  if (family === "qwen3_asr") {
    return <BrandIcon icon={siQwen} className={className} />
  }
  if (
    family === "whisper" ||
    family === "whisper_medium" ||
    family === "whisper_tiny" ||
    family === "whisper_base" ||
    family === "whisper_large" ||
    family === "whisper_turbo" ||
    family === "distil_whisper"
  ) {
    return <MaskedBrand url={BRAND_ICON_URLS.openai} className={className} />
  }
  if (family === "cohere_transcribe") {
    return <CohereMark className={className} />
  }
  return (
    <AudioLines
      className={cn("size-4 shrink-0", className)}
      strokeWidth={1.75}
      aria-hidden
    />
  )
}

/** Draws an SVG asset as a solid mark in the current text color. */
function MaskedBrand({ url, className }: { url: string; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn("inline-block shrink-0 bg-current", className ?? "size-4")}
      style={{
        WebkitMaskImage: `url("${url}")`,
        maskImage: `url("${url}")`,
        WebkitMaskSize: "contain",
        maskSize: "contain",
        WebkitMaskRepeat: "no-repeat",
        maskRepeat: "no-repeat",
        WebkitMaskPosition: "center",
        maskPosition: "center",
      }}
    />
  )
}

/** Cohere mark: the official Hub organization avatar. */
function CohereMark({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "inline-flex size-4 shrink-0 items-center justify-center overflow-hidden rounded-full bg-muted",
        className
      )}
    >
      <img
        src="https://huggingface.co/api/avatars/CohereLabs"
        alt=""
        className="size-full object-cover"
      />
    </span>
  )
}

/** A model's vendor when the id hints at one, otherwise a neutral spark. */
export function AiModelMark({
  id,
  className,
}: {
  id: string
  className?: string
}) {
  const key = id.toLowerCase()
  if (
    key.includes("openai") ||
    key.includes("whisper") ||
    key.includes("codex") ||
    /(^|\/)(gpt|chatgpt|davinci)/.test(key) ||
    /(^|\/|[-_])o[1-9](-|\/|$)/.test(key)
  ) {
    return <MaskedBrand url={BRAND_ICON_URLS.openai} className={className} />
  }
  if (key.includes("cohere")) {
    return <CohereMark className={className} />
  }
  if (key.includes("claude") || key.includes("anthropic")) {
    return <BrandIcon icon={siAnthropic} className={className} />
  }
  if (key.includes("gemini") || key.includes("google")) {
    return <BrandIcon icon={siGooglegemini} className={className} />
  }
  if (key.includes("deepseek")) {
    return <BrandIcon icon={siDeepseek} className={className} />
  }
  if (
    key.includes("glm") ||
    key.includes("z-ai") ||
    key.includes("zhipu") ||
    key.includes("zai")
  ) {
    return <MaskedBrand url={BRAND_ICON_URLS.zai} className={className} />
  }
  if (key.includes("qwen")) {
    return <BrandIcon icon={siQwen} className={className} />
  }
  if (key.includes("alibaba")) {
    return <BrandIcon icon={siAlibabacloud} className={className} />
  }
  if (key.includes("kimi") || key.includes("moonshot")) {
    return <BrandIcon icon={siKimi} className={className} />
  }
  if (key.includes("minimax")) {
    return <BrandIcon icon={siMinimax} className={className} />
  }
  if (key.includes("mistral")) {
    return <BrandIcon icon={siMistralai} className={className} />
  }
  if (key.includes("llama") || key.includes("meta")) {
    return <BrandIcon icon={siMeta} className={className} />
  }
  if (key.includes("grok") || key.includes("x-ai") || key.includes("xai")) {
    return <BrandIcon icon={siX} className={className} />
  }
  if (key.includes("nvidia") || key.includes("nemotron")) {
    return <BrandIcon icon={siNvidia} className={className} />
  }
  if (key.includes("perplexity")) {
    return <BrandIcon icon={siPerplexity} className={className} />
  }
  if (key.includes("hugging")) {
    return <BrandIcon icon={siHuggingface} className={className} />
  }
  if (key.includes("lmstudio") || key.includes("lm-studio")) {
    return <BrandIcon icon={siLmstudio} className={className} />
  }
  if (key.includes("ollama")) {
    return <BrandIcon icon={siOllama} className={className} />
  }
  return (
    <Sparkles
      className={cn("size-4 shrink-0", className)}
      strokeWidth={1.75}
      aria-hidden
    />
  )
}

/** Provider mark for the AI settings and CLI presets. */
export function ProviderMark({
  provider,
  className,
}: {
  provider:
    | "ollama"
    | "openai"
    | "openaiResponses"
    | "anthropic"
    | "gemini"
    | "lmStudio"
    | "acp"
  className?: string
}) {
  if (provider === "ollama") {
    return <BrandIcon icon={siOllama} className={className} />
  }
  if (provider === "openai" || provider === "openaiResponses") {
    return <MaskedBrand url={BRAND_ICON_URLS.openai} className={className} />
  }
  if (provider === "anthropic") {
    return <BrandIcon icon={siAnthropic} className={className} />
  }
  if (provider === "gemini") {
    return <BrandIcon icon={siGooglegemini} className={className} />
  }
  if (provider === "lmStudio") {
    return <BrandIcon icon={siLmstudio} className={className} />
  }
  if (provider === "acp") {
    return (
      <Terminal
        className={cn("size-4 shrink-0", className)}
        strokeWidth={1.75}
        aria-hidden
      />
    )
  }
  return (
    <Cloud
      className={cn("size-4 shrink-0", className)}
      strokeWidth={1.75}
      aria-hidden
    />
  )
}

export function CliPresetMark({
  agent,
  command,
  className,
}: {
  agent?: string
  command?: string
  className?: string
}) {
  const url = agentIconUrl(agent, command)
  if (url) {
    return <MaskedBrand url={url} className={className} />
  }
  return (
    <Terminal
      className={cn("size-4 shrink-0", className)}
      strokeWidth={1.75}
      aria-hidden
    />
  )
}

/** Calendar source mark. macOS reports the account name, not a stable id. */
export function CalendarSourceMark({
  source,
  sourceType,
  className,
}: {
  source?: string | null
  sourceType?: string | null
  className?: string
}) {
  const key = `${keyOf(source)} ${keyOf(sourceType)}`
  if (key.includes("google")) {
    return <BrandIcon icon={siGooglecalendar} className={className} />
  }
  if (key.includes("icloud") || key.includes("apple")) {
    return <BrandIcon icon={siIcloud} className={className} />
  }
  return (
    <CalendarDays
      className={cn("size-4 shrink-0", className)}
      strokeWidth={1.75}
      aria-hidden
    />
  )
}

/** Storage and destination marks for the backup tab. */
export function StorageMark({
  id,
  className,
}: {
  id: string
  className?: string
}) {
  const brand =
    id === "icloud"
      ? siIcloud
      : id === "google-drive"
        ? siGoogledrive
        : id === "dropbox"
          ? siDropbox
          : id === "box"
            ? siBox
            : id === "nextcloud"
              ? siNextcloud
              : id === "github"
                ? siGithub
                : null
  if (brand) {
    return <BrandIcon icon={brand} className={className} />
  }
  const Icon = id === "folder" ? FolderOpen : id === "webdav" ? Server : Cloud
  return (
    <Icon
      className={cn("size-4 shrink-0", className)}
      strokeWidth={1.75}
      aria-hidden
    />
  )
}
