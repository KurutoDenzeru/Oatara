import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  Line,
  LineChart,
  XAxis,
  YAxis,
} from "recharts"
import { useTranslation } from "react-i18next"
import type { CSSProperties } from "react"
import {
  Waveform,
  WaveformCanvas,
  WaveformRegion,
} from "@/components/ui/waveform"
import { useWaveformData } from "@/hooks/use-waveform-data"

import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart"
import type { TalkSlice } from "@/lib/analytics"
import type { TranscriptSegment } from "@/lib/types"
import { formatPercent } from "@/lib/format"

const SERIES = [
  "var(--chart-1)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-4)",
]

function EmptyChart() {
  const { t } = useTranslation()
  return (
    <div className="flex h-40 items-center justify-center text-xs text-muted-foreground">
      {t("charts.empty")}
    </div>
  )
}

function ChartCard({
  title,
  hint,
  children,
}: {
  title: string
  hint: string
  children: React.ReactNode
}) {
  return (
    <section className="min-w-0 space-y-1 rounded-xl border border-border/70 bg-card/30 p-4">
      <h3 className="text-sm font-semibold tracking-tight">{title}</h3>
      <p className="text-xs text-muted-foreground">{hint}</p>
      <div className="pt-2">{children}</div>
    </section>
  )
}

export function TalkTimeChart({ slices }: { slices: TalkSlice[] }) {
  const { t } = useTranslation()
  const config = {
    value: { label: t("charts.talkTime") },
  } satisfies ChartConfig

  if (slices.length === 0) {
    return (
      <ChartCard title={t("charts.talkTime")} hint={t("charts.talkTimeHint")}>
        <EmptyChart />
      </ChartCard>
    )
  }

  const data = slices.map((slice) => ({
    speaker: slice.speaker,
    value: Number((slice.ms / 60_000).toFixed(2)),
    share: formatPercent(slice.percent),
  }))

  return (
    <ChartCard title={t("charts.talkTime")} hint={t("charts.talkTimeHint")}>
      <ChartContainer config={config} className="aspect-auto h-56 w-full">
        <BarChart data={data} layout="vertical" margin={{ left: 8, right: 56 }}>
          <CartesianGrid horizontal={false} />
          <XAxis type="number" dataKey="value" hide />
          <YAxis
            type="category"
            dataKey="speaker"
            width={92}
            tickLine={false}
            axisLine={false}
          />
          <Bar dataKey="value" radius={6} barSize={26}>
            {data.map((entry, index) => (
              <Cell key={entry.speaker} fill={SERIES[index % SERIES.length]} />
            ))}
            <LabelList
              dataKey="share"
              position="right"
              className="fill-foreground text-2xs"
            />
          </Bar>
        </BarChart>
      </ChartContainer>
    </ChartCard>
  )
}

export function PaceChart({
  series,
}: {
  series: { minute: number; wpm: number }[]
}) {
  const { t } = useTranslation()
  const config = {
    wpm: { label: t("charts.wpmAxis"), color: "var(--chart-3)" },
  } satisfies ChartConfig

  return (
    <ChartCard title={t("charts.pace")} hint={t("charts.paceHint")}>
      {series.length === 0 ? (
        <EmptyChart />
      ) : (
        <ChartContainer config={config} className="aspect-auto h-56 w-full">
          <LineChart data={series} margin={{ left: 8, right: 12, top: 8 }}>
            <CartesianGrid vertical={false} />
            <XAxis
              dataKey="minute"
              tickFormatter={(value: number) => `${value + 1}`}
              tickLine={false}
              axisLine={false}
            />
            <YAxis width={32} tickLine={false} axisLine={false} />
            <ChartTooltip content={<ChartTooltipContent indicator="line" />} />
            <Line
              dataKey="wpm"
              type="monotone"
              stroke="var(--color-wpm)"
              strokeWidth={2}
              dot={series.length < 30}
            />
          </LineChart>
        </ChartContainer>
      )}
    </ChartCard>
  )
}

export function WordsChart({
  words,
}: {
  words: { word: string; count: number }[]
}) {
  const { t } = useTranslation()
  const config = {
    count: { label: t("charts.wordsAxis"), color: "var(--chart-2)" },
  } satisfies ChartConfig

  return (
    <ChartCard title={t("charts.words")} hint={t("charts.wordsHint")}>
      {words.length === 0 ? (
        <EmptyChart />
      ) : (
        <ChartContainer config={config} className="aspect-auto h-64 w-full">
          <BarChart
            data={words}
            layout="vertical"
            margin={{ left: 8, right: 24 }}
          >
            <CartesianGrid horizontal={false} />
            <XAxis type="number" hide />
            <YAxis
              type="category"
              dataKey="word"
              width={104}
              tickLine={false}
              axisLine={false}
            />
            <ChartTooltip content={<ChartTooltipContent />} />
            <Bar
              dataKey="count"
              fill="var(--color-count)"
              radius={4}
              barSize={16}
            />
          </BarChart>
        </ChartContainer>
      )}
    </ChartCard>
  )
}

export function TimelineStrip({
  segments,
  durationMs,
  audioSrc,
  onSelect,
}: {
  segments: TranscriptSegment[]
  durationMs: number
  audioSrc?: string | null
  onSelect: (index: number) => void
}) {
  const { t } = useTranslation()
  const waveform = useWaveformData(audioSrc ?? null)
  const speakers = [...new Set(segments.map((segment) => segment.speaker))]
  const total = Math.max(durationMs, segments.at(-1)?.endMs ?? 0, 1)

  return (
    <ChartCard title={t("charts.timeline")} hint={t("charts.timelineHint")}>
      {segments.length === 0 ? (
        <EmptyChart />
      ) : (
        <div className="space-y-2">
          {speakers.map((speaker, lane) => (
            <div key={speaker} className="flex items-center gap-2">
              <span className="w-20 shrink-0 truncate text-2xs text-muted-foreground">
                {speaker}
              </span>
              <Waveform
                aria-label={speaker}
                className="h-7 min-w-0 flex-1"
                duration={total / 1000}
                interactive={false}
                loading={waveform.status === "loading"}
                peaks={waveform.peaks}
              >
                <WaveformCanvas />
                {segments
                  .filter((segment) => segment.speaker === speaker)
                  .map((segment) => (
                    <WaveformRegion
                      key={segment.index}
                      start={segment.startMs / 1000}
                      end={Math.max(
                        segment.endMs / 1000,
                        segment.startMs / 1000 + 0.1
                      )}
                      draggable={false}
                      resizable={false}
                      role="button"
                      tabIndex={0}
                      aria-label={segment.text}
                      title={`${segment.startMs}-${segment.endMs}: ${segment.text}`}
                      onClick={() => onSelect(segment.index)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault()
                          onSelect(segment.index)
                        }
                      }}
                      className="bg-(--speaker) opacity-80 ring-0 hover:opacity-100 focus-visible:opacity-100"
                      style={
                        {
                          "--speaker": SERIES[lane % SERIES.length],
                        } as CSSProperties
                      }
                    />
                  ))}
              </Waveform>
            </div>
          ))}
          <div className="flex justify-between pl-22 text-2xs text-muted-foreground">
            <span>0</span>
            <span>{Math.round(total / 60_000)} min</span>
          </div>
        </div>
      )}
    </ChartCard>
  )
}

export function ChartGrid({
  slices,
  segments,
  durationMs,
  pace,
  words,
  audioSrc,
  onSelect,
}: {
  slices: TalkSlice[]
  segments: TranscriptSegment[]
  durationMs: number
  pace: { minute: number; wpm: number }[]
  words: { word: string; count: number }[]
  audioSrc?: string | null
  onSelect: (index: number) => void
}) {
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <TalkTimeChart slices={slices} />
      <PaceChart series={pace} />
      <div className="lg:col-span-2">
        <TimelineStrip
          segments={segments}
          durationMs={durationMs}
          audioSrc={audioSrc}
          onSelect={onSelect}
        />
      </div>
      <div className="lg:col-span-2">
        <WordsChart words={words} />
      </div>
    </div>
  )
}
