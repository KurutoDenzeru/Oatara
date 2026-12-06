/** Position inside a meeting as `m:ss`, or `h:mm:ss` past one hour. */
export function formatTimestamp(ms: number): string {
  const safe = Number.isFinite(ms) ? Math.max(0, Math.round(ms)) : 0
  const totalSeconds = Math.floor(safe / 1000)
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  const pad = (value: number) => String(value).padStart(2, "0")
  return hours > 0
    ? `${hours}:${pad(minutes)}:${pad(seconds)}`
    : `${minutes}:${pad(seconds)}`
}

/** Long form used in summaries, for example `1 h 30 min`. */
export function formatLongDuration(ms: number): string {
  const minutes = Math.floor(Math.max(0, ms) / 60_000)
  if (minutes < 1) {
    return "<1 min"
  }
  if (minutes < 60) {
    return `${minutes} min`
  }
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`
}

export function formatDate(iso: string, locale: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) {
    return iso
  }
  return new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date)
}

export function formatPercent(value: number, digits = 0): string {
  if (!Number.isFinite(value)) {
    return "0%"
  }
  return `${(value * 100).toFixed(digits)}%`
}

/** File size with one decimal where it helps, for example `640 MB`, `1.5 GB`. */
export function formatBytes(bytes: number): string {
  const safe = Number.isFinite(bytes) ? Math.max(0, bytes) : 0
  if (safe < 1024) {
    return `${Math.round(safe)} B`
  }
  const units = ["KB", "MB", "GB", "TB"]
  let value = safe / 1024
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  const digits = value >= 100 ? 0 : 1
  return `${value.toFixed(digits)} ${units[unit]}`
}

/** Clock time for an event, for example `09:30`. */
export function formatClock(ms: number, locale: string): string {
  const date = new Date(ms)
  if (Number.isNaN(date.getTime())) {
    return "—"
  }
  return new Intl.DateTimeFormat(locale, {
    hour: "2-digit",
    minute: "2-digit",
  }).format(date)
}

/** `Today`, `Yesterday`, a weekday for the last week, then a short date. */
export function formatRelativeDay(
  iso: string,
  locale: string,
  now: Date = new Date()
): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) {
    return iso
  }
  const midnight = (value: Date) =>
    Date.UTC(value.getFullYear(), value.getMonth(), value.getDate())
  const days = Math.round((midnight(now) - midnight(date)) / 86_400_000)
  const relative = new Intl.RelativeTimeFormat(locale, { numeric: "auto" })
  if (Math.abs(days) < 7) {
    const text = relative.format(-days, "day")
    return text.charAt(0).toLocaleUpperCase(locale) + text.slice(1)
  }
  return new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
  }).format(date)
}

export type DayBucket = "today" | "yesterday" | "earlier"

/** Coarse day bucket for grouping lists. */
export function dayBucket(iso: string, now: Date = new Date()): DayBucket {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) {
    return "earlier"
  }
  const midnight = (value: Date) =>
    Date.UTC(value.getFullYear(), value.getMonth(), value.getDate())
  const days = Math.round((midnight(now) - midnight(date)) / 86_400_000)
  if (days === 0) {
    return "today"
  }
  if (days === 1) {
    return "yesterday"
  }
  return "earlier"
}
