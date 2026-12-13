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
}: {
  segments: TranscriptSegment[]
  selected: number
  /** Playback head segment. Holds at the paused position. */
  activeIndex?: number
  onSelect: (index: number) => void
  /** Highlights every match without changing the order. */
  query?: string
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
    if (activeIndex === undefined) {
      return
    }
    refs.current.get(activeIndex)?.scrollIntoView({
      block: "nearest",
      behavior:
        document.documentElement.dataset.motion === "reduce"
          ? "auto"
          : "smooth",
    })
  }, [activeIndex])

  if (segments.length === 0) {
    return (
      <p className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
        {t("meeting.noTranscript")}
      </p>
    )
  }

  return (
    <ul className="border-t border-border/70">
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
              <span className="block text-xs font-medium text-muted-foreground">
                {segment.speaker}
              </span>
              <span className="block text-sm leading-relaxed">
                {highlight(segment.text, query)}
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
