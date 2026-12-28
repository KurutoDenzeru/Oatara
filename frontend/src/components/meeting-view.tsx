import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react"
import { createPortal } from "react-dom"
import {
  ArrowLeft,
  ArrowUp,
  Check,
  ChevronDown,
  Download,
  FileText,
  Loader2,
  Languages,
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
  X,
} from "lucide-react"
import { useTranslation } from "react-i18next"

import { ExpandableSearch } from "@/components/expandable-search"
import { AudioPlayer } from "@/components/audio-player"
import { MeetingAppMark } from "@/components/brand-icon"
import { NoteBody } from "@/components/note-body"
import { MeetingImages } from "@/components/meeting-images"
import { ShareMenu } from "@/components/share-menu"
import { MetaDot, Section } from "@/components/page-header"
import { StatusBadge } from "@/components/status-badge"
import { RichNoteEditor } from "@/components/rich-note-editor"
import { TranscriptView } from "@/components/transcript-view"
import { ScrollArea } from "@/components/ui/scroll-area"
import { StreamedText } from "@/components/ui/streamed-text"
import { formatDate, formatLongDuration, formatTimestamp } from "@/lib/format"
import {
  bestSourceForParagraph,
  splitParagraphs,
  type SourceSegment,
} from "@/lib/provenance"
import { favoriteFirst, suggestTemplateId } from "@/lib/suggest-template"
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
import { Combobox } from "@/components/ui/combobox"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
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
import { Progress } from "@/components/ui/progress"
import { Skeleton } from "@/components/ui/skeleton"
import { Trace, TraceIcon, TraceLine, TraceTitle } from "@/components/ui/trace"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { useHotkeys } from "@/hooks/use-hotkeys"
import { useQuery } from "@/hooks/use-query"
import { toast } from "sonner"

import { api, events } from "@/lib/api"
import { cn } from "@/lib/utils"
import type {
  Folder,
  Family,
  Language,
  MeetingDetail,
  RecordingStatus,
  TranscriptSegment,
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

function EnhancedSkeleton() {
  const { t } = useTranslation()
  return (
    <div role="status" aria-label={t("common.loading")} className="space-y-5">
      <div className="space-y-2.5">
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-11/12" />
        <Skeleton className="h-4 w-4/5" />
      </div>
      <div className="space-y-2.5">
        <Skeleton className="h-4 w-36" />
        <Skeleton className="h-3.5 w-full" />
        <Skeleton className="h-3.5 w-10/12" />
        <Skeleton className="h-3.5 w-9/12" />
      </div>
      <div className="space-y-2.5">
        <Skeleton className="h-4 w-28" />
        <Skeleton className="h-3.5 w-full" />
        <Skeleton className="h-3.5 w-3/4" />
      </div>
    </div>
  )
}

function EnhancedReveal({
  loading = false,
  children,
}: {
  loading?: boolean
  children: ReactNode
}) {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    const timer = window.setTimeout(() => setReady(true), 350)
    return () => window.clearTimeout(timer)
  }, [])
  if (!ready || loading) {
    return <EnhancedSkeleton />
  }
  return <>{children}</>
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
  const deferredQuery = useDeferredValue(transcriptQuery)
  const [searchOpen, setSearchOpen] = useState(false)
  const [transcriptSearchExpanded, setTranscriptSearchExpanded] =
    useState(false)
  const transcriptSearch = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (searchOpen) {
      transcriptSearch.current?.focus()
    }
  }, [searchOpen])
  const [language, setLanguage] = useState<string | null>(null)
  const [pending, setPending] = useState<
    "transcribe" | "summarize" | "export" | null
  >(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [exported, setExported] = useState<string | null>(null)
  const [progress, setProgress] = useState<TranscriptionProgress | null>(null)
  const [recovering, setRecovering] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [speakersOpen, setSpeakersOpen] = useState(false)
  const [diarizeBusy, setDiarizeBusy] = useState(false)
  const headerRef = useRef<HTMLElement>(null)
  const [stuck, setStuck] = useState(false)
  const [titlebarEnd, setTitlebarEnd] = useState<HTMLElement | null>(null)
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- portal target lives in shell DOM, resolved after mount
    setTitlebarEnd(document.getElementById("titlebar-end"))
  }, [])
  const [variant, setVariant] = useState<"default" | "enhanced" | "transcript">(
    "default"
  )
  const tabRef = useRef(variant)
  const [liveEnhanced, setLiveEnhanced] = useState("")
  const liveEnhancedMeeting = useRef<string | null>(null)
  const [reviseText, setReviseText] = useState("")
  const [revising, setRevising] = useState(false)
  const [summaryReviseText, setSummaryReviseText] = useState("")
  const [lastEdit, setLastEdit] = useState<{
    kind: "summary" | "enhanced"
    previous: string
    next: string
    undone: boolean
  } | null>(null)
  const [passageEdit, setPassageEdit] = useState<{
    kind: "summary" | "enhanced"
    text: string
  } | null>(null)
  const [passageInstruction, setPassageInstruction] = useState("")
  const passageInput = useRef<HTMLInputElement>(null)
  useEffect(() => {
    // Focusing a fixed popover can scroll the page. Keep the selection in
    // place while the instruction field takes focus.
    if (passageEdit) {
      passageInput.current?.focus({ preventScroll: true })
    }
  }, [passageEdit])
  useEffect(() => {
    if (!passageEdit) {
      return
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setPassageEdit(null)
        setPassageInstruction("")
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [passageEdit])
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
  // Typing writes a ref, not state: a state flip per keystroke rerenders
  // the whole meeting tree and reads as a hang.
  const notesDraftRef = useRef<string | null>(null)
  const notesSavedRef = useRef(false)
  const [notesSaved, setNotesSaved] = useState(false)
  const summaryMigratedRef = useRef(false)
  const notesTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined
  )
  // Leaving the page must not drop the last keystrokes: the debounce is the
  // only save path, so a pending edit is written before unmount.
  const pendingNotes = useRef<{ id: string; text: string } | null>(null)
  const detailRef = useRef<MeetingDetail | null>(null)
  useEffect(
    () => () => {
      clearTimeout(notesTimer.current)
      const pendingEdit = pendingNotes.current
      if (pendingEdit) {
        void api
          .setMeetingSummary(pendingEdit.id, pendingEdit.text)
          .then(async () => {
            if (detailRef.current?.userNotes && !summaryMigratedRef.current) {
              summaryMigratedRef.current = true
              await api.setMeetingNotes(pendingEdit.id, "")
            }
          })
          .catch(() => {})
      }
    },
    []
  )
  const folders = useQuery(api.folders, [meetingId])
  const models = useQuery(api.models, [])
  const templates = useQuery(api.templates, [])
  const microphones = useQuery(api.microphones, [])
  const settingsQuery = useQuery(api.getSettings, [])
  const [micChoice, setMicChoice] = useState<string | null | undefined>(
    undefined
  )
  const effectiveMic =
    micChoice !== undefined
      ? micChoice
      : (settingsQuery.data?.micDevice ?? null)
  const switchMic = useCallback(
    async (device: string | null) => {
      setMicChoice(device)
      try {
        await api.switchMic(device)
        const current = settingsQuery.data
        if (current && current.micDevice !== device) {
          await api.saveSettings({ ...current, micDevice: device })
        }
      } catch (failure) {
        setMicChoice(undefined)
        toast.error(t("settings.saveFailed"), {
          description: String(failure),
        })
      }
    },
    [settingsQuery.data, t]
  )
  const applyRecordingLanguage = useCallback(
    async (code: string) => {
      const current = settingsQuery.data
      if (!current) {
        return
      }
      try {
        await api.saveSettings({ ...current, meetingLanguage: code })
        settingsQuery.reload()
      } catch (failure) {
        toast.error(t("settings.saveFailed"), {
          description: String(failure),
        })
      }
    },
    [settingsQuery, t]
  )
  const sortedTemplates = useMemo(
    () => favoriteFirst(templates.data ?? []),
    [templates.data]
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
  const [live, setLive] = useState<{
    meetingId: string
    segments: TranscriptSegment[]
  }>({ meetingId, segments: [] })
  useEffect(() => {
    const unlisten = events.liveSegment((payload) => {
      setLive((prev) => {
        const base = prev.meetingId === payload.meetingId ? prev.segments : []
        return {
          meetingId: payload.meetingId,
          segments: [
            ...base,
            {
              index: base.length,
              startMs: payload.startMs,
              endMs: payload.endMs,
              speaker: "",
              text: payload.text,
            },
          ],
        }
      })
    })
    return () => {
      void unlisten.then((stop) => stop())
    }
  }, [])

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
  useEffect(() => {
    detailRef.current = detail
  }, [detail])
  // Stop lands in two steps: capture ends at once, the saved status
  // follows after the mix. Reload on both edges so the badge clears.
  const wasRecordingRef = useRef(false)
  useEffect(() => {
    const active = recordingStatus?.active === true
    if (wasRecordingRef.current && !active) {
      reloadMeeting()
    }
    wasRecordingRef.current = active
  }, [recordingStatus?.active, reloadMeeting])
  useEffect(() => {
    if (detail?.status !== "recording" || recordingStatus) {
      return undefined
    }
    const timer = setInterval(reloadMeeting, 3000)
    return () => clearInterval(timer)
  }, [detail?.status, recordingStatus, reloadMeeting])
  const transcriptScrollRef = useRef<HTMLDivElement>(null)
  const viewportRef = useRef<HTMLElement | null>(null)
  const followRef = useRef(true)
  const liveRows = live.meetingId === meetingId ? live.segments : []
  const liveReady = (detail?.segments.length ?? 0) === 0 && liveRows.length > 0
  useEffect(() => {
    if (!liveReady) {
      return
    }
    const vp = transcriptScrollRef.current?.querySelector<HTMLElement>(
      '[data-slot="scroll-area-viewport"]'
    )
    if (!vp) {
      return
    }
    viewportRef.current = vp
    const onScroll = () => {
      followRef.current = vp.scrollHeight - vp.scrollTop - vp.clientHeight < 80
    }
    vp.addEventListener("scroll", onScroll, { passive: true })
    return () => vp.removeEventListener("scroll", onScroll)
  }, [liveReady])
  useEffect(() => {
    if (!liveReady || !followRef.current) {
      return
    }
    const vp = viewportRef.current
    if (!vp) {
      return
    }
    if (typeof vp.scrollTo === "function") {
      vp.scrollTo({
        top: vp.scrollHeight,
        behavior:
          document.documentElement.dataset.motion === "reduce"
            ? "auto"
            : "smooth",
      })
    }
  }, [liveRows.length, liveReady])
  const suggestedId = detail
    ? suggestTemplateId(detail.title, templates.data ?? [])
    : null
  const suggestedTemplate = suggestedId
    ? (templates.data ?? []).find((template) => template.id === suggestedId)
    : undefined
  const runRevise = useCallback(
    async (
      kind: "summary" | "enhanced",
      instruction: string,
      passage: string = ""
    ) => {
      if (!detail) {
        return
      }
      const previous =
        kind === "summary"
          ? (detail.summary ?? "")
          : (detail.enhancedSummary ?? "")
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
            : await api.reviseSummary(meetingId, instruction, passage)
        const next =
          kind === "enhanced"
            ? (updated.enhancedSummary ?? "")
            : (updated.summary ?? "")
        setMeetingData(updated)
        setLastEdit({ kind, previous, next, undone: false })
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
    [detail, meetingId, t]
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
        } else {
          await api.setEnhancedSummary(meetingId, value)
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
  const capturePassage = (kind: "summary" | "enhanced") => () => {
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
    const needle = deferredQuery.trim().toLowerCase()
    if (!needle || !meeting.data) {
      return []
    }
    return meeting.data.segments
      .filter((segment) => segment.text.toLowerCase().includes(needle))
      .map((segment) => segment.index)
  }, [meeting.data, deferredQuery])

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
      kind: "transcribe" | "summarize",
      templateId?: string,
      family?: Family | null
    ) => {
      setPending(kind)
      setActionError(null)
      if (kind === "summarize") {
        liveEnhancedMeeting.current = null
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
            : await api.summarize(meetingId, templateId)
        setMeetingData(updated)
        processingToast.current = false
        toast.success(t("meeting.notesWritten"), {
          id: toastId,
          duration: 4000,
        })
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
        combo: "mod+f",
        allowInInput: true,
        run: () => setSearchOpen(true),
      },
    ],
    segmentCount > 0
  )

  const combinedVisual = useMemo(() => createFrameEmitter<VisualFrame>(), [])
  const combinedHistory = useRef(levelHistory())
  useEffect(() => {
    if (!recordingStatus?.active) {
      return
    }
    pushLevel(
      combinedHistory.current,
      Math.max(recordingStatus.micLevel, recordingStatus.systemLevel),
      combinedVisual,
      800
    )
  }, [recordingStatus, combinedVisual])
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
    (found, segment) => (segment.startMs <= playMs ? segment.index : found),
    -1
  )
  const transcriberPercent =
    progress && progress.total > 0
      ? Math.round((progress.done / progress.total) * 100)
      : 0

  const detailLive =
    detail.status === "recording" || detail.status === "transcribing"
  const elapsedMs = recordingStatus?.elapsedMs ?? 0
  const liveSegments = live.meetingId === meetingId ? live.segments : []
  const shownSegments =
    detail.segments.length > 0 ? display.segments : liveSegments
  const liveTail = detail.segments.length === 0 && liveSegments.length > 0
  const transcriptPanel = (
    <section id="meeting-pane">
      {shownSegments.length > 0 ? (
        <>
          {searchOpen ? (
            <div className="animate-rise mt-3 flex items-center gap-2">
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
          ) : null}
          {(detail.chapters?.length ?? 0) > 1 ? (
            <div
              className="mt-3 flex flex-wrap gap-1.5"
              role="group"
              aria-label={t("meeting.chapters", { defaultValue: "Chapters" })}
            >
              {detail.chapters.map((chapter) => (
                <button
                  key={chapter.index}
                  type="button"
                  onClick={() => {
                    const target =
                      display.segments.find(
                        (segment) => segment.startMs >= chapter.startMs
                      ) ?? display.segments[0]
                    if (target) {
                      setSelected(target.index)
                    }
                  }}
                  className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-border/70 bg-card/40 px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                >
                  <span className="font-mono text-2xs tabular-nums">
                    {formatTimestamp(chapter.startMs)}
                  </span>
                  <span className="truncate">{chapter.title}</span>
                </button>
              ))}
            </div>
          ) : null}
          <ScrollArea
            ref={transcriptScrollRef}
            className="mt-3 h-[min(420px,calc(100svh-340px))] rounded-xl border border-border/70 bg-card/20"
          >
            <TranscriptView
              segments={shownSegments}
              selected={selected}
              activeIndex={
                liveTail
                  ? shownSegments.length - 1
                  : playing && activeIndex >= 0
                    ? activeIndex
                    : playMs > 0 && activeIndex >= 0
                      ? activeIndex
                      : selected
              }
              onSelect={setSelected}
              query={deferredQuery}
              live={liveTail}
              followActive={!liveTail}
            />
          </ScrollArea>
        </>
      ) : (
        <div className="mt-4 space-y-3" aria-busy={detailLive}>
          <p className="text-2xs text-muted-foreground">
            {detailLive
              ? t("meeting.transcriptListening")
              : t("meeting.transcriptEmpty")}
          </p>
        </div>
      )}
    </section>
  )

  const combinedSummary = detail.userNotes?.trim()
    ? `${detail.summary ?? ""}\n\n${detail.userNotes}`
    : (detail.summary ?? "")
  const flushSummaryEdit = async () => {
    const pendingEdit = pendingNotes.current
    if (!pendingEdit) {
      return
    }
    clearTimeout(notesTimer.current)
    try {
      await api.setMeetingSummary(pendingEdit.id, pendingEdit.text)
      if (detail.userNotes && !summaryMigratedRef.current) {
        summaryMigratedRef.current = true
        await api.setMeetingNotes(pendingEdit.id, "")
      }
      pendingNotes.current = null
      notesSavedRef.current = true
      setNotesSaved(true)
      reloadMeeting()
    } catch (failure) {
      setNotesSaved(false)
      toast.error(t("settings.saveFailed"), {
        description: String(failure),
      })
    }
  }
  const saveSummaryEdit = (markdown: string) => {
    notesDraftRef.current = markdown
    if (notesSavedRef.current) {
      notesSavedRef.current = false
      setNotesSaved(false)
    }
    pendingNotes.current = { id: meetingId, text: markdown }
    clearTimeout(notesTimer.current)
    notesTimer.current = setTimeout(() => void flushSummaryEdit(), 800)
  }

  const titlebarCluster = (
    <>
      <ShareMenu target={{ kind: "meeting", id: meetingId }} />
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
    </>
  )

  return (
    <div className="animate-rise mx-auto flex w-full max-w-3xl flex-col gap-6 px-6 py-8">
      <div
        className="sr-only"
        role="status"
        aria-live="polite"
        aria-atomic="true"
      >
        {liveEnhanced || summarizing
          ? t("meeting.notesWriting")
          : detailLive
            ? t("meeting.transcriptListening")
            : ""}
      </div>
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
                    <span className="sr-only">{detail.app}</span>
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
                className="h-8 w-auto max-w-40 justify-start gap-1 rounded-full border border-border/70 bg-transparent px-3 text-sm text-muted-foreground hover:bg-accent/50"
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
                className="h-8 w-auto max-w-40 justify-start gap-1 rounded-full border border-border/70 bg-transparent px-3 text-sm text-muted-foreground hover:bg-accent/50"
                options={[
                  { value: "none", label: t("folders.none") },
                  ...tagOptions(folders.data ?? []),
                ]}
              />
              {detail.status !== "recording" &&
              detail.status !== "transcribing" &&
              detail.status !== "summarizing" &&
              detail.status !== "ready" ? (
                <StatusBadge status={detail.status} />
              ) : null}
            </div>
          </div>

          {titlebarEnd
            ? createPortal(titlebarCluster, titlebarEnd)
            : titlebarCluster}
        </div>
      </header>

      {pending === "transcribe" ? (
        <div className="space-y-1.5">
          <Progress value={transcriberPercent} />
          <Trace>
            <TraceLine status="running">
              <TraceIcon>
                <Wand2 strokeWidth={1.75} />
              </TraceIcon>
              <TraceTitle>
                {progress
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

      {detail.canRecover && !detail.audioPresent ? (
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
                    setPlayMs((prev) => (Math.abs(prev - ms) < 100 ? prev : ms))
                  }
                  onPlayingChange={setPlaying}
                />
              </div>
            </div>
          ) : null}
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-1">
                {detail.status !== "recording" && detail.segments.length > 0 ? (
                  <ButtonGroup>
                    <Tip label={t("meeting.writeNotes")}>
                      <Button
                        variant="outline"
                        size="sm"
                        aria-label={t("meeting.writeNotes")}
                        disabled={busy || summarizing}
                        onClick={() => void run("summarize")}
                      >
                        <RefreshCw className="size-3.5" strokeWidth={1.75} />
                      </Button>
                    </Tip>
                    <Combobox
                      value=""
                      onChange={(value) => {
                        if (value) {
                          void run("summarize", value)
                        }
                      }}
                      placeholder={t("meeting.chooseTemplate")}
                      aria-label={t("meeting.chooseTemplate")}
                      disabled={busy || summarizing}
                      className="h-7 w-auto rounded-full px-2.5 text-xs"
                      contentClassName="min-w-60"
                      options={[
                        ...(suggestedTemplate
                          ? [
                              {
                                value: suggestedTemplate.id,
                                label: t("meeting.suggestedTemplate", {
                                  name: suggestedTemplate.name,
                                }),
                                icon: (
                                  <Sparkles
                                    className="size-3.5"
                                    strokeWidth={1.75}
                                  />
                                ),
                              },
                            ]
                          : []),
                        ...sortedTemplates
                          .filter(
                            (template) => template.id !== suggestedTemplate?.id
                          )
                          .map((template) => ({
                            value: template.id,
                            label: template.name,
                          })),
                      ]}
                    />
                  </ButtonGroup>
                ) : null}
                <div
                  role="group"
                  aria-label={t("meeting.summary")}
                  className="inline-flex h-9 w-fit items-center justify-center rounded-full border border-border/60 bg-muted/60 p-1 text-muted-foreground"
                >
                  {detail.status !== "recording" ? (
                    <Tip label={t("meeting.variantDefault")}>
                      <button
                        type="button"
                        aria-pressed={variant === "default"}
                        aria-label={t("meeting.variantDefault")}
                        onClick={() => setVariant("default")}
                        className={cn(
                          "relative inline-flex h-[calc(100%-1px)] flex-1 items-center justify-center gap-1.5 rounded-full border border-transparent px-3 py-1 text-sm font-medium whitespace-nowrap transition-all hover:text-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50",
                          variant === "default"
                            ? "bg-primary text-primary-foreground shadow-sm hover:text-primary-foreground"
                            : "text-muted-foreground"
                        )}
                      >
                        <FileText className="size-3.5" strokeWidth={1.75} />
                        {variant === "default" ? (
                          <span>{t("meeting.variantDefault")}</span>
                        ) : null}
                      </button>
                    </Tip>
                  ) : null}
                  <Tip label={t("meeting.transcript")}>
                    <button
                      type="button"
                      aria-pressed={variant === "transcript"}
                      aria-label={t("meeting.transcript")}
                      onClick={() => setVariant("transcript")}
                      className={cn(
                        "relative inline-flex h-[calc(100%-1px)] flex-1 items-center justify-center gap-1.5 rounded-full border border-transparent px-3 py-1 text-sm font-medium whitespace-nowrap transition-all hover:text-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50",
                        variant === "transcript"
                          ? "bg-primary text-primary-foreground shadow-sm hover:text-primary-foreground"
                          : "text-muted-foreground"
                      )}
                    >
                      <Quote className="size-3.5" strokeWidth={1.75} />
                      {variant === "transcript" ? (
                        <span>{t("meeting.transcript")}</span>
                      ) : null}
                    </button>
                  </Tip>
                  {detail.status !== "recording" ? (
                    <Tip label={t("meeting.variantEnhanced")}>
                      <button
                        type="button"
                        aria-pressed={variant === "enhanced"}
                        aria-label={t("meeting.variantEnhanced")}
                        onClick={() => setVariant("enhanced")}
                        className={cn(
                          "relative inline-flex h-[calc(100%-1px)] flex-1 items-center justify-center gap-1.5 rounded-full border border-transparent px-3 py-1 text-sm font-medium whitespace-nowrap transition-all hover:text-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50",
                          variant === "enhanced"
                            ? "bg-primary text-primary-foreground shadow-sm hover:text-primary-foreground"
                            : "text-muted-foreground"
                        )}
                      >
                        <Sparkles className="size-3.5" strokeWidth={1.75} />
                        {variant === "enhanced" ? (
                          <span>{t("meeting.variantEnhanced")}</span>
                        ) : null}
                      </button>
                    </Tip>
                  ) : null}
                </div>
              </span>
              {detail.status === "recording" ? (
                <Combobox
                  value={detail.language}
                  onChange={(value) => void applyRecordingLanguage(value)}
                  aria-label={t("settings.meetingLanguage")}
                  className="h-9 w-auto max-w-48 justify-start gap-1.5 rounded-full border-primary/40 bg-primary/10 px-3.5"
                  options={[
                    {
                      value: "auto",
                      label: t("meeting.languageAuto"),
                      icon: (
                        <Languages className="size-3.5" strokeWidth={1.75} />
                      ),
                    },
                    ...languages.map((entry) => ({
                      value: entry.code,
                      label: entry.label,
                      hint:
                        entry.quality === "high"
                          ? t("record.bestQuality")
                          : undefined,
                      icon: (
                        <Languages className="size-3.5" strokeWidth={1.75} />
                      ),
                    })),
                  ]}
                />
              ) : null}
              {variant === "transcript" ? (
                <span className="flex min-w-0 flex-1 items-center gap-2">
                  <span className="flex-1" />
                  {shownSegments.length > 0 ? (
                    <ExpandableSearch
                      value={transcriptQuery}
                      onChange={setTranscriptQuery}
                      placeholder={t("meeting.searchTranscript")}
                      ariaLabel={t("meeting.searchTranscript")}
                      inputRef={transcriptSearch}
                      onEnter={(shift) => stepMatch(shift ? -1 : 1)}
                      onOpenChange={setTranscriptSearchExpanded}
                      className="max-w-56"
                    />
                  ) : null}
                  {transcriptQuery.trim() ? (
                    <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">
                      {t("meeting.matches", {
                        count: matchIndexes.length,
                      })}
                    </span>
                  ) : null}
                  {!transcriptSearchExpanded ? (
                    <Tip label={t("meeting.speakers")}>
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-9 gap-1.5 rounded-full border-border/60 bg-muted/60 px-3.5"
                        onClick={() => setSpeakersOpen(true)}
                      >
                        <Users className="size-3.5" strokeWidth={1.75} />
                        {t("meeting.speakers")}
                      </Button>
                    </Tip>
                  ) : null}
                </span>
              ) : null}
              {detail.status !== "recording" && detail.segments.length === 0 ? (
                <ButtonGroup>
                  <Button
                    variant="outline"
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
                          variant="outline"
                          size="icon-sm"
                          disabled={
                            busy || pending === "export" || transcribing
                          }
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
              ) : null}
              {detail.status === "recording" && onStopRecording ? (
                <div className="group/micpill flex items-center gap-2.5 rounded-full border border-border/70 bg-muted/40 py-1 ps-1.5 pe-1">
                  <DropdownMenu>
                    <Tip label={t("record.mic")}>
                      <DropdownMenuTrigger asChild>
                        <button
                          type="button"
                          aria-label={t("record.mic")}
                          className="flex items-center gap-1 rounded-full py-0.5 ps-1.5 pe-1 transition-colors hover:bg-accent/60"
                        >
                          <LiveWaveform
                            aria-label={t("record.mic")}
                            className="h-5 w-16"
                            mode="scrolling"
                            source={combinedVisual}
                          />
                          <ChevronDown
                            className="size-3.5 text-muted-foreground opacity-0 transition-opacity group-hover/micpill:opacity-100"
                            strokeWidth={2}
                          />
                        </button>
                      </DropdownMenuTrigger>
                    </Tip>
                    <DropdownMenuContent
                      align="end"
                      side="bottom"
                      className="min-w-56"
                    >
                      <DropdownMenuLabel>{t("record.mic")}</DropdownMenuLabel>
                      <DropdownMenuCheckboxItem
                        checked={effectiveMic === null}
                        onCheckedChange={() => void switchMic(null)}
                      >
                        <span>
                          <span className="block">
                            {t("record.systemDefault")}
                          </span>
                          {microphones.data?.[0] ? (
                            <span className="block text-xs text-muted-foreground">
                              {microphones.data[0]}
                            </span>
                          ) : null}
                        </span>
                      </DropdownMenuCheckboxItem>
                      {(microphones.data ?? []).map((name) => (
                        <DropdownMenuCheckboxItem
                          key={name}
                          checked={effectiveMic === name}
                          onCheckedChange={() => void switchMic(name)}
                        >
                          {name}
                        </DropdownMenuCheckboxItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                  <span className="font-mono text-xs text-muted-foreground tabular-nums">
                    {formatTimestamp(elapsedMs)}
                  </span>
                  <Tip label={t("record.stop")}>
                    <Button
                      size="icon-sm"
                      variant="destructive"
                      className="rounded-full"
                      aria-label={t("record.stop")}
                      onClick={onStopRecording}
                    >
                      <Square className="size-3.5" strokeWidth={2} />
                    </Button>
                  </Tip>
                </div>
              ) : null}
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
                {detail.diarizationStatus === "unavailable" &&
                detail.segments.length > 0 ? (
                  <div className="mb-6 flex items-center gap-3 rounded-xl border border-border bg-muted/40 px-4 py-3">
                    <Users
                      className="size-4 shrink-0 text-muted-foreground"
                      strokeWidth={1.75}
                    />
                    <p className="flex-1 text-sm text-muted-foreground">
                      {t("meeting.speakerSeparationUnavailable")}
                    </p>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={diarizeBusy}
                      onClick={async () => {
                        setDiarizeBusy(true)
                        try {
                          setMeetingData(await api.diarizeMeeting(meetingId))
                          toast.success(t("meeting.speakerSeparationDone"))
                        } catch (failure) {
                          toast.error(t("meeting.speakerSeparationFailed"), {
                            description: String(failure),
                          })
                        } finally {
                          setDiarizeBusy(false)
                        }
                      }}
                    >
                      {diarizeBusy ? (
                        <Loader2 className="size-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="size-3.5" strokeWidth={1.75} />
                      )}
                      {t("meeting.speakerSeparationRetry")}
                    </Button>
                  </div>
                ) : null}

                <div key={variant} className="animate-rise">
                  {variant === "transcript" ? (
                    transcriptPanel
                  ) : (
                    <>
                      <Section
                        title={t("meeting.summary")}
                        actions={
                          notesSaved ? (
                            <span className="animate-rise flex items-center gap-1 text-2xs text-success">
                              <Check className="size-3" strokeWidth={2.5} />
                              {t("meeting.notesSaved")}
                            </span>
                          ) : undefined
                        }
                      >
                        {variant === "enhanced" ? (
                          <EnhancedReveal
                            key={meetingId}
                            loading={
                              !liveEnhanced &&
                              !detail.enhancedSummary &&
                              (pending === "summarize" ||
                                detail.status === "summarizing")
                            }
                          >
                            {liveEnhanced ? (
                              <div className="text-sm leading-relaxed">
                                <NoteBody source={liveEnhanced} />
                              </div>
                            ) : detail.enhancedSummary ? (
                              // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- captures a text selection, not a control click
                              <div
                                role="group"
                                className="text-sm leading-relaxed"
                                onMouseUp={capturePassage("enhanced")}
                                onKeyUp={capturePassage("enhanced")}
                              >
                                <EnhancedSources
                                  source={detail.enhancedSummary}
                                  segments={detail.segments}
                                  onJump={jumpToSegment}
                                />
                                <form
                                  className="mt-4 flex items-center gap-2 rounded-full border border-border bg-card/60 p-1.5 pl-4"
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
                                  <Wand2
                                    className="size-4 shrink-0 text-muted-foreground"
                                    strokeWidth={1.75}
                                  />
                                  <input
                                    value={reviseText}
                                    onChange={(event) =>
                                      setReviseText(event.target.value)
                                    }
                                    placeholder={t("meeting.revisePlaceholder")}
                                    aria-label={t("meeting.revisePlaceholder")}
                                    disabled={revising}
                                    className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground disabled:opacity-50"
                                  />
                                  <Tip label={t("meeting.reviseButton")}>
                                    <Button
                                      type="submit"
                                      size="icon-sm"
                                      className="rounded-full"
                                      disabled={revising || !reviseText.trim()}
                                      aria-label={t("meeting.reviseButton")}
                                    >
                                      {revising ? (
                                        <Loader2
                                          className="size-3.5 animate-spin"
                                          strokeWidth={2}
                                        />
                                      ) : (
                                        <ArrowUp
                                          className="size-3.5"
                                          strokeWidth={2}
                                        />
                                      )}
                                    </Button>
                                  </Tip>
                                </form>
                              </div>
                            ) : detail.summary ? (
                              <StreamedText
                                key={meetingId}
                                text={detail.summary}
                              />
                            ) : (
                              <p className="max-w-[72ch] text-sm leading-relaxed text-muted-foreground">
                                {t("meeting.enhancedPending")}
                              </p>
                            )}
                          </EnhancedReveal>
                        ) : detail.summary ? (
                          // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- captures a text selection, not a control click
                          <div
                            role="group"
                            onMouseUp={capturePassage("summary")}
                            onKeyUp={capturePassage("summary")}
                          >
                            {detail.status !== "recording" ? (
                              <RichNoteEditor
                                value={combinedSummary}
                                onChange={saveSummaryEdit}
                                onBlur={() => void flushSummaryEdit()}
                                placeholder={t("meeting.noSummary")}
                                showToolbar={false}
                                enableAiActions={false}
                                slashTemplates={sortedTemplates}
                                onSlashTemplate={(templateId) => {
                                  void api
                                    .setMeetingTemplate(meetingId, templateId)
                                    .catch(() => {})
                                }}
                                className="rich-editor min-h-24 text-sm outline-none"
                              />
                            ) : (
                              <StreamedText
                                key={meetingId}
                                text={detail.summary}
                              />
                            )}
                            <form
                              className="mt-4 flex items-center gap-2 rounded-full border border-border bg-card/60 p-1.5 pl-4"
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
                              <Wand2
                                className="size-4 shrink-0 text-muted-foreground"
                                strokeWidth={1.75}
                              />
                              <input
                                value={summaryReviseText}
                                onChange={(event) =>
                                  setSummaryReviseText(event.target.value)
                                }
                                placeholder={t("meeting.revisePlaceholder")}
                                aria-label={t("meeting.revisePlaceholder")}
                                disabled={revising}
                                className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground disabled:opacity-50"
                              />
                              <Tip label={t("meeting.reviseButton")}>
                                <Button
                                  type="submit"
                                  size="icon-sm"
                                  className="rounded-full"
                                  disabled={
                                    revising || !summaryReviseText.trim()
                                  }
                                  aria-label={t("meeting.reviseButton")}
                                >
                                  {revising ? (
                                    <Loader2
                                      className="size-3.5 animate-spin"
                                      strokeWidth={2}
                                    />
                                  ) : (
                                    <ArrowUp
                                      className="size-3.5"
                                      strokeWidth={2}
                                    />
                                  )}
                                </Button>
                              </Tip>
                            </form>
                          </div>
                        ) : (
                          <p className="max-w-[72ch] text-sm leading-relaxed text-muted-foreground">
                            {t("meeting.noSummary")}
                          </p>
                        )}
                      </Section>
                    </>
                  )}
                </div>
                <MeetingImages
                  meetingId={meetingId}
                  recording={
                    recordingStatus?.active === true &&
                    recordingStatus.meetingId === meetingId
                  }
                />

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
                            <li
                              key={item.id}
                              className="flex items-start gap-3"
                            >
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
          </>
        </div>
      </div>

      {passageEdit
        ? createPortal(
            <div
              role="dialog"
              aria-label={t("meeting.reviseButton")}
              className="fixed end-4 z-40 w-[min(30rem,calc(100vw-2rem))] rounded-xl border border-border bg-popover p-4 shadow-lg"
              style={{
                bottom: "calc(var(--ask-dock-height, 0px) + 1.5rem)",
              }}
            >
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                aria-label={t("common.close")}
                onClick={() => {
                  setPassageEdit(null)
                  setPassageInstruction("")
                }}
                className="absolute end-2 top-2 rounded-full"
              >
                <X className="size-4" />
              </Button>
              <p className="line-clamp-3 pe-8 text-xs leading-relaxed text-muted-foreground">
                {passageEdit.text}
              </p>
              <form
                className="mt-3"
                onSubmit={async (event) => {
                  event.preventDefault()
                  const instruction = passageInstruction.trim()
                  if (!instruction || revising) {
                    return
                  }
                  await runRevise(
                    passageEdit.kind,
                    instruction,
                    passageEdit.text
                  )
                  setPassageEdit(null)
                  setPassageInstruction("")
                }}
              >
                <div className="relative">
                  <Input
                    ref={passageInput}
                    value={passageInstruction}
                    onChange={(event) =>
                      setPassageInstruction(event.target.value)
                    }
                    placeholder={t("meeting.revisePlaceholder")}
                    aria-label={t("meeting.revisePlaceholder")}
                    disabled={revising}
                    className="pe-10"
                  />
                  <Tip label={t("meeting.reviseButton")}>
                    <Button
                      type="submit"
                      size="icon-sm"
                      className="absolute end-1 top-1/2 -translate-y-1/2 rounded-full"
                      disabled={revising || !passageInstruction.trim()}
                      aria-label={t("meeting.reviseButton")}
                    >
                      {revising ? (
                        <Loader2
                          className="size-3.5 animate-spin"
                          strokeWidth={2}
                        />
                      ) : (
                        <ArrowUp className="size-3.5" strokeWidth={2} />
                      )}
                    </Button>
                  </Tip>
                </div>
              </form>
            </div>,
            document.body
          )
        : null}
      {lastEdit
        ? createPortal(
            <div
              className="fixed left-4 z-40 flex items-center gap-2 rounded-full border border-border bg-popover px-3 py-1.5 shadow-lg"
              style={{
                bottom: "calc(var(--ask-dock-height, 0px) + 1.5rem)",
              }}
            >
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
            </div>,
            document.body
          )
        : null}

      <SpeakersDialog
        open={speakersOpen}
        onOpenChange={setSpeakersOpen}
        labels={speakerLabels(detail.segments)}
        names={detail.speakers}
        onSave={saveSpeakers}
        platformNames={detail.platformSpeakers}
        onRemember={async (_label, name) => {
          await api.enrollSpeaker(meetingId, name, true)
        }}
      />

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
  onRemember,
  platformNames,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  labels: string[]
  names: Record<string, string>
  onSave: (names: Record<string, string>) => Promise<void>
  onRemember?: (label: string, name: string) => Promise<void>
  platformNames?: string[]
}) {
  const { t } = useTranslation()
  const [draft, setDraft] = useState<Record<string, string>>(names)
  const [saving, setSaving] = useState(false)
  const [confirmLabel, setConfirmLabel] = useState<string | null>(null)
  const [remembering, setRemembering] = useState(false)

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
              {platformNames && platformNames.length > 0 ? (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {platformNames
                    .filter((name) => !Object.values(draft).includes(name))
                    .map((name) => (
                      <button
                        key={name}
                        type="button"
                        onClick={() => setDraft({ ...draft, [label]: name })}
                        className="rounded-full border border-border/70 bg-muted/40 px-2.5 py-1 text-xs transition-colors hover:bg-accent"
                      >
                        {name}
                      </button>
                    ))}
                </div>
              ) : null}
              {onRemember ? (
                confirmLabel === label ? (
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <p className="w-full text-xs text-muted-foreground">
                      {t("meeting.rememberVoiceConfirm", {
                        name: draft[label]?.trim() || label,
                      })}
                    </p>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setConfirmLabel(null)}
                    >
                      {t("common.cancel")}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      disabled={remembering}
                      onClick={async () => {
                        setRemembering(true)
                        try {
                          await onRemember(label, draft[label]?.trim() || label)
                          toast.success(t("meeting.rememberVoiceDone"))
                          setConfirmLabel(null)
                        } catch (failure) {
                          toast.error(t("meeting.rememberVoiceFailed"), {
                            description: String(failure),
                          })
                        } finally {
                          setRemembering(false)
                        }
                      }}
                    >
                      {t("meeting.rememberVoice")}
                    </Button>
                  </div>
                ) : (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="mt-1 h-7 px-2 text-xs"
                    onClick={() => setConfirmLabel(label)}
                  >
                    {t("meeting.rememberVoice")}
                  </Button>
                )
              ) : null}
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
