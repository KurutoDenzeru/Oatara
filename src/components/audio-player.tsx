import { useEffect, useRef, useState } from "react"
import { convertFileSrc } from "@tauri-apps/api/core"
import { Pause, Play } from "lucide-react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { api } from "@/lib/api"
import {
  Waveform,
  WaveformCanvas,
  WaveformCursor,
} from "@/components/ui/waveform"
import { useWaveformData } from "@/hooks/use-waveform-data"
import { formatTimestamp } from "@/lib/format"

/**
 * Replay the meeting recording. Granola deletes audio, so this stays a stated
 * advantage: a wrong transcript can be checked against the source.
 */
export function AudioPlayer({
  meetingId,
  seekMs,
  seekKey,
}: {
  meetingId: string
  /** Jump target in milliseconds. Changes when `seekKey` changes. */
  seekMs: number
  seekKey: number
}) {
  const { t } = useTranslation()
  const [path, setPath] = useState<string | null>(null)
  const [playing, setPlaying] = useState(false)
  const [position, setPosition] = useState(0)
  const [duration, setDuration] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const audio = useRef<HTMLAudioElement>(null)

  useEffect(() => {
    let alive = true
    api
      .meetingAudio(meetingId)
      .then((found) => {
        if (alive) {
          setPath(found)
        }
      })
      .catch((failure) => {
        if (alive) {
          setError(String(failure))
        }
      })
    return () => {
      alive = false
    }
  }, [meetingId])

  useEffect(() => {
    const element = audio.current
    if (!element || seekKey === 0) {
      return
    }
    element.currentTime = seekMs / 1000
    void element.play().catch(() => {})
  }, [seekKey, seekMs])

  const waveform = useWaveformData(path ? convertFileSrc(path) : null)

  if (error) {
    return <p className="text-xs text-destructive">{error}</p>
  }
  if (!path) {
    return null
  }

  const toggle = () => {
    const element = audio.current
    if (!element) {
      return
    }
    if (element.paused) {
      // jsdom returns undefined from play(); a browser returns a promise.
      const attempt = element.play() as Promise<void> | undefined
      void attempt?.catch(() => setError(t("meeting.audioBlocked")))
    } else {
      element.pause()
    }
  }

  return (
    <div className="flex items-center gap-3 rounded-lg border border-border/70 bg-card/40 px-3 py-2">
      <Button
        size="icon-sm"
        variant="ghost"
        onClick={toggle}
        aria-label={playing ? t("meeting.pause") : t("meeting.play")}
      >
        {playing ? (
          <Pause className="size-3.5" strokeWidth={2} />
        ) : (
          <Play className="size-3.5" strokeWidth={2} />
        )}
      </Button>
      <span className="font-mono text-2xs text-muted-foreground tabular-nums">
        {formatTimestamp(position * 1000)}
      </span>
      <Waveform
        aria-label={t("meeting.seek")}
        className="h-10 min-w-0 flex-1"
        currentTime={position}
        duration={duration || waveform.duration}
        loading={waveform.status === "loading"}
        onSeek={(next) => setPosition(next)}
        onSeekCommitted={(next) => {
          setPosition(next)
          if (audio.current) {
            audio.current.currentTime = next
          }
        }}
        peaks={waveform.peaks}
      >
        <WaveformCanvas />
        <WaveformCursor />
      </Waveform>
      <span className="font-mono text-2xs text-muted-foreground tabular-nums">
        {formatTimestamp(duration * 1000)}
      </span>
      <audio
        ref={audio}
        src={convertFileSrc(path)}
        preload="metadata"
        onLoadedMetadata={(event) =>
          setDuration(event.currentTarget.duration || 0)
        }
        onTimeUpdate={(event) => setPosition(event.currentTarget.currentTime)}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
        onError={() => setError(t("meeting.audioBlocked"))}
      />
    </div>
  )
}
