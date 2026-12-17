import { useEffect, useMemo, useState } from "react"
import { createPortal } from "react-dom"
import {
  CalendarDays,
  Clock3,
  Copy,
  Download,
  Flame,
  Gauge,
  ListChecks,
  Scale,
  Share2,
  ShieldCheck,
  Timer,
  Type,
  Video,
  type LucideIcon,
} from "lucide-react"
import { toast } from "sonner"
import { useTranslation } from "react-i18next"

import { OataraMark } from "@/components/oatara-mark"
import { MeetingAppMark } from "@/components/brand-icon"
import { Group } from "@/components/settings-group"
import { Skeleton } from "@/components/ui/skeleton"
import { useQuery } from "@/hooks/use-query"
import { api } from "@/lib/api"
import { formatLongDuration } from "@/lib/format"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import type { MeetingListItem } from "@/lib/types"
import { cn } from "@/lib/utils"

const PERIODS = [30, 90, 120] as const
type Period = (typeof PERIODS)[number]

const DAY_MS = 86_400_000

/** Personal usage dashboard: period cards, weekly and weekday charts, platforms. */
export function AnalyticsTab() {
  const { t, i18n } = useTranslation()
  const stats = useQuery(api.stats, [])
  const meetings = useQuery(() => api.listMeetings(""), [])
  const [period, setPeriod] = useState<Period>(30)
  const [now] = useState(() => Date.now())
  const [shareOpen, setShareOpen] = useState(false)
  const [titlebarEnd, setTitlebarEnd] = useState<HTMLElement | null>(null)
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- portal target lives in shell DOM, resolved after mount
    setTitlebarEnd(document.getElementById("titlebar-end"))
  }, [])

  const directLabel = t("record.capture")
  const derived = useMemo(
    () => derive(meetings.data ?? [], period, now, directLabel),
    [meetings.data, period, now, directLabel]
  )

  const totals = stats.data
  const periodLabel = t("settings.analyticsPeriod", { days: period })
  const number = (value: number) =>
    new Intl.NumberFormat(i18n.language).format(value)
  const languageName = (code: string) => {
    if (code === "auto") {
      return t("record.asrAuto")
    }
    try {
      return (
        new Intl.DisplayNames([i18n.language], { type: "language" }).of(code) ??
        code
      )
    } catch {
      return code
    }
  }
  const busiestWeekday = (() => {
    const max = Math.max(...derived.weekdays)
    if (max <= 0) {
      return null
    }
    const index = derived.weekdays.indexOf(max)
    return new Intl.DateTimeFormat(i18n.language, {
      weekday: "long",
    }).format(new Date(2024, 0, 1 + index))
  })()
  const shareSvg = buildShareSvg({
    periodLabel,
    title: t("settings.analyticsShareTitle"),
    meetings: number(derived.periodCount),
    recorded: formatLongDuration(derived.periodMs),
    words: number(totals?.words ?? 0),
    actions: number(totals?.actions ?? 0),
    labels: {
      meetings: t("settings.analyticsMeetings"),
      recorded: t("settings.analyticsRecorded"),
      words: t("charts.wordsAxis"),
      actions: t("settings.analyticsActions"),
    },
  })
  const previewUrl = useMemo(
    () =>
      URL.createObjectURL(
        new Blob([shareSvg], { type: "image/svg+xml;charset=utf-8" })
      ),
    [shareSvg]
  )
  useEffect(() => () => URL.revokeObjectURL(previewUrl), [previewUrl])

  const shareLines = [
    `Oatara — ${periodLabel}`,
    `${t("settings.analyticsMeetings")}: ${number(derived.periodCount)}`,
    `${t("settings.analyticsRecorded")}: ${formatLongDuration(derived.periodMs)}`,
    `${t("settings.analyticsWords")}: ${number(totals?.words ?? 0)}`,
    `${t("settings.analyticsActions")}: ${number(totals?.actions ?? 0)}`,
    `${t("settings.analyticsDecisions")}: ${number(totals?.decisions ?? 0)}`,
  ]

  const copyImage = async () => {
    try {
      const blob = await shareCardPng(shareSvg)
      await navigator.clipboard.write([
        new ClipboardItem({ "image/png": blob }),
      ])
      toast.success(t("share.copied"))
    } catch {
      toast.error(t("share.exportFailed"))
    }
  }

  const downloadImage = async () => {
    try {
      const blob = await shareCardPng(shareSvg)
      const url = URL.createObjectURL(blob)
      const link = document.createElement("a")
      link.href = url
      link.download = "oatara-wrapped.png"
      link.click()
      URL.revokeObjectURL(url)
    } catch {
      toast.error(t("share.exportFailed"))
    }
  }

  const shareVia = async () => {
    try {
      const blob = await shareCardPng(shareSvg)
      const file = new File([blob], "oatara-wrapped.png", {
        type: "image/png",
      })
      const text = shareLines.join("\n")
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({
          files: [file],
          title: t("settings.analyticsShareTitle"),
          text,
        })
      } else if (navigator.share) {
        await navigator.share({
          title: t("settings.analyticsShareTitle"),
          text,
        })
      } else {
        await navigator.clipboard.writeText(text)
        toast.success(t("share.copied"))
      }
    } catch (failure) {
      if (failure instanceof Error && failure.name === "AbortError") {
        return
      }
      toast.error(t("share.exportFailed"))
    }
  }

  if (stats.loading || meetings.loading) {
    return (
      <div className="flex w-full flex-col gap-4">
        <Skeleton className="h-36 w-full rounded-2xl" />
        <Skeleton className="h-52 w-full rounded-2xl" />
      </div>
    )
  }

  return (
    <div className="flex w-full flex-col gap-4">
      <div className="relative overflow-hidden rounded-3xl border border-border/70 bg-primary/[0.07] px-5 py-6 sm:px-7">
        <OataraMark className="pointer-events-none absolute -right-8 -bottom-10 size-44 rotate-12 text-primary/15" />
        <div className="relative">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex -rotate-2 items-center gap-1.5 rounded-full bg-[#eec25a] px-2.5 py-1 text-2xs font-bold tracking-[0.14em] text-[#241a05] uppercase">
              <ShieldCheck className="size-3.5" strokeWidth={2} />
              {t("settings.analyticsBadge")}
            </span>
            <span className="font-mono text-2xs tracking-[0.2em] text-muted-foreground uppercase">
              {periodLabel}
            </span>
            <span className="flex-1" />
            <div className="flex items-center rounded-full border border-border/70 bg-background/60 p-0.5">
              {PERIODS.map((days) => (
                <button
                  key={days}
                  type="button"
                  aria-pressed={period === days}
                  onClick={() => setPeriod(days)}
                  className={cn(
                    "rounded-full px-2.5 py-1 font-mono text-2xs tabular-nums transition-colors",
                    period === days
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  {days}d
                </button>
              ))}
            </div>
          </div>
          <h2 className="mt-4 font-serif text-4xl leading-[1.05] sm:text-5xl">
            {t("settings.analyticsHeroTitle")}
          </h2>
          <p className="mt-2 text-sm text-muted-foreground">
            {t("settings.analyticsHeroSub")}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {t("settings.analyticsHint")}
          </p>
        </div>
      </div>

      <div>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatCard
            icon={Video}
            tilt="-rotate-1"
            label={t("settings.analyticsMeetings")}
            value={number(derived.periodCount)}
            caption={periodLabel}
          />
          <StatCard
            icon={Clock3}
            tilt="rotate-1"
            label={t("settings.analyticsRecorded")}
            value={formatLongDuration(derived.periodMs)}
            caption={periodLabel}
          />
          <StatCard
            icon={Type}
            tilt="rotate-[0.5deg]"
            label={t("settings.analyticsWords")}
            value={number(totals?.words ?? 0)}
            caption={t("settings.analyticsAllTime")}
          />
          <StatCard
            icon={ListChecks}
            tilt="-rotate-[0.5deg]"
            label={t("settings.analyticsActions")}
            value={number(totals?.actions ?? 0)}
            caption={`${number(totals?.decisions ?? 0)} ${t("settings.analyticsDecisions")}`}
          />
        </div>
        <div className="mt-4 flex flex-wrap gap-x-6 gap-y-1 border-t border-border/60 pt-3 text-xs text-muted-foreground">
          <span>
            {t("settings.analyticsLongest")}{" "}
            <span className="font-mono text-foreground tabular-nums">
              {formatLongDuration(derived.longestMs)}
            </span>
          </span>
          <span>
            {t("settings.analyticsAverage")}{" "}
            <span className="font-mono text-foreground tabular-nums">
              {formatLongDuration(derived.averageMs)}
            </span>
          </span>
          <span>
            {t("settings.analyticsDecisions")}{" "}
            <span className="font-mono text-foreground tabular-nums">
              {number(totals?.decisions ?? 0)}
            </span>
          </span>
        </div>
      </div>

      <Group title={t("settings.analyticsShareTitle")}>
        <div className="grid gap-x-6 gap-y-5 sm:grid-cols-2 lg:grid-cols-3">
          <HighlightStat
            icon={CalendarDays}
            label={t("settings.analyticsWeekdays")}
            value={busiestWeekday ?? "—"}
            caption={periodLabel}
          />
          <HighlightStat
            label={t("settings.analyticsPlatforms")}
            icon={Video}
            value={derived.platforms[0]?.app ?? "—"}
            caption={
              derived.platforms[0]
                ? `${derived.platforms[0].count} ${t("settings.analyticsMeetings")}`
                : periodLabel
            }
          />
          <HighlightStat
            label={t("settings.analyticsLongest")}
            icon={Timer}
            value={formatLongDuration(derived.longestMs)}
            caption={derived.longestMeeting?.title ?? periodLabel}
          />
          <HighlightStat
            label={t("settings.analyticsStreak")}
            value={String(derived.streakWeeks)}
            icon={Flame}
            caption={t("settings.analyticsAllTime")}
          />
          <HighlightStat
            label={t("settings.analyticsAverage")}
            value={formatLongDuration(derived.averageMs)}
            icon={Gauge}
            caption={periodLabel}
          />
          <HighlightStat
            label={t("settings.analyticsDecisions")}
            value={number(totals?.decisions ?? 0)}
            icon={Scale}
            caption={t("settings.analyticsAllTime")}
          />
        </div>
      </Group>

      <Group title={t("settings.analyticsWeeks")}>
        {derived.periodCount === 0 ? (
          <p className="text-sm text-muted-foreground">{t("meetings.empty")}</p>
        ) : (
          <BarChart
            bars={derived.weeks.map((week) => {
              const label = new Intl.DateTimeFormat(i18n.language, {
                month: "short",
                day: "numeric",
              }).format(new Date(week.from))
              return {
                label,
                value: week.count,
                title: `${label}: ${week.count}`,
              }
            })}
          />
        )}
      </Group>

      <div className="grid gap-4 lg:grid-cols-2">
        <Group title={t("settings.analyticsWeekdays")}>
          <BarChart
            bars={derived.weekdays.map((count, index) => {
              const label = new Intl.DateTimeFormat(i18n.language, {
                weekday: "short",
              }).format(new Date(2024, 0, 1 + index))
              return { label, value: count, title: `${label}: ${count}` }
            })}
            compact
          />
        </Group>
        <Group title={t("settings.analyticsPlatforms")}>
          {derived.platforms.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {t("meetings.empty")}
            </p>
          ) : (
            <ul className="space-y-3">
              {derived.platforms.map((platform) => (
                <li key={platform.app}>
                  <div className="flex items-center gap-2.5">
                    <MeetingAppMark
                      app={platform.app}
                      className="size-5 text-foreground/80"
                    />
                    <span className="text-sm">{platform.app}</span>
                    <span className="ml-auto font-mono text-xs text-muted-foreground tabular-nums">
                      {platform.count}
                    </span>
                  </div>
                  <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full rounded-full bg-primary"
                      style={{ width: `${platform.share}%` }}
                    />
                  </div>
                </li>
              ))}
            </ul>
          )}
          {derived.languages.length > 0 ? (
            <div className="mt-4 flex flex-wrap gap-1.5 border-t border-border/60 pt-3">
              {derived.languages.map((language) => (
                <span
                  key={language.code}
                  className="rounded-full bg-muted/70 px-2.5 py-1 text-2xs text-muted-foreground"
                >
                  {languageName(language.code)}{" "}
                  <span className="font-mono tabular-nums">
                    {language.count}
                  </span>
                </span>
              ))}
            </div>
          ) : null}
        </Group>
      </div>
      {titlebarEnd
        ? createPortal(
            <Button
              size="sm"
              variant="outline"
              className="rounded-full"
              onClick={() => setShareOpen(true)}
            >
              <Share2 className="size-3.5" strokeWidth={1.75} />
              {t("share.action")}
            </Button>,
            titlebarEnd
          )
        : null}
      <Dialog open={shareOpen} onOpenChange={setShareOpen}>
        <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader className="text-left">
            <DialogTitle className="font-serif text-3xl">
              {t("settings.analyticsShareTitle")}
            </DialogTitle>
            <DialogDescription>{periodLabel}</DialogDescription>
          </DialogHeader>
          <img
            src={previewUrl}
            alt={t("settings.analyticsShareTitle")}
            className="w-full -rotate-[0.5deg] rounded-3xl border-2 border-border shadow-xl"
          />
          <DialogFooter className="gap-2 sm:justify-end">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  size="icon"
                  variant="outline"
                  className="rounded-full"
                  aria-label={t("settings.analyticsShareCopy")}
                  onClick={() => void copyImage()}
                >
                  <Copy className="size-4" strokeWidth={1.75} />
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                {t("settings.analyticsShareCopy")}
              </TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  size="icon"
                  variant="outline"
                  className="rounded-full"
                  aria-label={t("settings.analyticsShareDownload")}
                  onClick={() => void downloadImage()}
                >
                  <Download className="size-4" strokeWidth={1.75} />
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                {t("settings.analyticsShareDownload")}
              </TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  size="icon"
                  className="rounded-full bg-[#eec25a] text-[#241a05] hover:bg-[#eec25a]/85"
                  onClick={() => void shareVia()}
                >
                  <Share2 className="size-4" strokeWidth={1.75} />
                </Button>
              </TooltipTrigger>
              <TooltipContent>{t("share.action")}</TooltipContent>
            </Tooltip>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function StatCard({
  icon: Icon,
  tilt,
  label,
  value,
  caption,
}: {
  icon: LucideIcon
  tilt: string
  label: string
  value: string
  caption: string
}) {
  return (
    <div
      className={cn(
        "rounded-2xl border-2 border-border/70 bg-card px-4 py-4 shadow-[3px_3px_0_0_var(--border)]",
        tilt
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <p className="text-2xs font-medium tracking-[0.14em] text-muted-foreground uppercase">
          {label}
        </p>
        <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-[#eec25a]/20 text-[#8a6d1f] dark:text-[#eec25a]">
          <Icon className="size-4" strokeWidth={1.75} />
        </span>
      </div>
      <p className="mt-2 truncate font-serif text-4xl leading-none tabular-nums sm:text-5xl">
        {value}
      </p>
      <p className="mt-2 text-2xs text-muted-foreground">{caption}</p>
    </div>
  )
}

function HighlightStat({
  icon: Icon,
  label,
  value,
  caption,
}: {
  icon: LucideIcon
  label: string
  value: string
  caption: string
}) {
  return (
    <div className="rounded-2xl border border-border/70 bg-card/60 px-4 py-3.5">
      <div className="flex items-center gap-2">
        <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary">
          <Icon className="size-3.5" strokeWidth={1.75} />
        </span>
        <p className="text-2xs font-medium tracking-[0.14em] text-muted-foreground uppercase">
          {label}
        </p>
      </div>
      <p className="mt-2 truncate font-serif text-2xl leading-tight">{value}</p>
      <p className="mt-1 truncate text-xs text-muted-foreground">{caption}</p>
    </div>
  )
}

function BarChart({
  bars,
  compact = false,
}: {
  bars: { label: string; value: number; title: string }[]
  compact?: boolean
}) {
  const max = Math.max(1, ...bars.map((bar) => bar.value))
  return (
    <div>
      <ul className="sr-only">
        {bars.map((bar, index) => (
          <li key={`${bar.label}-${index}`}>{bar.title}</li>
        ))}
      </ul>
      <div aria-hidden="true">
        <div
          className={cn("flex items-end gap-1.5", compact ? "h-28" : "h-40")}
        >
          {bars.map((bar, index) => (
            <div
              key={`${bar.label}-${index}`}
              title={bar.title}
              className="flex min-w-0 flex-1 flex-col items-center justify-end gap-1.5"
            >
              <span className="font-mono text-2xs text-muted-foreground tabular-nums">
                {bar.value > 0 ? bar.value : ""}
              </span>
              <div
                className={cn(
                  "w-full rounded-t-md transition-all",
                  bar.value === max && bar.value > 0
                    ? "bg-[#eec25a] hover:bg-[#eec25a]/85"
                    : "bg-primary/85 hover:bg-primary"
                )}
                style={{
                  height: `${Math.max(3, (bar.value / max) * 100)}%`,
                  minHeight: "3px",
                }}
              />
            </div>
          ))}
        </div>
        <div className="mt-1.5 flex gap-1.5">
          {bars.map((bar, index) => (
            <span
              key={`${bar.label}-${index}`}
              className="min-w-0 flex-1 truncate text-center text-2xs text-muted-foreground"
            >
              {bar.label}
            </span>
          ))}
        </div>
      </div>
    </div>
  )
}

function derive(
  meetings: MeetingListItem[],
  days: Period,
  now: number,
  directLabel: string
) {
  const cutoff = now - days * DAY_MS
  const inPeriod = meetings.filter((meeting) => {
    const started = Date.parse(meeting.startedAt)
    return Number.isFinite(started) && started >= cutoff && started <= now
  })
  const periodMs = inPeriod.reduce(
    (sum, meeting) => sum + meeting.durationMs,
    0
  )
  const longestMs = inPeriod.reduce(
    (max, meeting) => Math.max(max, meeting.durationMs),
    0
  )
  const longestMeeting = inPeriod.reduce<MeetingListItem | null>(
    (max, meeting) =>
      max === null || meeting.durationMs > max.durationMs ? meeting : max,
    null
  )
  const timestamps = meetings
    .map((meeting) => Date.parse(meeting.startedAt))
    .filter(Number.isFinite)
    .sort((a, b) => b - a)
  let streakWeeks = 0
  if (timestamps.length > 0) {
    for (let index = 0; ; index++) {
      const from = now - (index + 1) * 7 * DAY_MS
      const to = now - index * 7 * DAY_MS
      const has = timestamps.some((ts) => ts >= from && ts < to)
      if (!has) {
        if (index === 0) {
          continue
        }
        break
      }
      streakWeeks++
    }
  }

  const weekCount = Math.ceil(days / 7)
  const weeks = Array.from({ length: weekCount }, (_, index) => {
    const from = cutoff + index * 7 * DAY_MS
    const to = from + 7 * DAY_MS
    return {
      from,
      count: inPeriod.filter((meeting) => {
        const started = Date.parse(meeting.startedAt)
        return started >= from && started < to
      }).length,
    }
  })

  const weekdayCounts = [0, 0, 0, 0, 0, 0, 0]
  for (const meeting of inPeriod) {
    const day = new Date(Date.parse(meeting.startedAt)).getDay()
    weekdayCounts[day === 0 ? 6 : day - 1] += 1
  }

  const platformCounts = new Map<string, number>()
  const languageCounts = new Map<string, number>()
  for (const meeting of inPeriod) {
    const app = meeting.app ?? directLabel
    platformCounts.set(app, (platformCounts.get(app) ?? 0) + 1)
    if (meeting.language) {
      languageCounts.set(
        meeting.language,
        (languageCounts.get(meeting.language) ?? 0) + 1
      )
    }
  }
  const platformTotal = [...platformCounts.values()].reduce(
    (sum, count) => sum + count,
    0
  )

  return {
    periodCount: inPeriod.length,
    periodMs,
    longestMs,
    averageMs: inPeriod.length > 0 ? periodMs / inPeriod.length : 0,
    longestMeeting,
    streakWeeks,
    weeks,
    weekdays: weekdayCounts,
    platforms: [...platformCounts.entries()]
      .map(([app, count]) => ({
        app,
        count,
        share: platformTotal > 0 ? (count / platformTotal) * 100 : 0,
      }))
      .sort((a, b) => b.count - a.count),
    languages: [...languageCounts.entries()]
      .map(([code, count]) => ({ code, count }))
      .sort((a, b) => b.count - a.count),
  }
}

function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
}

// Wide landscape share card: framed editorial layout, ghost panicle art.
function buildShareSvg(stats: {
  periodLabel: string
  title: string
  meetings: string
  recorded: string
  words: string
  actions: string
  labels: {
    meetings: string
    recorded: string
    words: string
    actions: string
  }
}): string {
  const grain =
    "M0 -165 C42 -80 74 30 62 105 C50 150 24 168 0 168 C-24 168 -50 150 -62 105 C-74 30 -42 -80 0 -165 Z"
  const panicle = (fill: string, stem: string) =>
    `<path d="M512 700 L456 458 M512 700 L568 458" stroke="#c98f3d" stroke-width="13" fill="none" stroke-linecap="round"/>` +
    `<path d="${grain}" transform="translate(330 560) rotate(-130)" fill="${fill}"/>` +
    `<path d="${grain}" transform="translate(694 560) rotate(130)" fill="${fill}"/>` +
    `<path d="${grain}" transform="translate(512 500)" fill="${fill}"/>` +
    `<path d="M512 800 V690" stroke="${stem}" stroke-width="27" stroke-linecap="round"/>`
  const stat = (x: number, value: string, label: string) => {
    const upper = label.toUpperCase()
    const words = upper.split(" ")
    const half = Math.max(1, Math.ceil(words.length / 2))
    const lines =
      upper.length > 13 && words.length > 1
        ? [words.slice(0, half).join(" "), words.slice(half).join(" ")]
        : [upper]
    const labelSvg = lines
      .map(
        (line, index) =>
          `<text x="${x}" y="${528 + index * 30}" text-anchor="middle" fill="#a9bfa8" font-family="-apple-system, 'Helvetica Neue', sans-serif" font-size="22" letter-spacing="3">${escapeXml(line)}</text>`
      )
      .join("")
    return (
      `<line x1="${x - 32}" y1="432" x2="${x + 32}" y2="432" stroke="#eec25a" stroke-width="3"/>` +
      `<text x="${x}" y="505" text-anchor="middle" fill="#f5efe0" font-family="Georgia, 'Times New Roman', serif" font-size="84">${escapeXml(value)}</text>` +
      labelSvg
    )
  }
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">` +
    `<rect width="1200" height="630" fill="#0d180f"/>` +
    `<rect x="24" y="24" width="1152" height="582" fill="none" stroke="#eec25a" stroke-opacity="0.22" stroke-width="1.5"/>` +
    `<g opacity="0.10" transform="translate(1090 330) scale(0.95) translate(-512 -567)">${panicle("#eec25a", "#eec25a")}</g>` +
    `<g transform="translate(150 150) scale(0.20) translate(-512 -567)">${panicle("#eec25a", "#f5efe0")}</g>` +
    `<text x="262" y="142" fill="#a9bfa8" font-family="-apple-system, 'Helvetica Neue', sans-serif" font-size="26" letter-spacing="8">OATARA · ${escapeXml(stats.periodLabel.toUpperCase())}</text>` +
    `<text x="260" y="238" fill="#f5efe0" font-family="Georgia, 'Times New Roman', serif" font-size="88">${escapeXml(stats.title)}</text>` +
    `<line x1="262" y1="278" x2="560" y2="278" stroke="#eec25a" stroke-width="3"/>` +
    `<line x1="92" y1="380" x2="1108" y2="380" stroke="#eec25a" stroke-opacity="0.25" stroke-width="1.5"/>` +
    stat(210, stats.meetings, stats.labels.meetings) +
    stat(480, stats.recorded, stats.labels.recorded) +
    stat(750, stats.words, stats.labels.words) +
    stat(1020, stats.actions, stats.labels.actions) +
    `<g transform="translate(1115 96) rotate(8)"><rect x="-108" y="-23" width="216" height="46" rx="8" fill="#eec25a"/><text y="9" text-anchor="middle" fill="#241a05" font-family="-apple-system, 'Helvetica Neue', sans-serif" font-size="24" font-weight="700" letter-spacing="4">CRUNCHED</text></g>` +
    `<circle cx="1050" cy="300" r="190" fill="none" stroke="#eec25a" stroke-opacity="0.16" stroke-width="2"/>` +
    `<circle cx="1050" cy="300" r="120" fill="none" stroke="#eec25a" stroke-opacity="0.12" stroke-width="2"/>` +
    `<text x="600" y="588" text-anchor="middle" fill="#a9bfa8" font-family="-apple-system, 'Helvetica Neue', sans-serif" font-size="20" letter-spacing="6">OATARA · PRIVATE, ON-DEVICE</text>` +
    `</svg>`
  )
}

async function shareCardPng(svg: string): Promise<Blob> {
  const url = URL.createObjectURL(
    new Blob([svg], { type: "image/svg+xml;charset=utf-8" })
  )
  try {
    const image = new Image()
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve()
      image.onerror = () => reject(new Error("card render failed"))
      image.src = url
    })
    const canvas = document.createElement("canvas")
    canvas.width = 1200
    canvas.height = 630
    const context = canvas.getContext("2d")
    if (!context) {
      throw new Error("card render failed")
    }
    context.drawImage(image, 0, 0, 1200, 630)
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (blob) =>
          blob ? resolve(blob) : reject(new Error("card render failed")),
        "image/png"
      )
    })
  } finally {
    URL.revokeObjectURL(url)
  }
}
