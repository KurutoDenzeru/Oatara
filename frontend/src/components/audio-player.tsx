import { useEffect, useRef, useState } from "react"
import { Download, Pause, Play } from "lucide-react"
import { useTranslation } from "react-i18next"

import {
  AudioPlayer as PlayerRoot,
  AudioPlayerPlay,
  AudioPlayerRate,
  AudioPlayerTime,
  AudioPlayerVolume,
} from "@/components/ui/audio-player"
import {
  Waveform,
  WaveformCanvas,
  WaveformCursor,
} from "@/components/ui/waveform"
import { useAudioPlayer } from "@/hooks/use-audio-player"
import { useFrameSource } from "@/hooks/use-frame-source"
import { useWaveformData } from "@/hooks/use-waveform-data"
import { api } from "@/lib/api"
import { formatTimestamp } from "@/lib/format"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"

/**
 * Replay the meeting recording. Granola deletes audio, so this stays a stated
 * advantage: a wrong transcript can be checked against the source.
 */
export function AudioPlayer({
  meetingId,
  seekMs,
  seekKey,
  onTimeMs,
  onPlayingChange,
}: {
  meetingId: string
  /** Jump target in milliseconds. Changes when `seekKey` changes. */
  seekMs: number
  seekKey: number
  /** Playback head in milliseconds, reported as it moves. */
  onTimeMs?: (ms: number) => void
  /** Playback flag, true while audio plays. */
  onPlayingChange?: (playing: boolean) => void
}) {
  const { t } = useTranslation()
  const [path, setPath] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [downloading, setDownloading] = useState(false)
  const downloadAudio = async () => {
    setDownloading(true)
    try {
      const saved = await api.exportMeetingAudio(meetingId)
      if (saved) {
        toast.success(t("meeting.audioSaved"), { description: saved })
      }
    } catch (failure) {
      toast.error(String(failure))
    } finally {
      setDownloading(false)
    }
  }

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

  const src = path ? path : undefined
  const player = useAudioPlayer({
    src,
    onError: () => setError(t("meeting.audioBlocked")),
  })

  useEffect(() => {
    if (!player.playing) {
      onTimeMs?.(Math.round(player.currentTime * 1000))
    }
  }, [player.currentTime, player.playing, onTimeMs])
  // The media element fires timeupdate about four times a second. Follow the
  // frame clock while playing so the transcript stays with the audible head.
  useFrameSource(
    player.time,
    (seconds) => onTimeMs?.(Math.round(seconds * 1000)),
    { enabled: player.playing }
  )

  useEffect(() => {
    onPlayingChange?.(player.playing)
  }, [player.playing, onPlayingChange])
  const playerRef = useRef(player)
  useEffect(() => {
    playerRef.current = player
  })
  const seekInitialized = useRef(false)
  const waveform = useWaveformData(src ?? null)

  useEffect(() => {
    if (!seekInitialized.current) {
      seekInitialized.current = true
      return
    }
    playerRef.current.seek(seekMs / 1000)
    void playerRef.current.play().catch(() => {})
  }, [seekKey, seekMs])

  if (error) {
    return <p className="text-xs text-destructive">{error}</p>
  }
  if (!path) {
    return null
  }

  const format = (seconds: number) => formatTimestamp(seconds * 1000)

  return (
    <PlayerRoot
      player={player}
      className="flex items-center gap-3 rounded-lg border border-border/70 bg-card/40 px-3 py-2"
    >
      <AudioPlayerPlay
        aria-label={player.playing ? t("meeting.pause") : t("meeting.play")}
        className="shrink-0"
      >
        {({ playing }) =>
          playing ? (
            <Pause className="size-3.5" strokeWidth={2} />
          ) : (
            <Play className="size-3.5" strokeWidth={2} />
          )
        }
      </AudioPlayerPlay>
      <AudioPlayerTime format={format} />
      <Waveform
        aria-label={t("meeting.seek")}
        className="h-10 min-w-0 flex-1"
        duration={player.duration || waveform.duration}
        loading={waveform.status === "loading"}
        onSeekCommitted={(next) => player.seek(next)}
        peaks={waveform.peaks}
        time={player.time}
      >
        <WaveformCanvas />
        <WaveformCursor />
      </Waveform>
      <AudioPlayerTime type="duration" format={format} />
      <AudioPlayerRate />
      <AudioPlayerVolume />
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="shrink-0 text-muted-foreground"
            aria-label={t("meeting.audioDownload")}
            disabled={downloading}
            onClick={() => void downloadAudio()}
          >
            <Download className="size-3.5" strokeWidth={1.75} />
          </Button>
        </TooltipTrigger>
        <TooltipContent>{t("meeting.audioDownload")}</TooltipContent>
      </Tooltip>
    </PlayerRoot>
  )
}
