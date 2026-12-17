"use client"

import {
  Cat,
  Clock,
  Flag,
  Heart,
  Lightbulb,
  MapPin,
  Pizza,
  Search,
  Smile,
  Trophy,
  type LucideIcon,
} from "lucide-react"
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react"
import { useTranslation } from "react-i18next"

import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"

/**
 * Emoji picker in the ReUI component shape, built in-house.
 * Data comes from @emoji-mart/data (MIT), lazy-loaded on first open so
 * the main bundle stays slim and the app keeps working offline after.
 */

interface EmojiSkin {
  tone?: number
  native: string
}

interface EmojiEntry {
  id: string
  name: string
  keywords?: string[]
  emoticons?: string[]
  skins?: EmojiSkin[]
  native?: string
}

interface EmojiCategory {
  id: string
  emojis: string[]
}

interface EmojiDataSet {
  emojis: Record<string, EmojiEntry>
  categories: EmojiCategory[]
}

let dataPromise: Promise<EmojiDataSet> | null = null

function loadEmojiData(): Promise<EmojiDataSet> {
  if (!dataPromise) {
    dataPromise = import("@emoji-mart/data").then((loaded) => {
      const boundary: unknown = "default" in loaded ? loaded.default : loaded
      // SAFETY: shape pinned by @emoji-mart/data 1.x; fields narrow at use.
      const dataset = boundary as EmojiDataSet
      return dataset
    })
  }
  return dataPromise
}

const FREQUENT_KEY = "oatara:emoji-frequent"
const FREQUENT_MAX = 24

function loadFrequent(): string[] {
  try {
    const parsed: unknown = JSON.parse(
      window.localStorage.getItem(FREQUENT_KEY) ?? "[]"
    )
    return Array.isArray(parsed)
      ? parsed.filter((id): id is string => typeof id === "string")
      : []
  } catch {
    return []
  }
}

function recordFrequent(id: string) {
  const next = [id, ...loadFrequent().filter((entry) => entry !== id)].slice(
    0,
    FREQUENT_MAX
  )
  try {
    window.localStorage.setItem(FREQUENT_KEY, JSON.stringify(next))
  } catch {
    // Storage can be unavailable; frequent order is a nicety only.
  }
}

const CATEGORY_LABELS: Record<string, string> = {
  frequent: "Frequently used",
  people: "Smileys & People",
  nature: "Animals & Nature",
  foods: "Food & Drink",
  activity: "Activities",
  places: "Travel & Places",
  objects: "Objects",
  symbols: "Symbols",
  flags: "Flags",
}

const CATEGORY_ICONS: Record<string, LucideIcon> = {
  frequent: Clock,
  people: Smile,
  nature: Cat,
  foods: Pizza,
  activity: Trophy,
  places: MapPin,
  objects: Lightbulb,
  symbols: Heart,
  flags: Flag,
}

const SKIN_TONES = [
  { tone: 0, label: "Default skin tone", modifier: "" },
  { tone: 1, label: "Light skin tone", modifier: "🏻" },
  { tone: 2, label: "Medium-light skin tone", modifier: "🏼" },
  { tone: 3, label: "Medium skin tone", modifier: "🏽" },
  { tone: 4, label: "Medium-dark skin tone", modifier: "🏾" },
  { tone: 5, label: "Dark skin tone", modifier: "🏿" },
] as const

interface EmojiPickerContextValue {
  value: string | null
  onValueChange?: (value: string | null) => void
  skinTone: number
  setSkinTone: (tone: number) => void
}

const EmojiPickerContext = createContext<EmojiPickerContextValue | null>(null)

export function EmojiPicker({
  value,
  onValueChange,
  children,
}: {
  value: string | null
  onValueChange?: (value: string | null) => void
  children: ReactNode
}) {
  const [skinTone, setSkinTone] = useState(0)
  const context = useMemo(
    () => ({ value, onValueChange, skinTone, setSkinTone }),
    [value, onValueChange, skinTone]
  )
  return (
    <EmojiPickerContext.Provider value={context}>
      {children}
    </EmojiPickerContext.Provider>
  )
}

function nativeFor(entry: EmojiEntry, skinTone: number): string {
  const skins = entry.skins ?? []
  const chosen =
    skins.find((skin) => (skin.tone ?? 0) === skinTone) ??
    skins.find((skin) => skin.tone === undefined) ??
    skins[0]
  return chosen?.native ?? entry.native ?? ""
}

export function EmojiPickerPanel({
  searchTrailing,
}: {
  searchTrailing?: ReactNode
}) {
  const { t } = useTranslation()
  const context = useContext(EmojiPickerContext)
  const [data, setData] = useState<EmojiDataSet | null>(null)
  const [query, setQuery] = useState("")
  const [frequent, setFrequent] = useState<string[]>(() => loadFrequent())
  const [activeCategory, setActiveCategory] = useState<string>("frequent")
  const [hoveredId, setHoveredId] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    loadEmojiData()
      .then((loaded) => {
        if (alive) {
          setData(loaded)
        }
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [])

  const categories = useMemo<EmojiCategory[]>(() => {
    if (!data) {
      return []
    }
    const all = [
      ...(frequent.length > 0 ? [{ id: "frequent", emojis: frequent }] : []),
      ...data.categories,
    ]
    return all
  }, [data, frequent])

  const pick = useCallback(
    (entry: EmojiEntry) => {
      if (!context) {
        return
      }
      recordFrequent(entry.id)
      setFrequent(loadFrequent())
      context.onValueChange?.(nativeFor(entry, context.skinTone))
    },
    [context]
  )

  if (!context) {
    return null
  }
  const { value, skinTone, setSkinTone } = context

  if (!data) {
    return (
      <div className="flex h-44 w-[320px] items-center justify-center text-xs text-muted-foreground">
        Loading emoji…
      </div>
    )
  }

  const needle = query.trim().toLowerCase().replace(/^:/, "")
  const results = needle
    ? Object.values(data.emojis)
        .filter(
          (entry) =>
            entry.id.includes(needle) ||
            entry.name.toLowerCase().includes(needle) ||
            (entry.keywords ?? []).some((keyword) =>
              keyword.toLowerCase().includes(needle)
            ) ||
            (entry.emoticons ?? []).some((emoticon) =>
              emoticon.includes(needle)
            )
        )
        .slice(0, 240)
    : null

  const active =
    categories.find((category) => category.id === activeCategory) ??
    categories[0]
  const visibleIds = results ? null : (active?.emojis ?? [])
  const previewEntry =
    (hoveredId ? data.emojis[hoveredId] : undefined) ??
    Object.values(data.emojis).find(
      (entry) => nativeFor(entry, skinTone) === value
    )

  const renderGrid = (ids: string[] | EmojiEntry[]) => (
    <div className="grid grid-cols-8 gap-0.5">
      {ids.map((item) => {
        const entry = typeof item === "string" ? data.emojis[item] : item
        if (!entry) {
          return null
        }
        const native = nativeFor(entry, skinTone)
        return (
          <button
            key={entry.id}
            type="button"
            aria-label={entry.name}
            title={entry.name}
            onMouseEnter={() => setHoveredId(entry.id)}
            onFocus={() => setHoveredId(entry.id)}
            onClick={() => pick(entry)}
            className={cn(
              "flex size-8 items-center justify-center rounded-lg text-lg transition-colors hover:bg-accent",
              value === native && "bg-accent ring-1 ring-foreground/50"
            )}
          >
            {native}
          </button>
        )
      })}
    </div>
  )

  return (
    <div className="flex w-[320px] flex-col">
      <div className="flex items-center gap-1 px-2 pt-2">
        <div className="relative min-w-0 flex-1">
          <Search
            className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
            strokeWidth={2}
          />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("common.searchEmoji", {
              defaultValue: "Search emoji",
            })}
            aria-label={t("common.searchEmoji", {
              defaultValue: "Search emoji",
            })}
            className="h-8 ps-8 text-xs"
          />
        </div>
        {searchTrailing}
      </div>
      {results ? (
        <div className="max-h-60 overflow-y-auto px-2 py-2">
          {results.length > 0 ? (
            renderGrid(results)
          ) : (
            <p className="px-1 py-6 text-center text-xs text-muted-foreground">
              No emoji match
            </p>
          )}
        </div>
      ) : (
        <>
          <div className="flex gap-0.5 overflow-x-auto px-2 pt-2">
            {categories.map((category) => {
              const Icon = CATEGORY_ICONS[category.id] ?? Smile
              const label = CATEGORY_LABELS[category.id] ?? category.id
              return (
                <button
                  key={category.id}
                  type="button"
                  aria-label={label}
                  title={label}
                  aria-pressed={active?.id === category.id}
                  onClick={() => setActiveCategory(category.id)}
                  className={cn(
                    "flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground",
                    active?.id === category.id && "bg-accent text-foreground"
                  )}
                >
                  <Icon className="size-4" strokeWidth={1.75} />
                </button>
              )
            })}
          </div>
          <div className="max-h-60 overflow-y-auto px-2 py-2">
            {renderGrid(visibleIds ?? [])}
          </div>
        </>
      )}
      <div className="flex min-h-12 items-center gap-2 border-t border-border/60 px-3 py-2">
        {previewEntry ? (
          <>
            <span className="text-2xl leading-none">
              {nativeFor(previewEntry, skinTone)}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-medium">
                {previewEntry.name}
              </p>
              <p className="truncate text-xs text-muted-foreground">
                :{previewEntry.id}:
              </p>
            </div>
          </>
        ) : (
          <p className="flex-1 truncate text-xs text-muted-foreground">
            Pick an emoji
          </p>
        )}
        <div className="flex shrink-0 items-center gap-0.5">
          {SKIN_TONES.map(({ tone, label, modifier }) => (
            <button
              key={tone}
              type="button"
              aria-label={label}
              title={label}
              aria-pressed={skinTone === tone}
              onClick={() => setSkinTone(tone)}
              className={cn(
                "flex size-6 items-center justify-center rounded-md text-sm transition-colors hover:bg-accent",
                skinTone === tone && "bg-accent ring-1 ring-foreground/50"
              )}
            >
              {`👍${modifier}`}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
