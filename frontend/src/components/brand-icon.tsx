import type { ReactNode } from "react"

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
import teamsUrl from "@/assets/microsoft-teams.svg?url"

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
  if (key.includes("teams")) {
    return <MaskedBrand url={teamsUrl} className={className} />
  }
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
  if (family === "cohere_transcribe" || family === "cohere_nano") {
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
export function MaskedBrand({
  url,
  className,
}: {
  url: string
  className?: string
}) {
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

/** Cohere mark: three-dot glyph from the Cohere logo, drawn in currentColor. */
function CohereMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden
      className={cn("size-4 shrink-0", className)}
    >
      <circle cx="6.5" cy="17.5" r="3.2" />
      <circle cx="10.2" cy="9.9" r="3.8" />
      <circle cx="17.6" cy="14.6" r="2.7" />
    </svg>
  )
}

/** A model's vendor when the id hints at one, otherwise a neutral spark. */
const has =
  (...needles: string[]) =>
  (key: string) =>
    needles.some((needle) => key.includes(needle))

const AI_MODEL_MARKS: {
  test: (key: string) => boolean
  mark: (className?: string) => ReactNode
}[] = [
  {
    test: (key) =>
      has("openai", "whisper", "codex")(key) ||
      /(^|\/)(gpt|chatgpt|davinci)/.test(key) ||
      /(^|\/|[-_])o[1-9](-|\/|$)/.test(key),
    mark: (className) => (
      <MaskedBrand url={BRAND_ICON_URLS.openai} className={className} />
    ),
  },
  {
    test: has("cohere"),
    mark: (className) => <CohereMark className={className} />,
  },
  {
    test: has("claude", "anthropic"),
    mark: (className) => <BrandIcon icon={siAnthropic} className={className} />,
  },
  {
    test: has("gemini", "google"),
    mark: (className) => (
      <BrandIcon icon={siGooglegemini} className={className} />
    ),
  },
  {
    test: has("deepseek"),
    mark: (className) => <BrandIcon icon={siDeepseek} className={className} />,
  },
  {
    test: has("glm", "z-ai", "zhipu", "zai"),
    mark: (className) => (
      <MaskedBrand url={BRAND_ICON_URLS.zai} className={className} />
    ),
  },
  {
    test: has("qwen"),
    mark: (className) => <BrandIcon icon={siQwen} className={className} />,
  },
  {
    test: has("alibaba"),
    mark: (className) => (
      <BrandIcon icon={siAlibabacloud} className={className} />
    ),
  },
  {
    test: has("kimi", "moonshot"),
    mark: (className) => <BrandIcon icon={siKimi} className={className} />,
  },
  {
    test: has("minimax"),
    mark: (className) => <BrandIcon icon={siMinimax} className={className} />,
  },
  {
    test: has("mistral", "voxtral"),
    mark: (className) => <BrandIcon icon={siMistralai} className={className} />,
  },
  {
    test: has("llama", "meta"),
    mark: (className) => <BrandIcon icon={siMeta} className={className} />,
  },
  {
    test: has("grok", "x-ai", "xai"),
    mark: (className) => <BrandIcon icon={siX} className={className} />,
  },
  {
    test: has("nvidia", "nemotron", "parakeet", "canary"),
    mark: (className) => <BrandIcon icon={siNvidia} className={className} />,
  },
  {
    test: has("perplexity"),
    mark: (className) => (
      <BrandIcon icon={siPerplexity} className={className} />
    ),
  },
  {
    test: has("hugging"),
    mark: (className) => (
      <BrandIcon icon={siHuggingface} className={className} />
    ),
  },
  {
    test: has("lmstudio", "lm-studio"),
    mark: (className) => <BrandIcon icon={siLmstudio} className={className} />,
  },
  {
    test: has("ollama"),
    mark: (className) => <BrandIcon icon={siOllama} className={className} />,
  },
]

export function AiModelMark({
  id,
  className,
}: {
  id: string
  className?: string
}) {
  const key = id.toLowerCase()
  const hit = AI_MODEL_MARKS.find((entry) => entry.test(key))
  if (hit) {
    return hit.mark(className)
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
    | "chatgpt"
    | "acp"
  className?: string
}) {
  if (provider === "ollama") {
    return <BrandIcon icon={siOllama} className={className} />
  }
  if (
    provider === "openai" ||
    provider === "openaiResponses" ||
    provider === "chatgpt"
  ) {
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
