import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react"
import {
  ArrowLeft,
  Check,
  ChevronDown,
  Download,
  FileText,
  Mail,
  Loader2,
  MoreHorizontal,
  Pencil,
  Quote,
  RefreshCw,
  Search,
  Sparkles,
  Square,
  Trash2,
  Users,
  Wand2,
} from "lucide-react"
import { useTranslation } from "react-i18next"

import { ActionFlow } from "@/components/action-flow"
import { AudioPlayer } from "@/components/audio-player"
import { MeetingAppMark } from "@/components/brand-icon"
import { NoteBody } from "@/components/note-body"
import { ShareMenu } from "@/components/share-menu"
import { MetaDot, Section } from "@/components/page-header"
import { StatusBadge } from "@/components/status-badge"
import { RichNoteEditor } from "@/components/rich-note-editor"
import { TranscriptView } from "@/components/transcript-view"
import { StreamedText } from "@/components/ui/streamed-text"
import { formatDate, formatLongDuration, formatTimestamp } from "@/lib/format"
import {
  bestSourceForParagraph,
  splitParagraphs,
  type SourceSegment,
} from "@/lib/provenance"
import { favoriteFirst, suggestRecipeId } from "@/lib/suggest-recipe"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Badge } from "@/components/ui/badge"
import { ButtonGroup } from "@/components/ui/button-group"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { Skeleton } from "@/components/ui/skeleton"
import { Combobox } from "@/components/ui/combobox"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Kbd, KbdGroup } from "@/components/ui/kbd"
import { Progress } from "@/components/ui/progress"
import { Trace, TraceIcon, TraceLine, TraceTitle } from "@/components/ui/trace"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { useHotkeys } from "@/hooks/use-hotkeys"
import { useQuery } from "@/hooks/use-query"
import { toast } from "sonner"

import { api, events } from "@/lib/api"
import { toastSuccessDelayed } from "@/lib/toast-delay"
import { cn } from "@/lib/utils"
import type {
  Folder,
  Family,
  Language,
  RecordingStatus,
  TranscriptionProgress,
} from "@/lib/types"
import { LiveWaveform } from "@/components/ui/live-waveform"
import { createFrameEmitter } from "@/lib/audio/frame-source"
import type { VisualFrame } from "@/lib/audio/types"
import { levelHistory, pushLevel } from "@/lib/level-history"

function Tip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

interface MeetingViewProps {
  recordingStatus?: RecordingStatus | null
  meetingId: string
  languages: Language[]
  onBack: () => void
  onStopRecording?: () => void
}

function EnhancedSources({
  source,
  segments,
  onJump,
}: {
  source: string
  segments: SourceSegment[]
  onJump: (index: number) => void
}) {
  const { t } = useTranslation()
  const blocks = splitParagraphs(source)
  return (
    <div>
      {blocks.map((block, i) => {
        const seg = block.startsWith("#")
          ? null
          : bestSourceForParagraph(block, segments)
        return (
          <div key={i} className="group relative">
            <NoteBody source={block} />
            {seg ? (
              <button
                type="button"
                onClick={() => onJump(seg.index)}
                className="absolute top-0 right-0 rounded-full border border-border bg-background px-2 py-0.5 text-[11px] text-muted-foreground opacity-0 shadow-sm transition-opacity group-hover:opacity-100 focus:opacity-100"
              >
                {t("meeting.summarySource", {
                  time: formatTimestamp(seg.startMs),
                })}
              </button>
            ) : null}
          </div>
        )
      })}
    </div>
  )
}

export function MeetingView({
  meetingId,
  languages,
  onBack,
  onStopRecording,
  recordingStatus,
}: MeetingViewProps) {
  const processingToast = useRef(false)
  const { t, i18n } = useTranslation()
  const meeting = useQuery(() => api.getMeeting(meetingId), [meetingId])
  const [selected, setSelected] = useState(0)
  const [playMs, setPlayMs] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [transcriptQuery, setTranscriptQuery] = useState("")
  const transcriptSearch = useRef<HTMLInputElement>(null)
  const [language, setLanguage] = useState<string | null>(null)
  const [pending, setPending] = useState<
    "transcribe" | "summarize" | "enhance" | "export" | null
  >(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [exported, setExported] = useState<string | null>(null)
  const [progress, setProgress] = useState<TranscriptionProgress | null>(null)
  const [recovering, setRecovering] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [speakersOpen, setSpeakersOpen] = useState(false)
  const [emailOpen, setEmailOpen] = useState(false)
  const [emailText, setEmailText] = useState("")
  const [emailBusy, setEmailBusy] = useState(false)
  const openEmailDraft = useCallback(async () => {
    setEmailOpen(true)
    setEmailBusy(true)
    try {
      setEmailText(await api.draftEmail(meetingId))
    } catch (error) {
      setEmailOpen(false)
      toast.error(t("meeting.draftEmailFailed"), {
        description: String(error),
      })
    } finally {
      setEmailBusy(false)
    }
  }, [meetingId, t])
  const headerRef = useRef<HTMLElement>(null)
  const [stuck, setStuck] = useState(false)
  const [variant, setVariant] = useState<"default" | "enhanced" | "transcript">(
    "default"
  )
  const tabRef = useRef(variant)
  const [liveEnhanced, setLiveEnhanced] = useState("")
  const liveEnhancedMeeting = useRef<string | null>(null)
  const [reviseText, setReviseText] = useState("")
  const [lastRecipeId, setLastRecipeId] = useState<string | undefined>(
    undefined
  )
  const [revising, setRevising] = useState(false)
  const [summaryReviseText, setSummaryReviseText] = useState("")
  const [lastEdit, setLastEdit] = useState<{
    kind: "summary" | "enhanced" | "notes"
    previous: string
    next: string
    undone: boolean
  } | null>(null)
  const [passageEdit, setPassageEdit] = useState<{
    kind: "summary" | "enhanced" | "notes"
    text: string
  } | null>(null)
  const [passageInstruction, setPassageInstruction] = useState("")
  const jumpToSegment = useCallback((index: number) => {
    setSelected(index)
    setVariant("transcript")
    requestAnimationFrame(() => {
      document
        .getElementById("meeting-pane")
        ?.scrollIntoView?.({ behavior: "smooth", block: "start" })
    })
  }, [])

  useEffect(() => {
    tabRef.current = variant
  }, [variant])
  useEffect(() => {
    const live =
      meeting.data?.status === "recording" ||
      meeting.data?.status === "transcribing"
    if (live && tabRef.current === "default") {
      setVariant("transcript")
      tabRef.current = "transcript"
    }
  }, [meeting.data?.status])
  const [notesDraft, setNotesDraft] = useState<string | null>(null)
  const [notesSaved, setNotesSaved] = useState(false)
  const notesTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined
  )
  // Leaving the page must not drop the last keystrokes: the debounce is the
  // only save path, so a pending edit is written before unmount.
  const pendingNotes = useRef<{ id: string; text: string } | null>(null)
  useEffect(
    () => () => {
      clearTimeout(notesTimer.current)
      const pending = pendingNotes.current
      if (pending) {
        void api.setMeetingNotes(pending.id, pending.text).catch(() => {})
      }
    },
    []
  )
  const folders = useQuery(api.folders, [meetingId])
  const models = useQuery(api.models, [])
  const recipes = useQuery(api.recipes, [])
  const sortedRecipes = useMemo(
    () => favoriteFirst(recipes.data ?? []),
    [recipes.data]
  )

  useEffect(() => {
    const unlisten = events.transcriptionProgress((payload) => {
      if (payload.meetingId === meetingId) {
        setProgress(payload)
        if (processingToast.current) {
          toast.loading(
            t("meeting.transcribing", {
              done: payload.done,
              total: payload.total,
            }),
            {
              id: "ai-notes-processing",
              duration: Infinity,
              icon: <Loader2 className="size-4 animate-spin" />,
            }
          )
        }
      }
    })
    return () => {
      void unlisten.then((stop) => stop())
    }
  }, [meetingId])

  useEffect(() => {
    const node = headerRef.current
    if (!node) {
      return
    }
    const observer = new IntersectionObserver(
      ([entry]) =>
        setStuck(!entry.isIntersecting && entry.boundingClientRect.top < 0),
      { rootMargin: "-1px 0px 0px 0px", threshold: 0 }
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  const { setData: setMeetingData, reload: reloadMeeting } = meeting
  // The pass can outlive this mount (auto-run). Reload when it settles.
  useEffect(() => {
    const unlisten = events.transcriptionDone((payload) => {
      if (payload.meetingId === meetingId) {
        reloadMeeting()
      }
    })
    return () => {
      void unlisten.then((stop) => stop())
    }
  }, [meetingId, reloadMeeting])

  // The note and its Enhanced variant land after the transcript.
  useEffect(() => {
    const unlisten = events.summaryDone((payload) => {
      if (payload.meetingId === meetingId) {
        reloadMeeting()
      }
    })
    return () => {
      void unlisten.then((stop) => stop())
    }
  }, [meetingId, reloadMeeting])

  const detail = meeting.data
  const suggestedId = detail
    ? suggestRecipeId(detail.title, recipes.data ?? [])
    : null
  const suggestedRecipe = suggestedId
    ? (recipes.data ?? []).find((recipe) => recipe.id === suggestedId)
    : undefined
  const runRevise = useCallback(
    async (
      kind: "summary" | "enhanced" | "notes",
      instruction: string,
      passage: string = ""
    ) => {
      if (!detail) {
        return
      }
      const previous =
        kind === "summary"
          ? (detail.summary ?? "")
          : kind === "enhanced"
            ? (detail.enhancedSummary ?? "")
            : (notesDraft ?? detail.userNotes)
      if (!previous.trim()) {
        toast.error(t("meeting.reviseFailed"))
        return
      }
      setRevising(true)
      if (kind === "enhanced") {
        setVariant("enhanced")
        liveEnhancedMeeting.current = meetingId
        setLiveEnhanced("")
      }
      try {
        const updated =
          kind === "enhanced"
            ? await api.reviseEnhanced(meetingId, instruction, passage)
            : kind === "summary"
              ? await api.reviseSummary(meetingId, instruction, passage)
              : await api.reviseNotes(meetingId, instruction, passage)
        const next =
          kind === "enhanced"
            ? (updated.enhancedSummary ?? "")
            : kind === "summary"
              ? (updated.summary ?? "")
              : updated.userNotes
        setMeetingData(updated)
        setLastEdit({ kind, previous, next, undone: false })
        if (kind === "notes") {
          setNotesDraft(null)
        }
        toast.success(t("meeting.notesWritten"))
      } catch (err) {
        toast.error(t("meeting.reviseFailed"), {
          description: String(err),
        })
      } finally {
        setRevising(false)
        if (kind === "enhanced") {
          setLiveEnhanced("")
        }
      }
    },
    [detail, meetingId, notesDraft, t]
  )
  const applyLastEdit = useCallback(
    async (direction: "undo" | "redo") => {
      if (!lastEdit) {
        return
      }
      const value = direction === "undo" ? lastEdit.previous : lastEdit.next
      const { kind } = lastEdit
      try {
        if (kind === "summary") {
          await api.setMeetingSummary(meetingId, value)
        } else if (kind === "enhanced") {
          await api.setEnhancedSummary(meetingId, value)
        } else {
          await api.setMeetingNotes(meetingId, value)
          setNotesDraft(null)
        }
        setLastEdit({ ...lastEdit, undone: direction === "undo" })
        reloadMeeting()
      } catch (err) {
        toast.error(t("meeting.reviseFailed"), {
          description: String(err),
        })
      }
    },
    [lastEdit, meetingId, reloadMeeting, t]
  )
  const capturePassage = (kind: "summary" | "enhanced" | "notes") => () => {
    const text = window.getSelection()?.toString().trim() ?? ""
    if (text.length >= 8) {
      setPassageEdit({ kind, text })
    }
  }

  const [enhancedSeenFor, setEnhancedSeenFor] = useState<string | null>(null)
  if (detail?.enhancedSummary && enhancedSeenFor !== meetingId) {
    setEnhancedSeenFor(meetingId)
    setVariant("enhanced")
    setLiveEnhanced("")
  }

  useEffect(() => {
    const status = detail?.status
    if (status === "transcribing" || status === "summarizing") {
      processingToast.current = true
      toast.loading(
        status === "transcribing"
          ? t("meeting.transcribingNotes")
          : t("meeting.notesWriting"),
        {
          id: "ai-notes-processing",
          duration: Infinity,
          icon: <Loader2 className="size-4 animate-spin" />,
        }
      )
    } else if (processingToast.current) {
      processingToast.current = false
      toast.dismiss("ai-notes-processing")
    }
  }, [detail?.status, meetingId, t])

  useEffect(
    () => () => {
      if (processingToast.current) {
        toast.dismiss("ai-notes-processing")
      }
    },
    [meetingId]
  )
  useEffect(() => {
    const unlisten = events.summaryDelta((payload) => {
      if (payload.meetingId === meetingId && payload.kind === "enhanced") {
        if (liveEnhancedMeeting.current !== meetingId) {
          liveEnhancedMeeting.current = meetingId
          setLiveEnhanced(payload.text)
        } else {
          setLiveEnhanced((current) => current + payload.text)
        }
        setVariant("enhanced")
      }
    })
    return () => {
      void unlisten.then((stop) => stop())
    }
  }, [meetingId])
  // One list drives both the count and the Enter cycle.
  const matchIndexes = useMemo(() => {
    const needle = transcriptQuery.trim().toLowerCase()
    if (!needle || !meeting.data) {
      return []
    }
    return meeting.data.segments
      .filter((segment) => segment.text.toLowerCase().includes(needle))
      .map((segment) => segment.index)
  }, [meeting.data, transcriptQuery])

  const stepMatch = (direction: 1 | -1) => {
    if (matchIndexes.length === 0) {
      return
    }
    const at = matchIndexes.indexOf(selected)
    const next =
      at < 0
        ? direction === 1
          ? 0
          : matchIndexes.length - 1
        : (at + direction + matchIndexes.length) % matchIndexes.length
    setSelected(matchIndexes[next])
  }
  const segmentCount = detail?.segments.length ?? 0

  // Speaker names live on the meeting, not on every row. Map them once and let
  // the transcript, charts, flow, and item badges share the result.
  const display = useMemo(() => {
    if (!detail) {
      return { segments: [], items: [] }
    }
    const name = (label: string) => detail.speakers[label]?.trim() || label
    return {
      segments: detail.segments.map((segment) => ({
        ...segment,
        speaker: name(segment.speaker),
      })),
      items: detail.items.map((item) => ({
        ...item,
        owner: item.owner ? name(item.owner) : null,
      })),
    }
  }, [detail])

  const installedFamilies = (models.data ?? []).filter(
    (model) => model.installed
  )

  const run = useCallback(
    async (
      kind: "transcribe" | "summarize" | "enhance",
      recipeId?: string,
      family?: Family | null
    ) => {
      setPending(kind)
      if (recipeId) {
        setLastRecipeId(recipeId)
      }
      setActionError(null)
      if (kind === "enhance") {
        setVariant("enhanced")
        liveEnhancedMeeting.current = meetingId
        setLiveEnhanced("")
      }
      setProgress(null)
      processingToast.current = true
      const toastId = "ai-notes-processing"
      toast.loading(
        kind === "transcribe"
          ? t("meeting.transcribingNotes")
          : t("meeting.notesWriting"),
        {
          id: toastId,
          duration: Infinity,
          icon: <Loader2 className="size-4 animate-spin" />,
        }
      )
      try {
        const updated =
          kind === "transcribe"
            ? await api.transcribe(
                meetingId,
                language ?? undefined,
                family ?? null
              )
            : kind === "enhance"
              ? await api.enhanceNotes(meetingId, recipeId)
              : await api.summarize(meetingId, recipeId)
        setMeetingData(updated)
        processingToast.current = false
        toast.success(t("meeting.notesWritten"), { id: toastId })
      } catch (error) {
        toast.dismiss(toastId)
        setActionError(String(error))
      } finally {
        setPending(null)
      }
    },
    [setMeetingData, meetingId, language, t]
  )

  const moveToFolder = useCallback(
    async (value: string) => {
      try {
        setMeetingData(
          await api.setMeetingFolder(meetingId, value === "none" ? null : value)
        )
      } catch (error) {
        setActionError(String(error))
      }
    },
    [meetingId, setMeetingData]
  )

  const recoverAudio = useCallback(async () => {
    setRecovering(true)
    setActionError(null)
    try {
      setMeetingData(await api.recoverMeeting(meetingId))
    } catch (error) {
      setActionError(String(error))
    } finally {
      setRecovering(false)
    }
  }, [meetingId, setMeetingData])

  const toggleItem = useCallback(
    async (itemId: number, done: boolean) => {
      setActionError(null)
      try {
        setMeetingData(await api.setItemDone(meetingId, itemId, done))
      } catch (error) {
        setActionError(String(error))
      }
    },
    [meetingId, setMeetingData]
  )

  const exportMarkdown = useCallback(async () => {
    setPending("export")
    setActionError(null)
    try {
      setExported(await api.exportMeeting(meetingId))
    } catch (error) {
      setActionError(String(error))
    } finally {
      setPending(null)
    }
  }, [meetingId])

  const saveSpeakers = useCallback(
    async (speakers: Record<string, string>) => {
      try {
        setMeetingData(await api.setSpeakers(meetingId, speakers))
        setSpeakersOpen(false)
      } catch (error) {
        setActionError(String(error))
      }
    },
    [meetingId, setMeetingData]
  )

  const removeMeeting = useCallback(async () => {
    try {
      await api.deleteMeeting(meetingId)
      onBack()
    } catch (error) {
      setActionError(String(error))
    }
  }, [meetingId, onBack])

  useHotkeys(
    [
      {
        combo: "j",
        run: () =>
          setSelected((current) => Math.min(segmentCount - 1, current + 1)),
      },
      {
        combo: "k",
        run: () => setSelected((current) => Math.max(0, current - 1)),
      },
      {
        combo: "mod+f",
        allowInInput: true,
        run: () => transcriptSearch.current?.focus(),
      },
    ],
    segmentCount > 0
  )

  const micVisual = useMemo(() => createFrameEmitter<VisualFrame>(), [])
  const systemVisual = useMemo(() => createFrameEmitter<VisualFrame>(), [])
  const micHistory = useRef(levelHistory())
  const systemHistory = useRef(levelHistory())
  useEffect(() => {
    if (!recordingStatus?.active) {
      return
    }
    pushLevel(micHistory.current, recordingStatus.micLevel, micVisual, 800)
    pushLevel(
      systemHistory.current,
      recordingStatus.systemLevel,
      systemVisual,
      800
    )
  }, [recordingStatus, micVisual, systemVisual])
  const shownErrorRef = useRef<string | null>(null)
  useEffect(() => {
    const message = actionError ?? detail?.error ?? null
    const audioMissing =
      !message &&
      detail &&
      !detail.audioPresent &&
      !detail.canRecover &&
      detail.segments.length === 0 &&
      detail.status !== "recording"
        ? t("meeting.audioMissing")
        : null
    const shown = message ?? audioMissing
    if (shown && shownErrorRef.current !== shown) {
      shownErrorRef.current = shown
      toast.error(message ? t("status.failed") : shown, {
        id: `meeting-error-${meetingId}`,
        description: message ?? undefined,
        duration: Infinity,
      })
    }
  }, [actionError, detail, meetingId, t])
  if (meeting.error) {
    return (
      <div className="mx-auto w-full max-w-3xl p-6">
        <Alert variant="destructive">
          <AlertTitle>{t("status.failed")}</AlertTitle>
          <AlertDescription>{meeting.error}</AlertDescription>
        </Alert>
      </div>
    )
  }

  if (!detail) {
    return (
      <div className="p-6 text-sm text-muted-foreground">
        {t("common.loading")}…
      </div>
    )
  }

  const actions = display.items.filter((item) => item.kind === "action")
  const decisions = display.items.filter((item) => item.kind === "decision")
  const busy = pending === "transcribe" || pending === "summarize"
  const transcribing = detail.status === "transcribing"
  const summarizing = detail.status === "summarizing"
  const activeIndex = display.segments.reduce(
    (found, segment, index) => (segment.startMs <= playMs ? index : found),
    -1
  )
  const transcriberPercent =
    progress && progress.total > 0
      ? Math.round((progress.done / progress.total) * 100)
      : 0

  const detailLive =
    detail.status === "recording" || detail.status === "transcribing"
  const elapsedMs = recordingStatus?.elapsedMs ?? 0
  const transcriptPanel = (
    <section id="meeting-pane">
      <div className="flex items-center justify-between gap-3 border-b border-border/70 pb-2">
        <p className="flex items-center gap-2 text-sm font-medium">
          {t("meeting.transcript")}
          {detail.segments.length > 0 ? (
            <Badge variant="outline" className="text-2xs tabular-nums">
              {detail.segments.length}
            </Badge>
          ) : null}
        </p>
        <Tip label={t("meeting.speakers")}>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setSpeakersOpen(true)}
          >
            <Users className="size-3.5" strokeWidth={1.75} />
            {t("meeting.speakers")}
          </Button>
        </Tip>
      </div>
      {detail.segments.length > 0 ? (
        <>
          <div className="mt-3 flex items-center gap-2">
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute start-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                ref={transcriptSearch}
                value={transcriptQuery}
                onChange={(event) => setTranscriptQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault()
                    stepMatch(event.shiftKey ? -1 : 1)
                  }
                }}
                placeholder={t("meeting.searchTranscript")}
                aria-label={t("meeting.searchTranscript")}
                className="h-8 ps-8 text-xs"
              />
            </div>
            {transcriptQuery.trim() ? (
              <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">
                {t("meeting.matches", {
                  count: matchIndexes.length,
                })}
              </span>
            ) : null}
          </div>
          <p className="mt-2 flex items-center gap-1.5 text-2xs text-muted-foreground">
            <KbdGroup>
              <Kbd>J</Kbd>
              <Kbd>K</Kbd>
            </KbdGroup>
            {t("meeting.transcriptHint")}
          </p>
          <div className="mt-3 max-h-[min(640px,calc(100svh-300px))] overflow-y-auto pe-1">
            <TranscriptView
              segments={display.segments}
              selected={selected}
              activeIndex={
                playing && activeIndex >= 0
                  ? activeIndex
                  : playMs > 0 && activeIndex >= 0
                    ? activeIndex
                    : selected
              }
              onSelect={setSelected}
              query={transcriptQuery}
            />
          </div>
        </>
      ) : (
        <div className="mt-4 space-y-3" aria-busy={detailLive}>
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="flex gap-3">
              <Skeleton className="h-3 w-8 shrink-0" />
              <div className="flex-1 space-y-1.5">
                <Skeleton className="h-3 w-20" />
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-4 w-2/3" />
              </div>
            </div>
          ))}
          <p className="text-2xs text-muted-foreground">
            {detailLive
              ? t("meeting.transcriptListening")
              : t("meeting.transcriptEmpty")}
          </p>
        </div>
      )}
    </section>
  )

  return (
    <div className="animate-rise mx-auto flex w-full max-w-6xl flex-col gap-6 px-6 py-8">
      <header
        ref={headerRef}
        data-stuck={stuck}
        className="sticky top-0 z-20 -mx-6 space-y-3 border-b border-transparent bg-background/95 px-6 py-3 transition-[border-color,box-shadow-xs] data-[stuck=true]:border-border/70 data-[stuck=true]:shadow-xs"
      >
        <Button
          variant="ghost"
          size="sm"
          onClick={onBack}
          className="-ms-2 h-7"
        >
          <ArrowLeft className="size-3.5 rtl:-scale-x-100" strokeWidth={1.75} />
          {t("meeting.back")}
        </Button>

        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 space-y-1.5">
            <EditableTitle
              value={detail.title}
              onSave={async (title) => {
                setMeetingData(await api.renameMeeting(meetingId, title))
              }}
            />
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              {detail.app ? (
                <>
                  <span className="flex items-center gap-1.5">
                    <MeetingAppMark app={detail.app} className="size-3.5" />
                    {detail.app}
                  </span>
                  <MetaDot />
                </>
              ) : null}
              <span>{formatDate(detail.startedAt, i18n.language)}</span>
              <MetaDot />
              <span className="font-mono tabular-nums">
                {formatLongDuration(detail.durationMs)}
              </span>
              <MetaDot />
              <Combobox
                value={language ?? detail.language}
                onChange={setLanguage}
                aria-label={t("meeting.transcriptionLanguage")}
                className="h-8 w-auto max-w-40 justify-start gap-1 border-0 bg-transparent px-2.5 text-sm text-muted-foreground hover:bg-accent/50"
                options={[
                  { value: "auto", label: t("meeting.languageAuto") },
                  ...languages.map((entry) => ({
                    value: entry.code,
                    label: entry.label,
                  })),
                ]}
              />
              <MetaDot />
              <Combobox
                value={detail.folderId ?? "none"}
                onChange={(value) => void moveToFolder(value)}
                aria-label={t("folders.title")}
                className="h-8 w-auto max-w-40 justify-start gap-1 border-0 bg-transparent px-2.5 text-sm text-muted-foreground hover:bg-accent/50"
                options={[
                  { value: "none", label: t("folders.none") },
                  ...tagOptions(folders.data ?? []),
                ]}
              />
              {detail.status !== "transcribing" &&
              detail.status !== "summarizing" ? (
                <StatusBadge status={detail.status} />
              ) : null}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {detail.segments.length === 0 ? (
              <ButtonGroup>
                <Button
                  size="sm"
                  disabled={busy || pending === "export" || transcribing}
                  onClick={() => void run("transcribe")}
                >
                  <Wand2 className="size-3.5" strokeWidth={1.75} />
                  {pending === "transcribe"
                    ? progress
                      ? t("meeting.transcribing", {
                          done: progress.done,
                          total: progress.total,
                        })
                      : t("common.loading")
                    : t("meeting.transcribe")}
                </Button>
                <DropdownMenu>
                  <Tip label={t("meeting.transcribeModel")}>
                    <DropdownMenuTrigger asChild>
                      <Button
                        size="sm"
                        className="px-1.5"
                        disabled={busy || pending === "export" || transcribing}
                        aria-label={t("meeting.transcribeModel")}
                      >
                        <ChevronDown className="size-3.5" strokeWidth={2} />
                      </Button>
                    </DropdownMenuTrigger>
                  </Tip>
                  <DropdownMenuContent align="end" className="min-w-56">
                    <DropdownMenuItem
                      disabled={busy || transcribing}
                      onSelect={() => void run("transcribe")}
                    >
                      {t("record.asrAuto")}
                    </DropdownMenuItem>
                    {installedFamilies.map((model) => (
                      <DropdownMenuItem
                        key={model.family}
                        disabled={busy || transcribing}
                        onSelect={() =>
                          void run("transcribe", undefined, model.family)
                        }
                      >
                        {model.label}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              </ButtonGroup>
            ) : (
              <ButtonGroup>
                <Button
                  title={
                    detail.summary ? t("meeting.writeNotesAgain") : undefined
                  }
                  size="sm"
                  variant={detail.summary ? "outline" : "default"}
                  disabled={busy || pending === "enhance" || summarizing}
                  onClick={() => void run("summarize")}
                >
                  <Sparkles className="size-3.5" strokeWidth={1.75} />
                  {pending === "summarize"
                    ? t("meeting.summarizing")
                    : t("meeting.writeNotes")}
                </Button>
                <DropdownMenu>
                  <Tip label={t("meeting.chooseTemplate")}>
                    <DropdownMenuTrigger asChild>
                      <Button
                        size="sm"
                        variant="outline"
                        className="px-1.5"
                        disabled={busy || pending === "enhance" || summarizing}
                        aria-label={t("meeting.chooseTemplate")}
                      >
                        <ChevronDown className="size-3.5" strokeWidth={2} />
                      </Button>
                    </DropdownMenuTrigger>
                  </Tip>
                  <DropdownMenuContent align="end" className="min-w-56">
                    {suggestedRecipe ? (
                      <>
                        <DropdownMenuItem
                          disabled={busy}
                          onSelect={() =>
                            void run("summarize", suggestedRecipe.id)
                          }
                        >
                          <Sparkles className="size-3.5" strokeWidth={1.75} />
                          {t("meeting.suggestedTemplate", {
                            name: suggestedRecipe.name,
                          })}
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                      </>
                    ) : null}
                    {sortedRecipes.map((recipe) => (
                      <DropdownMenuItem
                        key={recipe.id}
                        disabled={busy}
                        onSelect={() => void run("summarize", recipe.id)}
                      >
                        {recipe.name}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              </ButtonGroup>
            )}
            <DropdownMenu>
              <Tip label={t("meeting.more")}>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t("meeting.more")}
                  >
                    <MoreHorizontal className="size-4" strokeWidth={1.75} />
                  </Button>
                </DropdownMenuTrigger>
              </Tip>
              <DropdownMenuContent align="end" className="min-w-52">
                <DropdownMenuItem
                  disabled={!detail.summary}
                  onSelect={() => void openEmailDraft()}
                >
                  <Mail className="size-3.5" strokeWidth={1.75} />
                  {t("meeting.draftEmail")}
                </DropdownMenuItem>
                {detail.segments.length > 0 ? (
                  <DropdownMenuItem
                    disabled={busy}
                    onSelect={() => void run("transcribe")}
                  >
                    <Wand2 className="size-3.5" strokeWidth={1.75} />
                    {t("meeting.transcribeAgain")}
                  </DropdownMenuItem>
                ) : null}
                <DropdownMenuItem
                  disabled={pending === "export"}
                  onSelect={exportMarkdown}
                >
                  <Download className="size-3.5" strokeWidth={1.75} />
                  {t("meeting.export")}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  variant="destructive"
                  onSelect={() => setDeleteOpen(true)}
                >
                  <Trash2 className="size-3.5" strokeWidth={1.75} />
                  {t("meetings.delete")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <ShareMenu target={{ kind: "meeting", id: meetingId }} />
          </div>
        </div>
      </header>

      {pending === "transcribe" || pending === "summarize" ? (
        <div className="space-y-1.5">
          {pending === "transcribe" ? (
            <Progress value={transcriberPercent} />
          ) : null}
          <Trace>
            <TraceLine status="running">
              <TraceIcon>
                {pending === "transcribe" ? (
                  <Wand2 strokeWidth={1.75} />
                ) : (
                  <Sparkles strokeWidth={1.75} />
                )}
              </TraceIcon>
              <TraceTitle>
                {pending === "summarize"
                  ? t("meeting.summarizing")
                  : progress
                    ? t("meeting.transcribing", {
                        done: progress.done,
                        total: progress.total,
                      })
                    : t("common.loading")}
              </TraceTitle>
            </TraceLine>
          </Trace>
        </div>
      ) : null}

      {exported ? (
        <Alert>
          <Download />
          <AlertTitle>{t("meeting.exported", { path: exported })}</AlertTitle>
        </Alert>
      ) : null}

      {detail.canRecover ? (
        <div className="space-y-2 rounded-xl border border-border/70 bg-muted/40 p-4">
          <p className="text-sm font-medium">{t("meeting.recoverTitle")}</p>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {t("meeting.recoverBody")}
          </p>
          <Button
            size="sm"
            variant="outline"
            disabled={recovering}
            onClick={recoverAudio}
          >
            {t("meeting.recover")}
          </Button>
        </div>
      ) : null}

      <div>
        <div className="flex flex-col gap-8">
          {detail.segments.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2">
              <div className="min-w-0 flex-1">
                <AudioPlayer
                  meetingId={meetingId}
                  seekMs={display.segments[selected]?.startMs ?? 0}
                  seekKey={selected}
                  onTimeMs={(ms) =>
                    setPlayMs((prev) => (Math.abs(prev - ms) < 250 ? prev : ms))
                  }
                  onPlayingChange={setPlaying}
                />
              </div>
            </div>
          ) : null}
          <div className={detailLive ? "order-last" : undefined}>
            <Section
              title={t("meeting.userNotes")}
              actions={
                <span className="flex items-center gap-2">
                  {notesSaved ? (
                    <span className="animate-rise flex items-center gap-1 text-2xs text-success">
                      <Check className="size-3" strokeWidth={2.5} />
                      {t("meeting.notesSaved")}
                    </span>
                  ) : null}
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={revising}
                    onClick={() => {
                      const instruction = window
                        .prompt(t("meeting.revisePlaceholder"))
                        ?.trim()
                      if (instruction) {
                        void runRevise("notes", instruction)
                      }
                    }}
                  >
                    <Wand2 className="size-3.5" strokeWidth={1.75} />
                    {t("meeting.reviseButton")}
                  </Button>
                </span>
              }
            >
              <div
                className="rounded-xl border border-border/70 bg-card/30"
                onMouseUp={capturePassage("notes")}
              >
                <RichNoteEditor
                  value={notesDraft ?? detail.userNotes}
                  onChange={(markdown) => {
                    setNotesDraft(markdown)
                    // The badge means "this text is on disk", so typing clears it
                    // until the next write lands.
                    setNotesSaved(false)
                    pendingNotes.current = { id: meetingId, text: markdown }
                    clearTimeout(notesTimer.current)
                    notesTimer.current = setTimeout(() => {
                      void api
                        .setMeetingNotes(meetingId, markdown)
                        .then(() => {
                          pendingNotes.current = null
                          setNotesSaved(true)
                          toastSuccessDelayed(t("meeting.notesSaved"), {
                            id: "meeting-notes-saved",
                          })
                          reloadMeeting()
                        })
                        .catch((failure) => {
                          setNotesSaved(false)
                          toast.error(t("settings.saveFailed"), {
                            description: String(failure),
                          })
                        })
                    }, 800)
                  }}
                  placeholder={t("meeting.userNotesPlaceholder")}
                  slashTemplates={sortedRecipes}
                  onSlashTemplate={(recipeId) => {
                    void api
                      .setMeetingRecipe(meetingId, recipeId)
                      .catch(() => {})
                  }}
                  onBlur={() => {
                    // Blur is the common exit, so flush here too.
                    const pending = pendingNotes.current
                    if (!pending) {
                      return
                    }
                    clearTimeout(notesTimer.current)
                    void api
                      .setMeetingNotes(pending.id, pending.text)
                      .then(() => {
                        pendingNotes.current = null
                        setNotesSaved(true)
                        reloadMeeting()
                      })
                      .catch((failure) => {
                        setNotesSaved(false)
                        toast.error(t("settings.saveFailed"), {
                          description: String(failure),
                        })
                      })
                  }}
                  className="rich-editor min-h-24 px-4 py-3 text-sm outline-none"
                />
              </div>
            </Section>
          </div>
          {detail.segments.length === 0 && variant !== "transcript" ? (
            <Section title={t("meeting.results")}>
              <div className="flex max-w-[68ch] flex-col items-start gap-3 rounded-xl border border-dashed border-border/70 bg-muted/20 px-5 py-6">
                <span className="flex size-9 items-center justify-center rounded-full bg-muted text-muted-foreground">
                  <Wand2 className="size-4" strokeWidth={1.75} />
                </span>
                <div className="space-y-1">
                  <p className="text-sm font-medium">
                    {t("meeting.emptyTitle")}
                  </p>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {t("meeting.emptyBody")}
                  </p>
                </div>
                <p className="text-2xs text-muted-foreground">
                  {t("meeting.emptyNext")}
                </p>
              </div>
            </Section>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-1">
                  {detail.enhancedSummary ? (
                    <Tip label={t("meeting.regenerate")}>
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={t("meeting.regenerate")}
                        disabled={pending === "enhance"}
                        onClick={() => void run("enhance", lastRecipeId)}
                      >
                        <RefreshCw className="size-3.5" strokeWidth={1.75} />
                      </Button>
                    </Tip>
                  ) : null}
                  <Tabs
                    value={variant}
                    onValueChange={(value) =>
                      setVariant(value as "default" | "enhanced" | "transcript")
                    }
                  >
                    <TabsList>
                      <Tip label={t("meeting.variantDefault")}>
                        <TabsTrigger
                          value="default"
                          className={cn(
                            variant === "default" &&
                              "bg-primary text-primary-foreground! shadow-sm hover:text-primary-foreground!"
                          )}
                          aria-label={t("meeting.variantDefault")}
                        >
                          <FileText className="size-3.5" strokeWidth={1.75} />
                          {variant === "default" ? (
                            <span>{t("meeting.variantDefault")}</span>
                          ) : null}
                        </TabsTrigger>
                      </Tip>
                      <Tip label={t("meeting.transcript")}>
                        <TabsTrigger
                          value="transcript"
                          className={cn(
                            variant === "transcript" &&
                              "bg-primary text-primary-foreground! shadow-sm hover:text-primary-foreground!"
                          )}
                          aria-label={t("meeting.transcript")}
                        >
                          <Quote className="size-3.5" strokeWidth={1.75} />
                          {variant === "transcript" ? (
                            <span>{t("meeting.transcript")}</span>
                          ) : null}
                        </TabsTrigger>
                      </Tip>
                      <Tip label={t("meeting.variantEnhanced")}>
                        <TabsTrigger
                          value="enhanced"
                          className={cn(
                            variant === "enhanced" &&
                              "bg-primary text-primary-foreground! shadow-sm hover:text-primary-foreground!"
                          )}
                          aria-label={t("meeting.variantEnhanced")}
                        >
                          <Sparkles className="size-3.5" strokeWidth={1.75} />
                          {variant === "enhanced" ? (
                            <span>{t("meeting.variantEnhanced")}</span>
                          ) : null}
                        </TabsTrigger>
                      </Tip>
                    </TabsList>
                  </Tabs>
                </span>
                {detail.status === "recording" && onStopRecording ? (
                  <div className="flex items-center gap-2">
                    <LiveWaveform
                      aria-label={t("record.mic")}
                      className="h-5 w-20"
                      mode="scrolling"
                      source={micVisual}
                    />
                    <span className="font-mono text-sm tabular-nums">
                      {formatTimestamp(elapsedMs)}
                    </span>
                    <Tip label={t("record.stop")}>
                      <Button
                        size="icon-sm"
                        variant="destructive"
                        aria-label={t("record.stop")}
                        onClick={onStopRecording}
                      >
                        <Square className="size-3.5" strokeWidth={2} />
                      </Button>
                    </Tip>
                  </div>
                ) : null}
              </div>
              {variant === "transcript" ? (
                transcriptPanel
              ) : (
                <Section title={t("meeting.summary")}>
                  {variant === "enhanced" ? (
                    liveEnhanced ? (
                      <div className="text-sm leading-relaxed">
                        <NoteBody source={liveEnhanced} />
                      </div>
                    ) : detail.enhancedSummary ? (
                      <div
                        className="text-sm leading-relaxed"
                        onMouseUp={capturePassage("enhanced")}
                      >
                        <EnhancedSources
                          source={detail.enhancedSummary}
                          segments={detail.segments}
                          onJump={jumpToSegment}
                        />
                        <form
                          className="mt-4 flex gap-2"
                          onSubmit={async (event) => {
                            event.preventDefault()
                            const instruction = reviseText.trim()
                            if (!instruction || revising) {
                              return
                            }
                            await runRevise("enhanced", instruction)
                            setReviseText("")
                          }}
                        >
                          <Input
                            value={reviseText}
                            onChange={(event) =>
                              setReviseText(event.target.value)
                            }
                            placeholder={t("meeting.revisePlaceholder")}
                            disabled={revising}
                          />
                          <Button
                            type="submit"
                            size="sm"
                            variant="outline"
                            disabled={revising || !reviseText.trim()}
                          >
                            <Wand2 className="size-3.5" strokeWidth={1.75} />
                            {t("meeting.reviseButton")}
                          </Button>
                        </form>
                      </div>
                    ) : detail.summary ? (
                      <StreamedText key={meetingId} text={detail.summary} />
                    ) : (
                      <p className="max-w-[72ch] text-sm leading-relaxed text-muted-foreground">
                        {t("meeting.enhancedPending")}
                      </p>
                    )
                  ) : detail.summary ? (
                    <div onMouseUp={capturePassage("summary")}>
                      <StreamedText key={meetingId} text={detail.summary} />
                      <form
                        className="mt-4 flex gap-2"
                        onSubmit={async (event) => {
                          event.preventDefault()
                          const instruction = summaryReviseText.trim()
                          if (!instruction || revising) {
                            return
                          }
                          await runRevise("summary", instruction)
                          setSummaryReviseText("")
                        }}
                      >
                        <Input
                          value={summaryReviseText}
                          onChange={(event) =>
                            setSummaryReviseText(event.target.value)
                          }
                          placeholder={t("meeting.revisePlaceholder")}
                          disabled={revising}
                        />
                        <Button
                          type="submit"
                          size="sm"
                          variant="outline"
                          disabled={revising || !summaryReviseText.trim()}
                        >
                          <Wand2 className="size-3.5" strokeWidth={1.75} />
                          {t("meeting.reviseButton")}
                        </Button>
                      </form>
                    </div>
                  ) : (
                    <p className="max-w-[72ch] text-sm leading-relaxed text-muted-foreground">
                      {t("meeting.noSummary")}
                    </p>
                  )}
                </Section>
              )}

              {detail.segments.length > 0 ? (
                <div className="grid gap-8 md:grid-cols-2">
                  <Section
                    title={
                      actions.length > 0
                        ? `${t("meeting.actionItems")} (${actions.length})`
                        : t("meeting.actionItems")
                    }
                  >
                    {actions.length === 0 ? (
                      <p className="text-xs text-muted-foreground">
                        {t("meeting.noItems")}
                      </p>
                    ) : (
                      <ul className="space-y-3">
                        {actions.map((item) => (
                          <li key={item.id} className="flex items-start gap-3">
                            <Checkbox
                              checked={item.done}
                              onCheckedChange={(checked) =>
                                void toggleItem(item.id, checked === true)
                              }
                              aria-label={item.text}
                              className="mt-0.5"
                            />
                            <div className="min-w-0">
                              <p
                                className={cn(
                                  "text-sm leading-snug",
                                  item.done &&
                                    "text-muted-foreground line-through"
                                )}
                              >
                                {item.text}
                              </p>
                              <div className="mt-1 flex flex-wrap items-center gap-2">
                                {item.owner ? (
                                  <Badge
                                    variant="secondary"
                                    className="text-2xs"
                                  >
                                    {item.owner}
                                  </Badge>
                                ) : null}
                                {item.quote ? (
                                  <SourceQuote text={item.quote} />
                                ) : null}
                              </div>
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </Section>

                  <Section
                    title={
                      decisions.length > 0
                        ? `${t("meeting.decisions")} (${decisions.length})`
                        : t("meeting.decisions")
                    }
                  >
                    {decisions.length === 0 ? (
                      <p className="text-xs text-muted-foreground">
                        {t("meeting.noItems")}
                      </p>
                    ) : (
                      <ul className="space-y-3">
                        {decisions.map((item) => (
                          <li
                            key={item.id}
                            className="flex items-start gap-2.5"
                          >
                            <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-success" />
                            <div className="min-w-0">
                              <p className="text-sm leading-snug">
                                {item.text}
                              </p>
                              {item.quote ? (
                                <div className="mt-1">
                                  <SourceQuote text={item.quote} />
                                </div>
                              ) : null}
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </Section>
                </div>
              ) : null}
            </>
          )}
        </div>
      </div>

      {actions.length + decisions.length > 0 ? (
        <section className="mt-12 space-y-8 border-t border-border/70 pt-8">
          <h2 className="font-serif text-2xl leading-none">
            {t("meeting.insights")}
          </h2>
          <ActionFlow items={display.items} />
        </section>
      ) : null}

      {passageEdit ? (
        <div className="fixed right-4 bottom-24 z-40 w-80 rounded-xl border border-border bg-popover p-3 shadow-lg">
          <p className="line-clamp-2 text-xs text-muted-foreground">
            {passageEdit.text}
          </p>
          <form
            className="mt-2 flex gap-2"
            onSubmit={async (event) => {
              event.preventDefault()
              const instruction = passageInstruction.trim()
              if (!instruction || revising) {
                return
              }
              await runRevise(passageEdit.kind, instruction, passageEdit.text)
              setPassageEdit(null)
              setPassageInstruction("")
            }}
          >
            <Input
              value={passageInstruction}
              onChange={(event) => setPassageInstruction(event.target.value)}
              placeholder={t("meeting.revisePlaceholder")}
              disabled={revising}
              autoFocus
            />
            <Button
              type="submit"
              size="sm"
              variant="outline"
              disabled={revising || !passageInstruction.trim()}
            >
              {t("meeting.reviseButton")}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setPassageEdit(null)}
            >
              {t("common.cancel")}
            </Button>
          </form>
        </div>
      ) : null}
      {lastEdit ? (
        <div className="fixed bottom-24 left-4 z-40 flex items-center gap-2 rounded-full border border-border bg-popover px-3 py-1.5 shadow-lg">
          <span className="text-xs text-muted-foreground">
            {t("meeting.lastEdit")}
          </span>
          {!lastEdit.undone ? (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => void applyLastEdit("undo")}
            >
              {t("meeting.undoEdit")}
            </Button>
          ) : (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => void applyLastEdit("redo")}
            >
              {t("meeting.reapplyEdit")}
            </Button>
          )}
        </div>
      ) : null}

      <SpeakersDialog
        open={speakersOpen}
        onOpenChange={setSpeakersOpen}
        labels={speakerLabels(detail.segments)}
        names={detail.speakers}
        onSave={saveSpeakers}
      />

      <Dialog open={emailOpen} onOpenChange={setEmailOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t("meeting.draftEmailTitle")}</DialogTitle>
            <DialogDescription>{t("meeting.draftEmail")}</DialogDescription>
          </DialogHeader>
          {emailBusy ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" strokeWidth={1.75} />
              {t("common.loading")}
            </p>
          ) : (
            <Textarea
              value={emailText}
              onChange={(event) => setEmailText(event.currentTarget.value)}
              rows={12}
              aria-label={t("meeting.draftEmailTitle")}
            />
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setEmailOpen(false)}>
              {t("common.close")}
            </Button>
            <Button
              variant="outline"
              disabled={emailBusy}
              onClick={() => void openEmailDraft()}
            >
              {t("meeting.draftEmailAgain")}
            </Button>
            <Button
              disabled={emailBusy || !emailText}
              onClick={() => {
                const [first, ...rest] = emailText.split("\n")
                const subject = first.startsWith("Subject:")
                  ? first.slice("Subject:".length).trim()
                  : t("meeting.draftEmailTitle")
                const body = first.startsWith("Subject:")
                  ? rest.join("\n").replace(/^\s*\n/, "")
                  : emailText
                const href = `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`
                window.location.assign(href)
              }}
            >
              {t("settings.draftEmailOpen")}
            </Button>
            <Button
              disabled={emailBusy || !emailText}
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(emailText)
                  toast.success(t("share.copied"))
                } catch {
                  toast.error(t("share.copyFailed"))
                }
              }}
            >
              {t("share.copyNote")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("meetings.deleteTitle")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("meetings.deleteBody")} — {detail.title}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction onClick={removeMeeting}>
              {t("meetings.delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

/** The transcript line an item came from, shown on demand like Granola's source peek. */
function SourceQuote({ text }: { text: string }) {
  const { t } = useTranslation()
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="inline-flex items-center gap-1 rounded-full border border-border/70 px-2 py-0.5 text-2xs text-muted-foreground transition-colors hover:border-border hover:text-foreground"
        >
          <Quote className="size-2.5" strokeWidth={2} />
          {t("meeting.source")}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 p-3">
        <p className="mb-1 text-2xs font-medium tracking-wide text-muted-foreground uppercase">
          {t("meeting.sourceQuote")}
        </p>
        <p className="text-sm leading-relaxed">{text}</p>
      </PopoverContent>
    </Popover>
  )
}

function speakerLabels(segments: { speaker: string }[]): string[] {
  const labels: string[] = []
  for (const segment of segments) {
    if (!labels.includes(segment.speaker)) {
      labels.push(segment.speaker)
    }
  }
  return labels.length > 0 ? labels : ["Speaker 1", "Speaker 2"]
}

function SpeakersDialog({
  open,
  onOpenChange,
  labels,
  names,
  onSave,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  labels: string[]
  names: Record<string, string>
  onSave: (names: Record<string, string>) => Promise<void>
}) {
  const { t } = useTranslation()
  const [draft, setDraft] = useState<Record<string, string>>(names)
  const [saving, setSaving] = useState(false)

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) {
          setDraft(names)
        }
        onOpenChange(next)
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("meeting.speakersTitle")}</DialogTitle>
          <DialogDescription>{t("meeting.speakersHint")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          {labels.map((label) => (
            <Field key={label}>
              <FieldLabel htmlFor={`speaker-${label}`}>{label}</FieldLabel>
              <Input
                id={`speaker-${label}`}
                value={draft[label] ?? ""}
                placeholder={label}
                onChange={(event) =>
                  setDraft({ ...draft, [label]: event.target.value })
                }
              />
            </Field>
          ))}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t("common.cancel")}
          </Button>
          <Button
            disabled={saving}
            onClick={async () => {
              setSaving(true)
              try {
                const cleaned = Object.fromEntries(
                  Object.entries(draft)
                    .map(([label, name]) => [label, name.trim()])
                    .filter(([, name]) => name.length > 0)
                )
                await onSave(cleaned)
              } finally {
                setSaving(false)
              }
            }}
          >
            {t("meeting.speakersSave")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function tagOptions(folders: Folder[]): { value: string; label: string }[] {
  const parents = folders.filter((folder) => !folder.parentId)
  const out: { value: string; label: string }[] = []
  for (const parent of parents) {
    out.push({ value: parent.id, label: parent.name })
    for (const child of folders.filter(
      (folder) => folder.parentId === parent.id
    )) {
      out.push({ value: child.id, label: `${parent.name} / ${child.name}` })
    }
  }
  return out
}

function EditableTitle({
  value,
  onSave,
}: {
  value: string
  onSave: (title: string) => Promise<void>
}) {
  const { t } = useTranslation()
  const [editing, setEditing] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (!editing) {
    return (
      <Tip label={t("meeting.title")}>
        <button
          type="button"
          onClick={() => setEditing(true)}
          className="group flex max-w-full items-center gap-2 text-start"
        >
          <h1 className="line-clamp-2 font-serif text-3xl font-normal tracking-[-0.015em]">
            {value}
          </h1>
          <Pencil
            className="size-3.5 shrink-0 text-muted-foreground opacity-40 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
            strokeWidth={1.75}
          />
        </button>
      </Tip>
    )
  }

  const commit = async (next: string) => {
    const title = next.trim()
    if (!title || title === value) {
      setEditing(false)
      return
    }
    try {
      await onSave(title)
      setEditing(false)
    } catch (failure) {
      setError(String(failure))
    }
  }

  return (
    <div className="space-y-1">
      <Input
        autoFocus
        defaultValue={value}
        aria-label={t("meeting.title")}
        className="h-12 w-full max-w-lg font-serif text-2xl font-normal tracking-[-0.015em]"
        onBlur={(event) => void commit(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.currentTarget.blur()
          }
          if (event.key === "Escape") {
            setEditing(false)
          }
        }}
      />
      {error ? <p className="text-xs text-destructive">{error}</p> : null}
    </div>
  )
}
