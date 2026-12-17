import { useEffect, useRef, type ReactNode } from "react"
import { useTranslation } from "react-i18next"

import { cn } from "@/lib/utils"
import { formatTimestamp } from "@/lib/format"
import type { TranscriptSegment } from "@/lib/types"

export function TranscriptView({
  segments,
  selected,
  activeIndex,
  onSelect,
  query = "",
  playMs,
  live = false,
  followActive = true,
}: {
  segments: TranscriptSegment[]
  selected: number
  /** Playback head segment. Holds at the paused position. */
  activeIndex?: number
  onSelect: (index: number) => void
  /** Highlights every match without changing the order. */
  query?: string
  /** Playback position in ms for per-word highlight. */
  playMs?: number
  /** Latest row streams in word by word while recording. */
  live?: boolean
  /** False while the parent owns autoscroll in live follow mode. */
  followActive?: boolean
}) {
  const { t } = useTranslation()
  const refs = useRef(new Map<number, HTMLLIElement>())
  const first = useRef(true)
  const highlighted = activeIndex ?? selected

  useEffect(() => {
    // On mount the page itself is at the top; scrolling into view here would
    // also drag the outer page up under the title bar.
    if (first.current) {
      first.current = false
      return
    }
    refs.current
      .get(selected)
      ?.scrollIntoView({ block: "nearest", behavior: "smooth" })
  }, [selected])

  useEffect(() => {
    if (activeIndex === undefined || !followActive) {
      return
    }
    refs.current.get(activeIndex)?.scrollIntoView({
      block: "nearest",
      behavior: "auto",
    })
  }, [activeIndex, followActive])

  if (segments.length === 0) {
    return (
      <p className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
        {t("meeting.noTranscript")}
      </p>
    )
  }

  return (
    <ul
      className="border-t border-border/70"
      aria-live={live ? "polite" : undefined}
      aria-busy={live || undefined}
      aria-relevant={live ? "additions text" : undefined}
    >
      {segments.map((segment) => (
        <li
          key={segment.index}
          className="border-b border-border/70"
          ref={(element) => {
            if (element) {
              refs.current.set(segment.index, element)
            } else {
              refs.current.delete(segment.index)
            }
          }}
        >
          <button
            type="button"
            onClick={() => onSelect(segment.index)}
            className={cn(
              "flex w-full gap-4 px-2 py-3 text-left transition-colors hover:bg-muted/40",
              highlighted === segment.index &&
                "bg-primary/15 shadow-[inset_2px_0_0_var(--primary)]"
            )}
          >
            <span
              className={cn(
                "mt-0.5 w-12 shrink-0 font-mono text-2xs text-muted-foreground tabular-nums",
                highlighted === segment.index && "text-primary"
              )}
            >
              {formatTimestamp(segment.startMs)}
            </span>
            <span className="min-w-0 space-y-0.5">
              {segment.speaker ? (
                <span className="block text-xs font-medium text-muted-foreground">
                  {segment.speaker}
                </span>
              ) : null}
              <span className="block text-sm leading-relaxed">
                {playMs !== undefined &&
                playMs > 0 &&
                segment.index === highlighted
                  ? karaoke(segment.text, playMs, segment, query)
                  : live &&
                      segment.index === segments[segments.length - 1].index
                    ? streamWords(segment.text, query)
                    : highlight(segment.text, query)}
              </span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  )
}

/** Wrap every case-insensitive hit in a mark, leaving the text intact. */
function highlight(text: string, query: string) {
  const needle = query.trim().toLowerCase()
  if (!needle) {
    return text
  }
  const haystack = text.toLowerCase()
  const parts: ReactNode[] = []
  let cursor = 0
  while (cursor < text.length) {
    const at = haystack.indexOf(needle, cursor)
    if (at < 0) {
      parts.push(text.slice(cursor))
      break
    }
    if (at > cursor) {
      parts.push(text.slice(cursor, at))
    }
    parts.push(
      <mark
        key={at}
        className="rounded-sm bg-primary/25 px-0.5 text-foreground"
      >
        {text.slice(at, at + needle.length)}
      </mark>
    )
    cursor = at + needle.length
  }
  return parts
}

/** Karaoke words: spoken stay bright, current word takes primary, rest dim. */
function karaoke(
  text: string,
  playMs: number,
  segment: TranscriptSegment,
  query: string
) {
  const span = Math.max(1, segment.endMs - segment.startMs)
  const fraction = Math.min(1, Math.max(0, (playMs - segment.startMs) / span))
  const parts = text.split(/(\s+)/).filter((part) => part.length > 0)
  const total = parts.reduce(
    (sum, part) => sum + (/\s/.test(part) ? 0 : part.length),
    0
  )
  const pos = fraction * total
  let cursor = 0
  return parts.map((part, i) => {
    if (/^\s+$/.test(part)) {
      return <span key={i}>{part}</span>
    }
    const start = cursor
    cursor += part.length
    const spoken = cursor <= pos
    const active = !spoken && start <= pos
    return (
      <span
        key={i}
        className={cn(
          active && "font-semibold text-primary",
          !spoken && !active && "text-muted-foreground"
        )}
      >
        {highlight(part, query)}
      </span>
    )
  })
}

/** Live words arrive one by one: each word rises in sequence. */
function streamWords(text: string, query: string) {
  const parts = text.split(/(\s+)/).filter((part) => part.length > 0)
  let word = 0
  return parts.map((part, i) => {
    if (/^\s+$/.test(part)) {
      return <span key={i}>{part}</span>
    }
    const delay = word * 45
    word += 1
    return (
      <span
        key={i}
        className="animate-stream inline-block"
        style={{ animationDelay: `${delay}ms` }}
      >
        {highlight(part, query)}
      </span>
    )
  })
}
