import { useCallback, useEffect, useRef, useState } from "react"
import {
  X,
  CalendarDays,
  Cloud,
  Brain,
  Computer,
  Loader2,
  Mic,
  Radio,
  RefreshCw,
  CheckCircle2,
  CloudUpload,
  ExternalLink,
  FileDown,
  FolderOpen,
  Monitor,
  Moon,
  Plus,
  RefreshCcw,
  RotateCcw,
  Sun,
  Trash2,
  Upload,
} from "lucide-react"
import { toast } from "sonner"
import {
  siGithub,
  siGooglecalendar,
  siHuggingface,
  siIcloud,
  siInstagram,
  siOnnx,
  siSqlite,
} from "simple-icons"
import { useTranslation } from "react-i18next"

import { OataraMark } from "@/components/oatara-mark"
import { useTheme } from "@/components/theme-provider"
import { Dialogs } from "@wailsio/runtime"

import {
  AcpMark,
  BrandIcon,
  CalendarSourceMark,
  HandyMark,
  MeetingAppMark,
  ModelMark,
  StorageMark,
} from "@/components/brand-icon"
import { AnalyticsTab } from "@/components/settings-analytics"
import { AsrModelsList } from "@/components/asr-market"
import { Group } from "@/components/settings-group"
import { SettingsTemplatesTab } from "@/components/settings-templates"
import { SettingsDictationTab } from "@/components/settings-dictation"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { ButtonGroup } from "@/components/ui/button-group"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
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
import { Checkbox } from "@/components/ui/checkbox"
import { Combobox, type ComboboxOption } from "@/components/ui/combobox"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Progress } from "@/components/ui/progress"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { useHotkeys } from "@/hooks/use-hotkeys"
import { useQuery } from "@/hooks/use-query"
import { UI_LANGUAGES } from "@/i18n"
import { AiProviderFields } from "@/components/ai-provider-fields"
import { ModelPanel } from "@/components/model-panel"
import { InfoArt } from "@/components/info-art"
import { InfoPopover } from "@/components/info-popover"
import { OcrSetup } from "@/components/ocr-setup"
import { formatBytes, formatDate } from "@/lib/format"
import { api, events } from "@/lib/api"
import { cancelDelayedToast, toastSuccessDelayed } from "@/lib/toast-delay"
import { cn, isDownloadCancelled } from "@/lib/utils"
import type {
  AudioModelStatus,
  BackupResult,
  CalendarInfo,
  CustomModel,
  Family,
  FamilyStatus,
  Language,
  RestoreOutcome,
  SemanticProgress,
  Settings,
  UpdateCheck,
} from "@/lib/types"
import { applyAgentSelection, applyProviderSelection } from "@/lib/ai"

interface SettingsViewProps {
  settings: Settings
  languages: Language[]
  platform: string
  onSave: (next: Settings) => Promise<Settings>
  onRestartSetup: () => void
}

const FAMILY_OPTIONS: { value: string; label: string }[] = [
  { value: "auto", label: "Automatic (per language)" },
  { value: "parakeet", label: "NVIDIA Parakeet v3" },
  { value: "sense_voice", label: "SenseVoice" },
  { value: "whisper", label: "Whisper small (fast)" },
  { value: "whisper_medium", label: "Whisper medium (accurate)" },
  { value: "cohere_transcribe", label: "Cohere Transcribe (14 languages)" },
  { value: "cohere_nano", label: "Cohere Transcribe 2.0 Nano" },
  { value: "canary_flash", label: "NVIDIA Canary 180M Flash" },
  { value: "whisper_tiny", label: "Whisper tiny (fastest)" },
  { value: "whisper_base", label: "Whisper base" },
  { value: "whisper_large", label: "Whisper large v3 (accurate)" },
  { value: "whisper_turbo", label: "Whisper large turbo" },
  { value: "distil_whisper", label: "Distil-Whisper large v3" },
  { value: "parakeet_v2", label: "NVIDIA Parakeet v2" },
  { value: "moonshine_tiny", label: "Moonshine tiny (English)" },
  { value: "qwen3_asr", label: "Qwen3-ASR 0.6B" },
  { value: "paraformer", label: "FunASR Paraformer (English)" },
]

function familyOptions(models: FamilyStatus[]): ComboboxOption[] {
  const installed = models.filter((model) => model.installed)
  const installedByFamily = new Map(
    installed.map((model) => [model.family, model])
  )
  const known = new Set(FAMILY_OPTIONS.map((option) => option.value))
  const options = FAMILY_OPTIONS.filter(
    (option) =>
      option.value === "auto" ||
      installed.some((model) => model.family === option.value)
  ).map((option) => {
    const model = installedByFamily.get(option.value as Family)
    const label =
      model && option.value !== "auto"
        ? (model.installedLabel ?? option.label)
        : option.label
    return {
      ...option,
      label,
      icon: <ModelMark family={option.value} className="size-3.5" />,
    }
  })
  for (const model of installed) {
    if (!known.has(model.family)) {
      options.push({
        value: model.family,
        label: model.installedLabel ?? model.label ?? model.family,
        icon: <ModelMark family={model.family} className="size-3.5" />,
      })
    }
  }
  return options.length > 1
    ? options
    : [
        {
          value: "auto",
          label: "Automatic (per language)",
          icon: <ModelMark family="auto" className="size-3.5" />,
        },
      ]
}

// simple-icons dropped LinkedIn, so its glyph path lives here verbatim
// (the pre-removal simple-icons path, viewBox 0 0 24 24).
const LINKEDIN_PATH =
  "M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433c-1.144 0-2.063-.926-2.063-2.065 0-1.138.92-2.063 2.063-2.063 1.14 0 2.064.925 2.064 2.063 0 1.139-.925 2.065-2.064 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z"

const ABOUT_LINKS = [
  {
    label: "GitHub",
    href: "https://github.com/KurutoDenzeru",
    path: siGithub.path,
  },
  {
    label: "LinkedIn",
    href: "https://www.linkedin.com/in/KurtCalacday",
    path: LINKEDIN_PATH,
  },
  {
    label: "Instagram",
    href: "https://www.instagram.com/krtclcdy",
    path: siInstagram.path,
  },
] as const

const SETTINGS_TABS = [
  "general",
  "dictation",
  "models",
  "calendar",
  "templates",
  "speakers",
  "backup",
  "analytics",
  "appearance",
  "about",
] as const

type SettingsTab = (typeof SETTINGS_TABS)[number]

const TAB_STORAGE_KEY = "oatara:settings-tab"

export function SettingsView({
  settings,
  languages,
  onSave,
  onRestartSetup,
}: SettingsViewProps) {
  const { t } = useTranslation()
  const { theme, setTheme } = useTheme()
  const models = useQuery(api.models, [])
  const enrolled = useQuery(api.enrolledSpeakers, [])
  const calendar = useQuery(api.calendarStatus, [])
  const calendarList = useQuery(api.calendarCalendars, [])
  const reloadCalendar = calendar.reload
  const reloadCalendarList = calendarList.reload
  const modelsPath = useQuery(api.modelsRootPath, [])
  const audioModels = useQuery(api.audioModelsStatus, [])
  const [audioModelBusy, setAudioModelBusy] = useState<string | null>(null)
  const [audioProgress, setAudioProgress] = useState<
    Record<string, { done: number; total: number }>
  >({})
  const [audioRemove, setAudioRemove] = useState<AudioModelStatus | null>(null)
  const installAudioModel = async (role: string) => {
    setAudioModelBusy(role)
    try {
      await api.downloadAudioModel(role)
      audioModels.reload()
      toast.success("Audio model installed")
    } catch (failure) {
      audioModels.reload()
      setAudioProgress((current) => {
        const next = { ...current }
        delete next[role]
        return next
      })
      if (!isDownloadCancelled(failure)) {
        toast.error("Could not install audio model", {
          description: String(failure),
        })
      }
    } finally {
      setAudioModelBusy(null)
    }
  }
  const cancelAudioModel = async (role: string) => {
    try {
      await api.cancelAudioModelDownload(role)
    } catch (failure) {
      toast.error("Could not cancel audio download", {
        description: String(failure),
      })
    }
  }
  const toggleAudioPause = async (model: AudioModelStatus) => {
    try {
      if (model.paused) {
        await api.resumeAudioModelDownload(model.role)
      } else {
        await api.pauseAudioModelDownload(model.role)
      }
      audioModels.reload()
    } catch (failure) {
      toast.error("Could not update audio download", {
        description: String(failure),
      })
    }
  }
  const removeAudioModel = async (role: string) => {
    setAudioModelBusy(role)
    try {
      await api.removeAudioModel(role)
      setAudioRemove(null)
      audioModels.reload()
      toast.success("Audio model removed")
    } catch (failure) {
      toast.error("Could not remove audio model", {
        description: String(failure),
      })
    } finally {
      setAudioModelBusy(null)
    }
  }
  const microphones = useQuery(api.microphones, [])
  const version = useQuery(api.appVersion, [])
  const backupFolders = useQuery(api.backupFolders, [])
  const templateList = useQuery(api.templates, [])
  const icsStatusQuery = useQuery(api.icsFeedStatuses, [])
  const icsErrors = new Map(
    (icsStatusQuery.data ?? [])
      .filter((status) => !status.ok && status.error)
      .map((status) => [status.id, status.error])
  )
  const [draft, setDraft] = useState<Settings>(settings)
  const modelFamilyOptions = familyOptions(models.data ?? [])
  const modelFamilyValue = modelFamilyOptions.some(
    (option) => option.value === draft.forceFamily
  )
    ? (draft.forceFamily ?? "auto")
    : "auto"
  // The payload of the last successful write. Comparing it to the draft is how
  // the autosave knows whether anything still needs to go out.
  const lastSaved = useRef(JSON.stringify(settings))
  const draftRef = useRef(draft)
  const saveTimerRef = useRef<number | undefined>(undefined)
  const persistRef = useRef<(next: Settings) => Promise<void>>(async () => {})
  const [error, setError] = useState<string | null>(null)
  const [installing, setInstalling] = useState<{
    family: string
    done: number
    total: number
    speedBps: number
    phase?: string
  } | null>(null)
  const installSample = useRef<{
    family: string
    done: number
    at: number
    ema: number
  } | null>(null)
  const [testingAi, setTestingAi] = useState(false)
  const [aiTest, setAiTest] = useState<{ ok: boolean; text: string } | null>(
    null
  )
  const [icsName, setIcsName] = useState("")
  const [icsURL, setIcsURL] = useState("")
  const [icsBusy, setIcsBusy] = useState(false)
  const addICS = async () => {
    setIcsBusy(true)
    try {
      const next = await api.addICSCalendar(icsName.trim(), icsURL.trim())
      setDraft((prev) => ({ ...prev, icsCalendars: next }))
      setIcsName("")
      setIcsURL("")
    } catch (failure) {
      toast.error(String(failure).replace(/^RuntimeError:\s*/, ""))
    } finally {
      setIcsBusy(false)
    }
  }
  const removeICS = async (id: string) => {
    try {
      const next = await api.removeICSCalendar(id)
      setDraft((prev) => ({ ...prev, icsCalendars: next }))
    } catch (failure) {
      toast.error(String(failure).replace(/^RuntimeError:\s*/, ""))
    }
  }
  const [uninstall, setUninstall] = useState<FamilyStatus | null>(null)
  const [uninstalling, setUninstalling] = useState(false)
  const [customRemove, setCustomRemove] = useState<CustomModel | null>(null)
  const [calendarBusy, setCalendarBusy] = useState(false)
  const [backupBusy, setBackupBusy] = useState(false)
  const [backupResult, setBackupResult] = useState<BackupResult | null>(null)
  const [update, setUpdate] = useState<UpdateCheck | null>(null)
  const [updateBusy, setUpdateBusy] = useState(false)
  const [restorePath, setRestorePath] = useState<string | null>(null)
  const [restorePassphrase, setRestorePassphrase] = useState("")
  const [restoring, setRestoring] = useState(false)
  const [restoreOutcome, setRestoreOutcome] = useState<RestoreOutcome | null>(
    null
  )
  const [semantic, setSemantic] = useState<SemanticProgress | null>(null)
  const [tab, setTab] = useState<SettingsTab>(() => {
    const stored = window.localStorage.getItem(TAB_STORAGE_KEY)
    return SETTINGS_TABS.includes(stored as SettingsTab)
      ? (stored as SettingsTab)
      : "general"
  })

  useEffect(() => {
    window.localStorage.setItem(TAB_STORAGE_KEY, tab)
  }, [tab])
  useEffect(() => {
    const onTab = (event: Event) => {
      const detail = (event as CustomEvent<string>).detail
      if (SETTINGS_TABS.includes(detail as SettingsTab)) {
        setTab(detail as SettingsTab)
      }
    }
    window.addEventListener(TAB_STORAGE_KEY, onTab)
    return () => window.removeEventListener(TAB_STORAGE_KEY, onTab)
  }, [])

  useEffect(() => {
    if (tab !== "calendar") {
      return
    }
    const refetch = () => {
      reloadCalendar()
      reloadCalendarList()
    }
    reloadCalendar()
    const timer = window.setInterval(() => {
      if (calendar.data?.state !== "granted") {
        reloadCalendar()
      }
    }, 1500)
    window.addEventListener("focus", refetch)
    document.addEventListener("visibilitychange", refetch)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener("focus", refetch)
      document.removeEventListener("visibilitychange", refetch)
    }
  }, [calendar.data?.state, reloadCalendar, reloadCalendarList, tab])
  useEffect(() => {
    if (tab === "calendar" && calendar.data?.state === "granted") {
      reloadCalendarList()
    }
  }, [calendar.data?.state, reloadCalendarList, tab])

  useEffect(() => {
    const unlisten = events.modelProgress((payload) => {
      if (payload.family.startsWith("audio:")) {
        const role = payload.family.slice("audio:".length)
        setAudioProgress((current) => ({
          ...current,
          [role]: { done: payload.done, total: payload.total },
        }))
        return
      }
      const now = performance.now()
      const prev = installSample.current
      let ema = prev?.family === payload.family ? prev.ema : 0
      if (
        prev &&
        prev.family === payload.family &&
        now > prev.at &&
        payload.done >= prev.done
      ) {
        const instant = ((payload.done - prev.done) * 1000) / (now - prev.at)
        ema = prev.ema > 0 ? prev.ema * 0.7 + instant * 0.3 : instant
      }
      installSample.current = {
        family: payload.family,
        done: payload.done,
        at: now,
        ema,
      }
      setInstalling({
        family: payload.family,
        done: payload.done,
        total: payload.total,
        speedBps: ema,
        phase: payload.phase ?? "download",
      })
    })
    return () => {
      void unlisten.then((stop) => stop())
    }
  }, [])

  // Opening Settings is a good moment to catch up; the pass is idempotent.
  useEffect(() => {
    api.indexSemantics().catch(() => {})
  }, [])

  // The vector index builds in the background; the page mirrors its progress.
  useEffect(() => {
    let alive = true
    api.semanticProgress().then(
      (value) => {
        if (alive) {
          setSemantic(value)
        }
      },
      () => {}
    )
    const unlisten = events.semanticProgress((payload) => setSemantic(payload))
    return () => {
      alive = false
      void unlisten.then((stop) => stop())
    }
  }, [])

  const persist = useCallback(
    async (next: Settings) => {
      const payload = JSON.stringify(next)
      setError(null)
      try {
        await onSave(next)
        lastSaved.current = payload
        // Delayed, so a typed URL stays quiet while typing continues.
        toastSuccessDelayed(t("settings.saved"), { id: "settings-saved" })
      } catch (failure) {
        setError(String(failure))
        cancelDelayedToast()
        toast.error(t("settings.saveFailed"), {
          id: "settings-saved",
          description: String(failure),
        })
      }
    },
    [onSave, t]
  )

  const flush = useCallback(() => {
    const current = draftRef.current
    if (JSON.stringify(current) === lastSaved.current) {
      return
    }
    void persistRef.current(current)
  }, [])

  useEffect(() => {
    draftRef.current = draft
  }, [draft])

  useEffect(() => {
    persistRef.current = persist
  }, [persist])

  // Every field saves itself after the typing stops for half a second.
  useEffect(() => {
    if (JSON.stringify(draft) === lastSaved.current) {
      return
    }
    const handle = window.setTimeout(() => {
      saveTimerRef.current = undefined
      flush()
    }, 500)
    saveTimerRef.current = handle
    return () => {
      window.clearTimeout(handle)
      if (saveTimerRef.current === handle) {
        saveTimerRef.current = undefined
      }
    }
  }, [draft, flush])

  // Leaving the page must not drop the last edit.
  useEffect(
    () => () => {
      if (saveTimerRef.current !== undefined) {
        window.clearTimeout(saveTimerRef.current)
        saveTimerRef.current = undefined
      }
      flush()
    },
    [flush]
  )

  useHotkeys(
    [
      {
        combo: "mod+s",
        allowInInput: true,
        run: () => {
          if (saveTimerRef.current !== undefined) {
            window.clearTimeout(saveTimerRef.current)
            saveTimerRef.current = undefined
          }
          flush()
        },
      },
    ],
    true
  )

  const install = useCallback(
    async (family: Family) => {
      setError(null)
      installSample.current = null
      setInstalling({
        family,
        done: 0,
        total: 0,
        speedBps: 0,
        phase: "download",
      })
      try {
        models.setData(await api.installModel(family))
        toast.success(t("settings.installDone"))
      } catch (failure) {
        if (!isDownloadCancelled(failure)) {
          setError(String(failure))
          toast.error(t("settings.installFailed"), {
            description: String(failure),
          })
        }
      } finally {
        setInstalling(null)
      }
    },
    [models, t]
  )

  const removeModel = useCallback(async () => {
    if (!uninstall) {
      return
    }
    setError(null)
    setUninstalling(true)
    try {
      models.setData(await api.uninstallModel(uninstall.family))
      toast.success(t("settings.uninstallDone"))
      setUninstall(null)
    } catch (failure) {
      setError(String(failure))
      toast.error(t("settings.saveFailed"), {
        description: String(failure),
      })
    } finally {
      setUninstalling(false)
    }
  }, [models, t, uninstall])

  // A control that should not wait for the debounce.
  const saveImmediate = useCallback(
    async (patch: Partial<Settings>) => {
      const next = { ...draft, ...patch }
      setDraft(next)
      await persist(next)
    },
    [draft, persist]
  )

  const addCustomModel = useCallback(
    async (folder: boolean) => {
      try {
        const selected = await Dialogs.OpenFile({
          Title: folder ? "Choose model folder" : "Choose model file",
          CanChooseDirectories: folder,
          Filters: folder
            ? undefined
            : [
                {
                  DisplayName: "Speech model",
                  Pattern: "*.gguf;*.bin;*.nemo",
                },
              ],
        })
        const [first] = selected
        if (typeof first !== "string") {
          return
        }
        const model = await api.inspectCustomModel(first)
        const next = {
          ...draft,
          customModels: [
            ...(draft.customModels ?? []).filter(
              (item) => item.path !== model.path
            ),
            model,
          ],
          activeCustomModel: model.id,
        }
        setDraft(next)
        await persist(next)
        toast.success("Model added and selected")
      } catch (failure) {
        toast.error("Could not add model", {
          description: String(failure),
        })
      }
    },
    [draft, persist]
  )

  const removeCustomModel = useCallback(
    async (model: CustomModel) => {
      const next = {
        ...draft,
        customModels: (draft.customModels ?? []).filter(
          (item) => item.id !== model.id
        ),
        activeCustomModel:
          draft.activeCustomModel === model.id ? "" : draft.activeCustomModel,
      }
      setDraft(next)
      setCustomRemove(null)
      await persist(next)
      toast.success("Model removed")
    },
    [draft, persist]
  )

  const connectCalendar = useCallback(async () => {
    setError(null)
    setCalendarBusy(true)
    const toastId = toast.loading(t("settings.calendarRequesting"))
    try {
      const next = await api.requestCalendarAccess()
      calendar.setData(next)
      calendarList.reload()
      if (next.state === "granted") {
        toast.success(t("settings.calendarConnected"), { id: toastId })
      } else if (next.state === "notDetermined") {
        toast.error(t("settings.calendarNoBundle"), { id: toastId })
      } else {
        toast.error(t("settings.calendarDenied"), { id: toastId })
      }
    } catch (failure) {
      setError(String(failure))
      toast.error(t("settings.calendarDenied"), {
        id: toastId,
        description: String(failure),
      })
    } finally {
      setCalendarBusy(false)
    }
  }, [calendar, calendarList, t])

  const runAiTest = useCallback(async () => {
    setTestingAi(true)
    setAiTest(null)
    try {
      const answer = await api.testAi(draft)
      setAiTest({ ok: true, text: `${t("settings.aiTestOk")}: ${answer}` })
      toast.success(t("settings.aiTestOk"), { description: answer })
    } catch (failure) {
      setAiTest({ ok: false, text: String(failure) })
      toast.error(t("settings.aiTestFailed"), {
        description: String(failure),
      })
    } finally {
      setTestingAi(false)
    }
  }, [draft, t])

  const allCalendarIds = (calendarList.data ?? []).map((entry) => entry.id)
  const selectedCalendarIds = draft.calendarIds ?? allCalendarIds

  const themeOptions = [
    {
      value: "system" as const,
      label: t("settings.themeSystem"),
      icon: Monitor,
    },
    { value: "light" as const, label: t("settings.themeLight"), icon: Sun },
    { value: "dark" as const, label: t("settings.themeDark"), icon: Moon },
  ]

  const accentOptions = [
    { id: "ink", label: t("settings.accentInk"), swatch: "#2b2a27" },
    { id: "sage", label: t("settings.accentSage"), swatch: "#4f7a5a" },
    { id: "ocean", label: t("settings.accentOcean"), swatch: "#3f6e9e" },
    { id: "amber", label: t("settings.accentAmber"), swatch: "#a97318" },
    { id: "plum", label: t("settings.accentPlum"), swatch: "#7c4b76" },
  ]

  const fontSizes = [
    { id: "small", label: t("settings.textSmall") },
    { id: "default", label: t("settings.textDefault") },
    { id: "large", label: t("settings.textLarge") },
    { id: "xlarge", label: t("settings.textXlarge") },
  ]

  const patchBackup = useCallback((patch: Partial<Settings["backup"]>) => {
    setDraft((current) => ({
      ...current,
      backup: { ...current.backup, ...patch },
    }))
  }, [])

  const chooseBackupFolder = useCallback(async () => {
    const selected = await Dialogs.OpenFile({
      Title: t("settings.backupChooseFolder"),
      CanChooseDirectories: true,
      CanCreateDirectories: true,
    })
    const [first] = selected
    if (typeof first === "string") {
      patchBackup({ folder: first })
    }
  }, [patchBackup, t])

  const runBackup = useCallback(async () => {
    setBackupBusy(true)
    setBackupResult(null)
    setError(null)
    try {
      const saved = await onSave(draft)
      const result = await api.backupNow(saved)
      setBackupResult(result)
      const next = {
        ...saved,
        backup: {
          ...saved.backup,
          lastBackupAt: result.createdAt,
          lastBackupDetail: result.location,
        },
      }
      lastSaved.current = JSON.stringify(next)
      setDraft(next)
      toast.success(t("settings.backupDone"), {
        description: result.location,
      })
    } catch (failure) {
      setError(String(failure))
      toast.error(t("settings.saveFailed"), {
        description: String(failure),
      })
    } finally {
      setBackupBusy(false)
    }
  }, [draft, onSave, t])

  const chooseRestore = useCallback(async () => {
    const selected = await Dialogs.OpenFile({
      Title: t("settings.backupChooseFile"),
      Filters: [{ DisplayName: "Oatara backup", Pattern: "*.zip" }],
    })
    const [first] = selected
    if (typeof first === "string") {
      setRestorePath(first)
    }
  }, [t])

  const confirmRestore = useCallback(async () => {
    if (!restorePath) {
      return
    }
    setRestoring(true)
    setRestoreOutcome(null)
    setError(null)
    try {
      const outcome = await api.restoreBackup(
        restorePath,
        restorePassphrase || undefined
      )
      setRestoreOutcome(outcome)
      setRestorePath(null)
      toast.success(
        t("settings.backupRestored", {
          imported: outcome.imported,
          skipped: outcome.skipped,
        })
      )
    } catch (failure) {
      setError(String(failure))
      toast.error(t("settings.saveFailed"), {
        description: String(failure),
      })
    } finally {
      setRestoring(false)
    }
  }, [restorePath, restorePassphrase, t])

  const backupDestinations: {
    id: Settings["backup"]["destination"]
    label: string
    hint: string
  }[] = [
    {
      id: "folder",
      label: t("settings.backupFolderOption"),
      hint: t("settings.backupFolderOptionHint"),
    },
    {
      id: "webdav",
      label: t("settings.backupWebdavOption"),
      hint: t("settings.backupWebdavOptionHint"),
    },
    {
      id: "s3",
      label: t("settings.backupS3Option"),
      hint: t("settings.backupS3OptionHint"),
    },
    {
      id: "github",
      label: t("settings.backupGithubOption"),
      hint: t("settings.backupGithubOptionHint"),
    },
  ]

  const languageOptions = [
    { value: "auto", label: t("meeting.languageAuto") },
    ...languages.map((language) => ({
      value: language.code,
      label: language.label,
      hint:
        language.quality === "medium" ? t("settings.mediumQuality") : undefined,
    })),
  ]
  const summaryOverride = (draft.summaryLanguage ?? "auto") !== "auto"

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="animate-rise mx-auto w-full max-w-3xl px-6 pt-2 pb-6">
          <div className="flex flex-col gap-8">
            <div
              key={tab}
              role="tabpanel"
              id={`settings-panel-${tab}`}
              aria-label={t("settings.title")}
              className="animate-rise w-full min-w-0"
            >
              {tab === "general" ? (
                <div className="flex flex-col gap-4">
                  <Group title={t("settings.languageGroup")}>
                    <div className="space-y-5">
                      <Field>
                        <FieldLabel htmlFor="ui-language">
                          {t("settings.uiLanguage")}
                        </FieldLabel>
                        <Combobox
                          id="ui-language"
                          value={draft.uiLanguage}
                          onChange={(value) =>
                            setDraft({ ...draft, uiLanguage: value })
                          }
                          options={UI_LANGUAGES.map((language) => ({
                            value: language.code,
                            label: language.label,
                          }))}
                          aria-label={t("settings.uiLanguage")}
                        />
                      </Field>

                      <Field>
                        <FieldLabel htmlFor="meeting-language">
                          {t("settings.speechLanguage")}
                        </FieldLabel>
                        <Combobox
                          id="meeting-language"
                          value={draft.meetingLanguage}
                          onChange={(value) =>
                            setDraft({ ...draft, meetingLanguage: value })
                          }
                          options={languageOptions}
                          aria-label={t("settings.speechLanguage")}
                        />
                        <FieldDescription>
                          {t("settings.speechLanguageHint")}
                        </FieldDescription>
                      </Field>

                      <label className="flex items-start justify-between gap-4 border-t border-border/60 pt-4">
                        <span>
                          <span className="block text-sm font-medium">
                            {t("settings.summaryOverride")}
                          </span>
                          <span className="block text-xs leading-relaxed text-muted-foreground">
                            {t("settings.summaryLanguageHint")}
                          </span>
                        </span>
                        <Switch
                          aria-label={t("settings.summaryOverride")}
                          checked={summaryOverride}
                          onCheckedChange={(value) =>
                            setDraft({
                              ...draft,
                              summaryLanguage: value
                                ? draft.meetingLanguage || "en"
                                : "auto",
                            })
                          }
                        />
                      </label>
                      {summaryOverride ? (
                        <Field>
                          <FieldLabel htmlFor="summary-language">
                            {t("settings.summaryLanguage")}
                          </FieldLabel>
                          <Combobox
                            id="summary-language"
                            value={draft.summaryLanguage || "auto"}
                            onChange={(value) =>
                              setDraft({ ...draft, summaryLanguage: value })
                            }
                            options={languages.map((entry) => ({
                              value: entry.code,
                              label: entry.label,
                            }))}
                            aria-label={t("settings.summaryLanguage")}
                          />
                        </Field>
                      ) : null}
                    </div>
                  </Group>

                  <Group title={t("settings.words")}>
                    <div className="space-y-5">
                      <Field>
                        <FieldLabel>{t("settings.dictionary")}</FieldLabel>
                        <FieldDescription>
                          {t("settings.dictionaryHint")}
                        </FieldDescription>
                        <div className="space-y-2">
                          {(draft.jargon ?? []).map((entry, index) => {
                            const cut = entry.indexOf("=")
                            const wrong = cut >= 0 ? entry.slice(0, cut) : ""
                            const right =
                              cut >= 0 ? entry.slice(cut + 1) : entry
                            const setEntry = (next: string) =>
                              setDraft({
                                ...draft,
                                jargon: (draft.jargon ?? []).map((item, i) =>
                                  i === index ? next : item
                                ),
                              })
                            return (
                              <div
                                key={index}
                                className="flex items-center gap-2"
                              >
                                <Input
                                  aria-label={t("settings.heard")}
                                  placeholder={t("settings.heard")}
                                  value={wrong}
                                  onChange={(event) =>
                                    setEntry(
                                      event.target.value
                                        ? `${event.target.value}=${right}`
                                        : right
                                    )
                                  }
                                  className="flex-1"
                                />
                                <span
                                  aria-hidden
                                  className="text-muted-foreground"
                                >
                                  →
                                </span>
                                <Input
                                  aria-label={t("settings.display")}
                                  placeholder={t("settings.display")}
                                  value={right}
                                  onChange={(event) =>
                                    setEntry(
                                      wrong
                                        ? `${wrong}=${event.target.value}`
                                        : event.target.value
                                    )
                                  }
                                  className="flex-1"
                                />
                                <button
                                  type="button"
                                  aria-label={t("common.clear")}
                                  onClick={() =>
                                    setDraft({
                                      ...draft,
                                      jargon: (draft.jargon ?? []).filter(
                                        (_, i) => i !== index
                                      ),
                                    })
                                  }
                                  className="flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                                >
                                  <X className="size-3.5" strokeWidth={2} />
                                </button>
                              </div>
                            )
                          })}
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="-ms-2"
                            onClick={() =>
                              setDraft({
                                ...draft,
                                jargon: [...(draft.jargon ?? []), ""],
                              })
                            }
                          >
                            <Plus className="size-3.5" strokeWidth={1.75} />
                            {t("settings.addTerm")}
                          </Button>
                        </div>
                      </Field>
                      <ButtonGroup className="pt-1">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            const payload = JSON.stringify(
                              {
                                jargon: draft.jargon ?? [],
                                introductions: draft.introductions ?? [],
                                dictationSnippets:
                                  draft.dictationSnippets ?? [],
                              },
                              null,
                              2
                            )
                            void api
                              .saveText(
                                "oatara-dictionary.json",
                                payload,
                                "json"
                              )
                              .then((path) => {
                                if (path) {
                                  toast.success(
                                    t("settings.dictionaryExported")
                                  )
                                }
                              })
                              .catch(() =>
                                toast.error(
                                  t("settings.dictionaryImportFailed")
                                )
                              )
                          }}
                        >
                          <FileDown className="size-3.5" strokeWidth={1.75} />
                          {t("settings.dictionaryExport")}
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            const input = document.createElement("input")
                            input.type = "file"
                            input.accept = ".json"
                            input.onchange = () => {
                              const file = input.files?.[0]
                              if (!file) return
                              const reader = new FileReader()
                              reader.onload = () => {
                                try {
                                  const parsed = JSON.parse(
                                    reader.result as string
                                  )
                                  setDraft({
                                    ...draft,
                                    jargon: Array.isArray(parsed.jargon)
                                      ? parsed.jargon
                                      : draft.jargon,
                                    introductions: Array.isArray(
                                      parsed.introductions
                                    )
                                      ? parsed.introductions
                                      : draft.introductions,
                                    dictationSnippets: Array.isArray(
                                      parsed.dictationSnippets
                                    )
                                      ? parsed.dictationSnippets
                                      : draft.dictationSnippets,
                                  })
                                  toast.success(
                                    t("settings.dictionaryImported")
                                  )
                                } catch {
                                  toast.error(
                                    t("settings.dictionaryImportFailed")
                                  )
                                }
                              }
                              reader.readAsText(file)
                            }
                            input.click()
                          }}
                        >
                          <Upload className="size-3.5" strokeWidth={1.75} />
                          {t("settings.dictionaryImport")}
                        </Button>
                      </ButtonGroup>
                      <Field>
                        <FieldLabel>{t("settings.introductions")}</FieldLabel>
                        <FieldDescription>
                          {t("settings.introductionsHint")}
                        </FieldDescription>
                        <div className="space-y-2">
                          {(draft.introductions ?? []).map((intro, index) => (
                            <div
                              key={index}
                              className="flex items-center gap-2"
                            >
                              <Input
                                aria-label={t("settings.introPhrase")}
                                placeholder={t("settings.introPhrase")}
                                value={intro.phrase}
                                onChange={(event) =>
                                  setDraft({
                                    ...draft,
                                    introductions: (
                                      draft.introductions ?? []
                                    ).map((item, i) =>
                                      i === index
                                        ? {
                                            ...item,
                                            phrase: event.target.value,
                                          }
                                        : item
                                    ),
                                  })
                                }
                                className="flex-1"
                              />
                              <span
                                aria-hidden
                                className="text-muted-foreground"
                              >
                                →
                              </span>
                              <Input
                                aria-label={t("settings.introName")}
                                placeholder={t("settings.introName")}
                                value={intro.name}
                                onChange={(event) =>
                                  setDraft({
                                    ...draft,
                                    introductions: (
                                      draft.introductions ?? []
                                    ).map((item, i) =>
                                      i === index
                                        ? { ...item, name: event.target.value }
                                        : item
                                    ),
                                  })
                                }
                                className="flex-1"
                              />
                              <button
                                type="button"
                                aria-label={t("common.clear")}
                                onClick={() =>
                                  setDraft({
                                    ...draft,
                                    introductions: (
                                      draft.introductions ?? []
                                    ).filter((_, i) => i !== index),
                                  })
                                }
                                className="flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                              >
                                <X className="size-3.5" strokeWidth={2} />
                              </button>
                            </div>
                          ))}
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="-ms-2"
                            onClick={() =>
                              setDraft({
                                ...draft,
                                introductions: [
                                  ...(draft.introductions ?? []),
                                  { phrase: "", name: "" },
                                ],
                              })
                            }
                          >
                            <Plus className="size-3.5" strokeWidth={1.75} />
                            {t("settings.addIntroduction")}
                          </Button>
                        </div>
                      </Field>
                    </div>
                  </Group>

                  <Group title={t("settings.transcriptionGroup")}>
                    <div className="space-y-5">
                      <Field>
                        <FieldLabel htmlFor="model-family">
                          {t("record.asrModel")}
                        </FieldLabel>
                        <Combobox
                          id="model-family"
                          value={modelFamilyValue}
                          onChange={(value) =>
                            setDraft({
                              ...draft,
                              forceFamily:
                                value === "auto" ? null : (value as Family),
                            })
                          }
                          options={modelFamilyOptions}
                          aria-label={t("record.asrModel")}
                        />
                        <FieldDescription>
                          {t("settings.modelFamilyHint")}
                        </FieldDescription>
                      </Field>

                      <label className="flex items-center justify-between gap-4 border-t border-border/60 pt-4">
                        <span>
                          <span className="block text-sm font-medium">
                            {t("settings.live")}
                          </span>
                          <span className="block text-xs text-muted-foreground">
                            {t("settings.liveHint")}
                          </span>
                        </span>
                        <Switch
                          aria-label={t("settings.live")}
                          checked={draft.liveTranscript}
                          onCheckedChange={(value) =>
                            setDraft({ ...draft, liveTranscript: value })
                          }
                        />
                      </label>

                      <label className="flex items-center justify-between gap-4 border-t border-border/60 pt-4">
                        <span>
                          <span className="block text-sm font-medium">
                            {t("settings.transcriptQA")}
                          </span>
                          <span className="block text-xs text-muted-foreground">
                            {t("settings.transcriptQAHint")}
                          </span>
                        </span>
                        <Switch
                          aria-label={t("settings.transcriptQA")}
                          checked={draft.transcriptQA ?? true}
                          onCheckedChange={(value) =>
                            setDraft({ ...draft, transcriptQA: value })
                          }
                        />
                      </label>
                    </div>
                  </Group>

                  <Group
                    title={t("settings.recording")}
                    description={t("settings.recordingHint")}
                  >
                    <div className="flex flex-col gap-5">
                      <Field>
                        <FieldLabel htmlFor="mic-device">
                          {t("settings.microphone")}
                        </FieldLabel>
                        <Combobox
                          id="mic-device"
                          value={
                            draft.micDevice &&
                            (microphones.data ?? []).includes(draft.micDevice)
                              ? draft.micDevice
                              : "default"
                          }
                          onChange={(value) =>
                            setDraft({
                              ...draft,
                              micDevice: value === "default" ? null : value,
                            })
                          }
                          options={[
                            {
                              value: "default",
                              label: t("settings.systemDefault"),
                            },
                            ...(microphones.data ?? []).map((name) => ({
                              value: name,
                              label: name,
                            })),
                          ]}
                          aria-label={t("settings.microphone")}
                        />
                      </Field>

                      <div className="grid gap-3">
                        <label className="flex items-center justify-between gap-4 rounded-lg bg-muted/30 px-4 py-3">
                          <span className="flex items-center gap-2">
                            <Mic
                              className="size-4 text-muted-foreground"
                              strokeWidth={1.75}
                            />
                            <span>
                              <span className="block text-sm font-medium">
                                {t("record.mic")}
                              </span>
                              <span className="block text-xs text-muted-foreground">
                                {t("settings.recordSources")}
                              </span>
                            </span>
                          </span>
                          <Switch
                            aria-label={t("record.mic")}
                            checked={draft.recordMic}
                            onCheckedChange={(value) =>
                              setDraft({ ...draft, recordMic: value })
                            }
                          />
                        </label>
                        <label className="flex items-center justify-between gap-4 rounded-lg bg-muted/30 px-4 py-3">
                          <span className="flex items-center gap-2">
                            <Radio
                              className="size-4 text-muted-foreground"
                              strokeWidth={1.75}
                            />
                            <span>
                              <span className="block text-sm font-medium">
                                {t("record.system")}
                              </span>
                              <span className="block text-xs text-muted-foreground">
                                {t("settings.recordSources")}
                              </span>
                            </span>
                          </span>
                          <Switch
                            aria-label={t("record.system")}
                            checked={draft.recordSystem}
                            onCheckedChange={(value) =>
                              setDraft({ ...draft, recordSystem: value })
                            }
                          />
                        </label>
                      </div>
                    </div>
                  </Group>
                  <Group
                    title={t("settings.captureGroup")}
                    description={t("settings.captureGroupHint")}
                  >
                    <div className="space-y-2">
                      {(
                        [
                          [
                            "captureSharedScreens",
                            "settings.captureSharedScreens",
                          ],
                          ["autoRecord", "settings.autoRecord"],
                        ] as const
                      ).map(([field, labelKey]) => (
                        <div
                          key={field}
                          className="flex items-center justify-between gap-4 rounded-lg bg-muted/30 px-4 py-3"
                        >
                          <span className="flex items-center gap-1">
                            <span className="text-sm">{t(labelKey)}</span>
                            {field === "captureSharedScreens" ? (
                              <InfoPopover
                                label="About capture shared screens"
                                title="Capture shared screens"
                                description="Takes a picture of the shared window every 20 seconds while you record. Slides, chat, and on-screen notes stay with the meeting."
                                note="Turn on Screenshot OCR in Models to read text from these pictures."
                                actionLabel="Open Screenshot OCR"
                                onAction={() => {
                                  setTab("models")
                                  window.setTimeout(() => {
                                    document
                                      .getElementById("ocr-setup")
                                      ?.scrollIntoView({
                                        behavior: "smooth",
                                        block: "center",
                                      })
                                  }, 80)
                                }}
                              />
                            ) : null}
                          </span>
                          <Switch
                            aria-label={t(labelKey)}
                            checked={draft[field] ?? true}
                            onCheckedChange={(value) =>
                              setDraft({ ...draft, [field]: value })
                            }
                          />
                        </div>
                      ))}
                      <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg bg-muted/30 px-4 py-3">
                        <span className="text-sm">
                          {t("settings.supportedPlatforms")}
                        </span>
                        <span className="flex items-center">
                          {["Zoom", "Google Meet", "Microsoft Teams"].map(
                            (app) => (
                              <Tooltip key={app}>
                                <TooltipTrigger asChild>
                                  <span className="-ml-3 flex size-10 items-center justify-center rounded-full bg-background ring-2 ring-black/10 first:ml-0 dark:ring-white/10">
                                    <MeetingAppMark
                                      app={app}
                                      className="size-5 text-foreground/80"
                                    />
                                    <span className="sr-only">{app}</span>
                                  </span>
                                </TooltipTrigger>
                                <TooltipContent>{app}</TooltipContent>
                              </Tooltip>
                            )
                          )}
                        </span>
                      </div>
                      <p className="text-2xs leading-relaxed text-muted-foreground">
                        {t("settings.captureHint")}
                      </p>
                    </div>
                  </Group>
                  <Group
                    title="Privacy"
                    description="Local audio retention and crash report redaction."
                  >
                    <label className="flex items-start justify-between gap-4 rounded-lg bg-muted/30 px-4 py-3">
                      <span>
                        <span className="block text-sm font-medium">
                          Delete meeting audio after transcription
                        </span>
                        <span className="block text-xs leading-relaxed text-muted-foreground">
                          Keeps transcripts and notes, removes local audio files
                          after the transcript finishes. Crash reports replace
                          your home path with ~.
                        </span>
                      </span>
                      <Switch
                        aria-label="Delete meeting audio after transcription"
                        checked={
                          draft.deleteMeetingAudioAfterTranscribe ?? false
                        }
                        onCheckedChange={(value) =>
                          setDraft({
                            ...draft,
                            deleteMeetingAudioAfterTranscribe: value,
                          })
                        }
                      />
                    </label>
                  </Group>
                  <Group
                    title={t("settings.chatGroup", { defaultValue: "Chat" })}
                  >
                    <label className="flex items-start justify-between gap-4">
                      <span>
                        <span className="block text-sm font-medium">
                          Private chat
                        </span>
                        <span className="block text-xs leading-relaxed text-muted-foreground">
                          Keep chats in memory only. No conversation history is
                          written to disk.
                        </span>
                      </span>
                      <Switch
                        aria-label="Private chat"
                        checked={draft.chatPrivateMode ?? false}
                        onCheckedChange={(value) =>
                          void saveImmediate({ chatPrivateMode: value })
                        }
                      />
                    </label>
                  </Group>
                  <Group title="Startup">
                    <label className="flex items-start justify-between gap-4">
                      <span>
                        <span className="block text-sm font-medium">
                          Launch at login
                        </span>
                        <span className="block text-xs leading-relaxed text-muted-foreground">
                          Start Oatara hidden in the tray when you sign in.
                        </span>
                      </span>
                      <Switch
                        aria-label="Launch at login"
                        checked={draft.launchAtLogin ?? false}
                        onCheckedChange={(value) =>
                          void saveImmediate({ launchAtLogin: value })
                        }
                      />
                    </label>
                  </Group>
                </div>
              ) : null}

              {tab === "dictation" ? (
                <SettingsDictationTab
                  draft={draft}
                  onDraft={setDraft}
                  languageOptions={languageOptions}
                  models={models.data ?? []}
                  onOpenModels={() => setTab("models")}
                />
              ) : null}

              {tab === "models" ? (
                <div className="flex flex-col gap-4">
                  <Group>
                    <AsrModelsList
                      families={models.data ?? []}
                      loading={models.loading}
                      installing={installing}
                      onInstall={(family) => void install(family)}
                      onUninstall={(model) => setUninstall(model)}
                      language={draft.meetingLanguage}
                      languages={languages}
                      uninstallingFamily={
                        uninstalling ? (uninstall?.family ?? null) : null
                      }
                    />

                    {modelsPath.data ? (
                      <p className="mt-4 flex flex-wrap items-center gap-2 border-t border-border/60 pt-4 text-2xs text-muted-foreground">
                        <FolderOpen className="size-3.5" strokeWidth={1.75} />
                        <span className="font-mono" data-selectable>
                          {modelsPath.data}
                        </span>
                      </p>
                    ) : null}

                    <div className="mt-5 space-y-3 border-t border-border/60 pt-4">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-1.5">
                            <h3 className="text-sm font-medium">
                              Custom models
                            </h3>
                            <InfoPopover
                              label="About custom speech models"
                              title="Custom speech models"
                              description="Add local speech models from your computer instead of downloading them."
                              note="Supports GGUF, GGML, NeMo, ONNX, CTranslate2, Transformers, and MLX files or folders."
                              art={<InfoArt kind="gguf" />}
                            />
                          </div>
                          <p className="mt-1 text-xs text-muted-foreground">
                            Add multiple local models. The active model is used
                            for meeting transcription.
                          </p>
                        </div>
                        {draft.activeCustomModel ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() =>
                              void saveImmediate({ activeCustomModel: "" })
                            }
                          >
                            Use default
                          </Button>
                        ) : null}
                      </div>
                      {(draft.customModels ?? []).length > 0 ? (
                        <ul className="space-y-2">
                          {(draft.customModels ?? []).map((model) => (
                            <li
                              key={model.id}
                              className="flex flex-wrap items-center gap-2 rounded-lg border border-border/60 px-3 py-2"
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="truncate text-sm font-medium">
                                    {model.name}
                                  </span>
                                  <Badge variant="outline" className="text-2xs">
                                    {model.engine}
                                  </Badge>
                                  {draft.activeCustomModel === model.id ? (
                                    <Badge
                                      variant="secondary"
                                      className="text-2xs"
                                    >
                                      In use
                                    </Badge>
                                  ) : null}
                                </div>
                                <p className="truncate font-mono text-2xs text-muted-foreground">
                                  {model.path}
                                </p>
                              </div>
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={draft.activeCustomModel === model.id}
                                onClick={() =>
                                  void saveImmediate({
                                    activeCustomModel: model.id,
                                  })
                                }
                              >
                                {draft.activeCustomModel === model.id
                                  ? "Active"
                                  : "Use"}
                              </Button>
                              <Button
                                size="icon-sm"
                                variant="ghost"
                                aria-label={`Remove ${model.name}`}
                                title={`Remove ${model.name}`}
                                onClick={() => setCustomRemove(model)}
                              >
                                <Trash2
                                  className="size-3.5"
                                  strokeWidth={1.75}
                                />
                              </Button>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="text-xs text-muted-foreground">
                          No custom models added yet.
                        </p>
                      )}
                      <ButtonGroup>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => void addCustomModel(false)}
                        >
                          <Upload className="size-3.5" strokeWidth={1.75} />
                          Add model file
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => void addCustomModel(true)}
                        >
                          <FolderOpen className="size-3.5" strokeWidth={1.75} />
                          Add model folder
                        </Button>
                      </ButtonGroup>
                    </div>
                  </Group>

                  <Group
                    title="Audio models"
                    description="Optional local models for silence detection and language identification."
                    action={
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label="Refresh audio models"
                        title="Refresh audio models"
                        onClick={async () => {
                          try {
                            await api.refreshAudioModels()
                            audioModels.reload()
                            toast.success("Audio model catalog refreshed")
                          } catch (failure) {
                            toast.error("Could not refresh audio models", {
                              description: String(failure),
                            })
                          }
                        }}
                      >
                        <RefreshCw className="size-3.5" strokeWidth={1.75} />
                      </Button>
                    }
                    info={
                      <InfoPopover
                        label="About audio helpers"
                        title="Audio helpers"
                        description="Optional helpers that find speech and detect the meeting language."
                        note="They run offline and are only used when installed."
                        poweredBy={{
                          name: "Handy Computer",
                          icon: <HandyMark className="size-3.5" />,
                        }}
                        art={<InfoArt kind="audio" />}
                      />
                    }
                  >
                    <div className="space-y-2">
                      {(audioModels.data ?? []).map((model) => {
                        const live = audioProgress[model.role]
                        const done = live?.done ?? model.done ?? 0
                        const total =
                          live?.total ?? model.total ?? model.sizeBytes ?? 0
                        const percent =
                          total > 0
                            ? Math.min(100, Math.round((done / total) * 100))
                            : 0
                        const downloading =
                          model.downloading || audioModelBusy === model.role
                        return (
                          <div
                            key={model.role}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/60 px-3 py-2"
                          >
                            <span className="min-w-0 text-sm">
                              {model.label}
                              <span className="ms-2 text-2xs text-muted-foreground">
                                {formatBytes(model.sizeBytes)}
                              </span>
                            </span>
                            {downloading ? (
                              <div className="flex min-w-44 flex-1 flex-wrap items-center justify-end gap-2">
                                <Progress
                                  className="h-1.5 min-w-20 flex-1"
                                  value={percent}
                                />
                                <span className="text-2xs text-muted-foreground tabular-nums">
                                  {percent}%
                                </span>
                                <ButtonGroup>
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() => void toggleAudioPause(model)}
                                  >
                                    {model.paused ? "Resume" : "Pause"}
                                  </Button>
                                  <Button
                                    size="icon-sm"
                                    variant="outline"
                                    aria-label="Cancel download"
                                    title="Cancel download"
                                    onClick={() =>
                                      void cancelAudioModel(model.role)
                                    }
                                  >
                                    <X
                                      className="size-3.5"
                                      strokeWidth={1.75}
                                    />
                                  </Button>
                                </ButtonGroup>
                              </div>
                            ) : model.installed ? (
                              <Button
                                size="icon-sm"
                                variant="ghost"
                                aria-label={`Remove ${model.label}`}
                                title={`Remove ${model.label}`}
                                disabled={audioModelBusy === model.role}
                                onClick={() => setAudioRemove(model)}
                              >
                                <Trash2
                                  className="size-3.5"
                                  strokeWidth={1.75}
                                />
                              </Button>
                            ) : (
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={audioModelBusy === model.role}
                                onClick={() =>
                                  void installAudioModel(model.role)
                                }
                              >
                                Download
                              </Button>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  </Group>

                  <div id="ocr-setup">
                    <OcrSetup />
                  </div>

                  <Group
                    icon={<Brain className="size-4" strokeWidth={1.75} />}
                    title={t("settings.semanticTitle")}
                    description={t("settings.semanticHint")}
                    info={
                      <InfoPopover
                        label="About Memory"
                        title="Memory"
                        description="Memory lets chat search your meetings, notes, and saved chats by meaning, not only exact words."
                        note="Your memory instructions are included in chat and notes. Clear memory to rebuild the search data."
                        poweredBy={{
                          name: "EmbeddingGemma, ONNX Runtime, and SQLite",
                          icon: (
                            <span className="inline-flex items-center gap-1">
                              <BrandIcon
                                icon={siHuggingface}
                                className="size-3.5"
                              />
                              <BrandIcon icon={siOnnx} className="size-3.5" />
                              <BrandIcon icon={siSqlite} className="size-3.5" />
                            </span>
                          ),
                        }}
                        art={<InfoArt kind="memory" />}
                      />
                    }
                    action={
                      <ButtonGroup>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={semantic?.running === true}
                          onClick={async () => {
                            const toastId = toast.loading(
                              t("settings.semanticBuild")
                            )
                            try {
                              await api.rebuildSemanticIndex()
                              let started = false
                              for (let attempt = 0; attempt < 600; attempt++) {
                                await new Promise<void>((resolve) =>
                                  setTimeout(resolve, 1000)
                                )
                                const progress = await api.semanticProgress()
                                if (progress.running) {
                                  started = true
                                }
                                if (started && !progress.running) {
                                  if (progress.error) {
                                    toast.error(progress.error, {
                                      id: toastId,
                                    })
                                  } else {
                                    toast.success(t("settings.semanticReady"), {
                                      id: toastId,
                                    })
                                  }
                                  return
                                }
                                if (!started && attempt >= 4) {
                                  toast.success(t("settings.semanticReady"), {
                                    id: toastId,
                                  })
                                  return
                                }
                              }
                              toast.dismiss(toastId)
                            } catch (failure) {
                              toast.error(String(failure), { id: toastId })
                            }
                          }}
                        >
                          <RefreshCw
                            className={cn(
                              "size-3.5",
                              semantic?.running === true && "animate-spin"
                            )}
                            strokeWidth={1.75}
                          />
                          {t("settings.semanticBuild")}
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={semantic?.running === true}
                          onClick={async () => {
                            try {
                              await api.clearSemanticIndex()
                              setSemantic(await api.semanticProgress())
                              toast.success("Memory cleared")
                            } catch (failure) {
                              toast.error("Could not clear memory", {
                                description: String(failure),
                              })
                            }
                          }}
                        >
                          Clear memory
                        </Button>
                      </ButtonGroup>
                    }
                  >
                    <div className="space-y-2">
                      <label
                        htmlFor="user-memory"
                        className="text-xs font-medium"
                      >
                        Memory instructions
                      </label>
                      <Textarea
                        id="user-memory"
                        value={draft.userMemory ?? ""}
                        onChange={(event) =>
                          setDraft({
                            ...draft,
                            userMemory: event.target.value,
                          })
                        }
                        placeholder="Preferences, people, terms, or instructions for every chat and note."
                        rows={3}
                      />
                      <p className="text-2xs leading-relaxed text-muted-foreground">
                        Stored locally in Settings and included in chat and note
                        prompts.
                      </p>
                    </div>
                    {semantic?.running ? (
                      <div className="space-y-1.5">
                        <Progress
                          value={
                            semantic.downloadTotal > 0
                              ? Math.round(
                                  (semantic.downloadDone /
                                    semantic.downloadTotal) *
                                    100
                                )
                              : semantic.total > 0
                                ? Math.round(
                                    (semantic.done / semantic.total) * 100
                                  )
                                : 0
                          }
                        />
                        <p className="text-2xs text-muted-foreground tabular-nums">
                          {semantic.downloadTotal > 0 && semantic.total === 0
                            ? t("settings.semanticDownload", {
                                percent: Math.round(
                                  (semantic.downloadDone /
                                    semantic.downloadTotal) *
                                    100
                                ),
                                size: formatBytes(semantic.downloadTotal),
                              })
                            : t("settings.semanticProgress", {
                                done: semantic.done,
                                total: semantic.total,
                              })}
                        </p>
                      </div>
                    ) : semantic?.error ? (
                      <p className="text-xs text-destructive" role="alert">
                        {semantic.error}
                      </p>
                    ) : (
                      <p className="text-xs text-muted-foreground">
                        {semantic?.detail
                          ? t("settings.semanticReady")
                          : t("settings.semanticIdle")}
                      </p>
                    )}
                  </Group>

                  <Group
                    title={t("settings.tabAi")}
                    description={t("settings.aiHint")}
                    info={
                      <InfoPopover
                        label="About AI notes"
                        title="AI notes"
                        description="Choose what writes your summaries, improved notes, and chat answers."
                        note="Agents run on this device. Online services receive the text they need to answer."
                        poweredBy={{
                          name: "Agent Client Protocol and API providers",
                          icon: <AcpMark className="h-3.5 w-8" />,
                        }}
                        art={<InfoArt kind="ai-notes" />}
                      />
                    }
                  >
                    <div className="flex flex-col gap-5">
                      <AiProviderFields
                        draft={draft}
                        onChange={setDraft}
                        idPrefix="settings"
                        headerAccessory={
                          <ModelPanel
                            label={t("settings.aiActiveModel")}
                            settings={draft}
                            triggerClassName="h-8 gap-1.5 rounded-full border border-input bg-transparent px-3.5 text-xs hover:bg-accent/60"
                            onSelect={async ({ agent, provider, modelId }) => {
                              const next = agent
                                ? applyAgentSelection(draft, agent, modelId)
                                : applyProviderSelection(
                                    draft,
                                    provider ?? "",
                                    modelId
                                  )
                              setDraft(next)
                              await saveImmediate(next)
                            }}
                            onEffort={async (effort) => {
                              setDraft({ ...draft, thinkingEffort: effort })
                              await saveImmediate({ thinkingEffort: effort })
                            }}
                            onFavorites={async (favorites) => {
                              setDraft({ ...draft, favoriteModels: favorites })
                              await saveImmediate({ favoriteModels: favorites })
                            }}
                          />
                        }
                        testStatus={
                          aiTest ? (
                            <span
                              className={
                                aiTest.ok
                                  ? "text-xs text-success"
                                  : "text-xs text-destructive"
                              }
                            >
                              {aiTest.text}
                            </span>
                          ) : null
                        }
                        testAction={
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-9 rounded-full px-3.5"
                            disabled={testingAi}
                            onClick={() => void runAiTest()}
                          >
                            {testingAi ? (
                              <Loader2
                                className="size-3.5 animate-spin"
                                strokeWidth={1.75}
                              />
                            ) : (
                              <RefreshCcw
                                className="size-3.5"
                                strokeWidth={1.75}
                              />
                            )}
                            {t("settings.aiTest")}
                          </Button>
                        }
                      />
                    </div>
                  </Group>
                </div>
              ) : null}

              {tab === "calendar" ? (
                <div className="flex w-full flex-col gap-4">
                  <Group description={t("settings.calendarHint")}>
                    <label className="flex items-center justify-between gap-4">
                      <span>
                        <span className="block text-sm font-medium">
                          {t("settings.calendarShow")}
                        </span>
                        <span className="block text-xs text-muted-foreground">
                          {t("settings.calendarShowHint")}
                        </span>
                      </span>
                      <Switch
                        aria-label={t("settings.calendarShow")}
                        checked={draft.calendarEnabled}
                        onCheckedChange={(value) =>
                          void saveImmediate({ calendarEnabled: value })
                        }
                      />
                    </label>

                    {calendar.data?.state === "granted" ? (
                      <div className="mt-3">
                        <Button
                          size="sm"
                          variant="ghost"
                          className="-ml-2 text-destructive hover:text-destructive"
                          onClick={() =>
                            void saveImmediate({
                              calendarEnabled: false,
                              calendarIds: [],
                            })
                          }
                        >
                          {t("settings.calendarRemove")}
                        </Button>
                      </div>
                    ) : null}
                    {draft.calendarEnabled ? (
                      <div className="mt-5 space-y-5 border-t border-border/60 pt-5">
                        <Field>
                          <FieldLabel htmlFor="calendar-reminder">
                            {t("settings.calendarReminder")}
                          </FieldLabel>
                          <Combobox
                            id="calendar-reminder"
                            value={String(draft.calendarReminderMinutes ?? 5)}
                            onChange={(value) =>
                              void saveImmediate({
                                calendarReminderMinutes: Number(value),
                              })
                            }
                            options={[
                              {
                                value: "0",
                                label: t("settings.calendarReminderOff"),
                              },
                              {
                                value: "1",
                                label: t("settings.calendarReminder1"),
                              },
                              {
                                value: "5",
                                label: t("settings.calendarReminder5"),
                              },
                              {
                                value: "15",
                                label: t("settings.calendarReminder15"),
                              },
                            ]}
                            aria-label={t("settings.calendarReminder")}
                          />
                          <FieldDescription>
                            {t("settings.calendarReminderHint")}
                          </FieldDescription>
                        </Field>
                        <div className="flex flex-wrap items-center gap-3">
                          {calendar.data?.state === "granted" ? (
                            <span className="flex items-center gap-2 text-sm text-success">
                              <CheckCircle2
                                className="size-4"
                                strokeWidth={2}
                              />
                              {t("settings.calendarConnected")}
                            </span>
                          ) : calendar.data?.state === "unsupported" ? (
                            <span className="text-xs text-muted-foreground">
                              {t("settings.calendarUnsupported")}
                            </span>
                          ) : (
                            <>
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={calendarBusy || !calendar.data}
                                onClick={() => void connectCalendar()}
                              >
                                <CalendarDays
                                  className="size-3.5"
                                  strokeWidth={1.75}
                                />
                                {calendarBusy
                                  ? t("settings.calendarRequesting")
                                  : t("settings.calendarConnect")}
                              </Button>
                              {calendar.data?.state === "denied" ||
                              calendar.data?.state === "restricted" ? (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() =>
                                    void api.openCalendarSettings()
                                  }
                                >
                                  {t("settings.calendarOpen")}
                                </Button>
                              ) : null}
                            </>
                          )}
                        </div>

                        <div className="space-y-2">
                          <p className="text-sm font-medium">
                            {t("settings.calendarAccountsTitle")}
                          </p>
                          <p className="max-w-[64ch] text-xs leading-relaxed text-muted-foreground">
                            {t("settings.calendarAccountsHint")}
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={calendarBusy}
                            onClick={() => void api.openInternetAccounts()}
                          >
                            <ExternalLink
                              className="size-3.5"
                              strokeWidth={1.75}
                            />
                            {t("settings.calendarAccounts")}
                          </Button>
                          <Button size="sm" variant="ghost" asChild>
                            <a
                              href="https://calendar.google.com/calendar/u/0/r/settings"
                              target="_blank"
                              rel="noreferrer"
                              onClick={(event) => {
                                event.preventDefault()
                                void api.openUrl(
                                  "https://calendar.google.com/calendar/u/0/r/settings"
                                )
                              }}
                            >
                              <BrandIcon
                                icon={siGooglecalendar}
                                className="size-3.5"
                              />
                              Google
                            </a>
                          </Button>
                          <Button size="sm" variant="ghost" asChild>
                            <a
                              href="https://www.icloud.com/calendar"
                              target="_blank"
                              rel="noreferrer"
                              onClick={(event) => {
                                event.preventDefault()
                                void api.openUrl(
                                  "https://www.icloud.com/calendar"
                                )
                              }}
                            >
                              <BrandIcon icon={siIcloud} className="size-3.5" />
                              iCloud
                            </a>
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => calendarList.reload()}
                          >
                            <RefreshCcw
                              className="size-3.5"
                              strokeWidth={1.75}
                            />
                            {t("settings.aiModelRefresh")}
                          </Button>
                        </div>

                        {(
                          [
                            {
                              id: "local",
                              title: t("settings.calendarLocal"),
                              hint: t("settings.calendarLocalHint"),
                              icon: (
                                <Computer
                                  className="size-3.5"
                                  strokeWidth={1.75}
                                />
                              ),
                              matches: (entry: CalendarInfo) =>
                                entry.sourceType === "local" ||
                                entry.sourceType === "mobileme" ||
                                entry.sourceType === "birthdays" ||
                                entry.sourceType === "subscribed",
                            },
                            {
                              id: "accounts",
                              title: t("settings.calendarSources"),
                              hint: t("settings.calendarSourcesHint"),
                              icon: (
                                <Cloud
                                  className="size-3.5"
                                  strokeWidth={1.75}
                                />
                              ),
                              matches: (entry: CalendarInfo) =>
                                entry.sourceType === "caldav" ||
                                entry.sourceType === "exchange",
                            },
                          ] as const
                        ).map((group) => {
                          const entries = (calendarList.data ?? []).filter(
                            group.matches
                          )
                          return (
                            <div
                              key={group.id}
                              className="space-y-2 border-t border-border/60 pt-5"
                            >
                              <p className="flex items-center gap-2 text-sm font-medium">
                                {group.icon}
                                {group.title}
                              </p>
                              <p className="max-w-[64ch] text-xs leading-relaxed text-muted-foreground">
                                {group.hint}
                              </p>
                              {entries.length === 0 ? (
                                <p className="text-xs text-muted-foreground">
                                  {t("settings.calendarNoSources")}
                                </p>
                              ) : (
                                <ul className="divide-y divide-border/60">
                                  {entries.map((entry) => (
                                    <li key={entry.id}>
                                      <label className="flex items-center gap-3 py-2.5">
                                        <Checkbox
                                          checked={selectedCalendarIds.includes(
                                            entry.id
                                          )}
                                          aria-label={`${entry.title} ${entry.source}`}
                                          onCheckedChange={(value) =>
                                            void saveImmediate({
                                              calendarIds: value
                                                ? [
                                                    ...selectedCalendarIds,
                                                    entry.id,
                                                  ]
                                                : selectedCalendarIds.filter(
                                                    (id) => id !== entry.id
                                                  ),
                                            })
                                          }
                                        />
                                        <CalendarSourceMark
                                          source={entry.source}
                                          sourceType={entry.sourceType}
                                          className="size-3.5 shrink-0 text-muted-foreground"
                                        />
                                        <span className="min-w-0 flex-1 truncate text-sm">
                                          {entry.title}
                                        </span>
                                        <span className="shrink-0 text-2xs text-muted-foreground">
                                          {entry.source}
                                        </span>
                                      </label>
                                    </li>
                                  ))}
                                </ul>
                              )}
                            </div>
                          )
                        })}
                      </div>
                    ) : (
                      <p className="mt-4 text-xs leading-relaxed text-muted-foreground">
                        {t("settings.calendarOffHint")}
                      </p>
                    )}
                  </Group>
                  <Group
                    title={t("settings.icsTitle")}
                    description={t("settings.icsHint")}
                  >
                    {(draft.icsCalendars ?? []).length === 0 ? (
                      <p className="text-xs text-muted-foreground">
                        {t("settings.icsEmpty")}
                      </p>
                    ) : (
                      <ul className="divide-y divide-border/60">
                        {(draft.icsCalendars ?? []).map((cal) => (
                          <li
                            key={cal.id}
                            className="flex items-center gap-3 py-3"
                          >
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-sm font-medium">
                                {cal.name}
                              </span>
                              {icsErrors.get(cal.id) ? (
                                <span className="block text-xs text-destructive">
                                  {icsErrors.get(cal.id)}
                                </span>
                              ) : null}
                            </span>
                            <Button
                              size="icon-sm"
                              variant="ghost"
                              aria-label={t("settings.icsRemove")}
                              onClick={() => void removeICS(cal.id)}
                            >
                              <Trash2 className="size-3.5" strokeWidth={1.75} />
                            </Button>
                          </li>
                        ))}
                      </ul>
                    )}
                    <div className="mt-4 grid gap-2 sm:grid-cols-[1fr_2fr_auto]">
                      <Input
                        value={icsName}
                        onChange={(event) => setIcsName(event.target.value)}
                        placeholder={t("settings.icsName")}
                        aria-label={t("settings.icsName")}
                      />
                      <Input
                        type="password"
                        value={icsURL}
                        onChange={(event) => setIcsURL(event.target.value)}
                        placeholder={t("settings.icsLink")}
                        aria-label={t("settings.icsLink")}
                        autoComplete="off"
                        className="font-mono text-xs"
                      />
                      <Button
                        size="sm"
                        disabled={icsBusy || !icsName.trim() || !icsURL.trim()}
                        onClick={() => void addICS()}
                      >
                        <Plus className="size-3.5" strokeWidth={1.75} />
                        {t("settings.icsAdd")}
                      </Button>
                    </div>
                  </Group>
                </div>
              ) : null}

              {tab === "templates" ? (
                <SettingsTemplatesTab
                  draft={draft}
                  onDraft={setDraft}
                  onPersist={persist}
                  onSave={onSave}
                  onError={setError}
                  templates={templateList.data ?? []}
                  onTemplates={(all) => templateList.setData(all)}
                />
              ) : null}

              {tab === "speakers" ? (
                <div className="flex w-full flex-col gap-4">
                  <Group
                    title={t("settings.tabSpeakers")}
                    description={t("settings.speakersHint")}
                  >
                    {(enrolled.data ?? []).length === 0 ? (
                      <p className="text-sm text-muted-foreground">
                        {t("settings.speakersEmpty")}
                      </p>
                    ) : (
                      <ul className="space-y-2">
                        {(enrolled.data ?? []).map((name) => (
                          <li
                            key={name}
                            className="flex items-center justify-between gap-3 rounded-xl border border-border/60 bg-muted/40 px-4 py-3"
                          >
                            <span className="text-sm font-medium">{name}</span>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              aria-label={t("settings.speakerForget", { name })}
                              title={t("settings.speakerForget", { name })}
                              onClick={async () => {
                                try {
                                  await api.deleteEnrolledSpeaker(name)
                                  enrolled.reload()
                                  toast.success(
                                    t("settings.speakerForgot", { name })
                                  )
                                } catch (failure) {
                                  toast.error(String(failure))
                                }
                              }}
                            >
                              <Trash2 className="size-4" strokeWidth={1.75} />
                            </Button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </Group>
                </div>
              ) : null}

              {tab === "analytics" ? <AnalyticsTab /> : null}

              {tab === "backup" ? (
                <div className="flex w-full flex-col gap-4">
                  <Group
                    title={t("settings.backupDestination")}
                    description={t("settings.backupHint")}
                  >
                    <div className="space-y-5">
                      <div className="grid gap-2 sm:grid-cols-2">
                        {backupDestinations.map((option) => {
                          const active = draft.backup.destination === option.id
                          return (
                            <button
                              key={option.id}
                              type="button"
                              aria-pressed={active}
                              onClick={() =>
                                patchBackup({ destination: option.id })
                              }
                              className={cn(
                                "rounded-lg border px-3 py-2.5 text-left transition-colors",
                                active
                                  ? "border-primary/40 bg-primary/10"
                                  : "border-border/70 hover:bg-accent/40"
                              )}
                            >
                              <span className="block text-sm font-medium">
                                {option.label}
                              </span>
                              <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">
                                {option.hint}
                              </span>
                            </button>
                          )
                        })}
                      </div>

                      {draft.backup.destination === "folder" ? (
                        <div className="space-y-3 border-t border-border/60 pt-4">
                          <p className="text-xs text-muted-foreground">
                            {t("settings.backupDetected")}
                          </p>
                          <div className="flex flex-wrap gap-2">
                            {(backupFolders.data ?? []).map((folder) => (
                              <Button
                                key={folder.id}
                                size="sm"
                                variant={
                                  draft.backup.folder === folder.path
                                    ? "default"
                                    : "outline"
                                }
                                disabled={!folder.available}
                                onClick={() =>
                                  patchBackup({ folder: folder.path })
                                }
                              >
                                <StorageMark
                                  id={folder.id}
                                  className="size-3.5"
                                />
                                {folder.label}
                              </Button>
                            ))}
                          </div>
                          <Field>
                            <FieldLabel htmlFor="backup-folder">
                              {t("settings.backupFolder")}
                            </FieldLabel>
                            <div className="flex gap-2">
                              <Input
                                id="backup-folder"
                                value={draft.backup.folder}
                                onChange={(event) =>
                                  patchBackup({ folder: event.target.value })
                                }
                                className="font-mono text-xs"
                              />
                              <Button
                                size="sm"
                                variant="outline"
                                className="shrink-0"
                                onClick={() => void chooseBackupFolder()}
                              >
                                <FolderOpen
                                  className="size-3.5"
                                  strokeWidth={1.75}
                                />
                                {t("settings.backupBrowse")}
                              </Button>
                            </div>
                            <FieldDescription>
                              {t("settings.backupFolderHint")}
                            </FieldDescription>
                          </Field>
                        </div>
                      ) : null}

                      {draft.backup.destination === "webdav" ? (
                        <div className="grid gap-4 border-t border-border/60 pt-4 sm:grid-cols-2">
                          <Field>
                            <FieldLabel htmlFor="webdav-url">
                              {t("settings.backupWebdavUrl")}
                            </FieldLabel>
                            <Input
                              id="webdav-url"
                              value={draft.backup.webdavUrl}
                              onChange={(event) =>
                                patchBackup({ webdavUrl: event.target.value })
                              }
                            />
                          </Field>
                          <Field>
                            <FieldLabel htmlFor="webdav-path">
                              {t("settings.backupWebdavPath")}
                            </FieldLabel>
                            <Input
                              id="webdav-path"
                              value={draft.backup.webdavPath}
                              onChange={(event) =>
                                patchBackup({ webdavPath: event.target.value })
                              }
                            />
                          </Field>
                          <Field>
                            <FieldLabel htmlFor="webdav-user">
                              {t("settings.backupWebdavUser")}
                            </FieldLabel>
                            <Input
                              id="webdav-user"
                              value={draft.backup.webdavUsername}
                              onChange={(event) =>
                                patchBackup({
                                  webdavUsername: event.target.value,
                                })
                              }
                            />
                          </Field>
                          <Field>
                            <FieldLabel htmlFor="webdav-password">
                              {t("settings.backupWebdavPassword")}
                            </FieldLabel>
                            <Input
                              id="webdav-password"
                              type="password"
                              value={draft.backup.webdavPassword}
                              onChange={(event) =>
                                patchBackup({
                                  webdavPassword: event.target.value,
                                })
                              }
                            />
                            <FieldDescription>
                              {t("settings.keychainStored")}
                            </FieldDescription>
                          </Field>
                        </div>
                      ) : null}

                      {draft.backup.destination === "s3" ? (
                        <div className="grid gap-4 border-t border-border/60 pt-4 sm:grid-cols-2">
                          <Field>
                            <FieldLabel htmlFor="s3-endpoint">
                              {t("settings.backupS3Endpoint")}
                            </FieldLabel>
                            <Input
                              id="s3-endpoint"
                              value={draft.backup.s3Endpoint}
                              onChange={(event) =>
                                patchBackup({ s3Endpoint: event.target.value })
                              }
                            />
                          </Field>
                          <Field>
                            <FieldLabel htmlFor="s3-region">
                              {t("settings.backupS3Region")}
                            </FieldLabel>
                            <Input
                              id="s3-region"
                              value={draft.backup.s3Region}
                              onChange={(event) =>
                                patchBackup({ s3Region: event.target.value })
                              }
                            />
                          </Field>
                          <Field>
                            <FieldLabel htmlFor="s3-bucket">
                              {t("settings.backupS3Bucket")}
                            </FieldLabel>
                            <Input
                              id="s3-bucket"
                              value={draft.backup.s3Bucket}
                              onChange={(event) =>
                                patchBackup({ s3Bucket: event.target.value })
                              }
                            />
                          </Field>
                          <Field>
                            <FieldLabel htmlFor="s3-prefix">
                              {t("settings.backupS3Prefix")}
                            </FieldLabel>
                            <Input
                              id="s3-prefix"
                              value={draft.backup.s3Prefix}
                              onChange={(event) =>
                                patchBackup({ s3Prefix: event.target.value })
                              }
                            />
                          </Field>
                          <Field>
                            <FieldLabel htmlFor="s3-access">
                              {t("settings.backupS3Access")}
                            </FieldLabel>
                            <Input
                              id="s3-access"
                              value={draft.backup.s3AccessKey}
                              onChange={(event) =>
                                patchBackup({ s3AccessKey: event.target.value })
                              }
                            />
                          </Field>
                          <Field>
                            <FieldLabel htmlFor="s3-secret">
                              {t("settings.backupS3Secret")}
                            </FieldLabel>
                            <Input
                              id="s3-secret"
                              type="password"
                              value={draft.backup.s3Secret}
                              onChange={(event) =>
                                patchBackup({ s3Secret: event.target.value })
                              }
                            />
                            <FieldDescription>
                              {t("settings.keychainStored")}
                            </FieldDescription>
                          </Field>
                          <label className="flex items-center justify-between gap-4 sm:col-span-2">
                            <span>
                              <span className="block text-sm font-medium">
                                {t("settings.backupS3PathStyle")}
                              </span>
                              <span className="block text-xs leading-relaxed text-muted-foreground">
                                {t("settings.backupS3Hint")}
                              </span>
                            </span>
                            <Switch
                              aria-label={t("settings.backupS3PathStyle")}
                              checked={draft.backup.s3PathStyle}
                              onCheckedChange={(value) =>
                                patchBackup({ s3PathStyle: value })
                              }
                            />
                          </label>
                        </div>
                      ) : null}

                      {draft.backup.destination === "github" ? (
                        <div className="grid gap-4 border-t border-border/60 pt-4 sm:grid-cols-2">
                          <Field>
                            <FieldLabel htmlFor="github-owner">
                              {t("settings.backupGithubOwner")}
                            </FieldLabel>
                            <Input
                              id="github-owner"
                              value={draft.backup.githubOwner}
                              onChange={(event) =>
                                patchBackup({ githubOwner: event.target.value })
                              }
                            />
                          </Field>
                          <Field>
                            <FieldLabel htmlFor="github-repo">
                              {t("settings.backupGithubRepo")}
                            </FieldLabel>
                            <Input
                              id="github-repo"
                              value={draft.backup.githubRepo}
                              onChange={(event) =>
                                patchBackup({ githubRepo: event.target.value })
                              }
                            />
                          </Field>
                          <Field>
                            <FieldLabel htmlFor="github-branch">
                              {t("settings.backupGithubBranch")}
                            </FieldLabel>
                            <Input
                              id="github-branch"
                              value={draft.backup.githubBranch}
                              onChange={(event) =>
                                patchBackup({
                                  githubBranch: event.target.value,
                                })
                              }
                            />
                          </Field>
                          <Field>
                            <FieldLabel htmlFor="github-path">
                              {t("settings.backupGithubPath")}
                            </FieldLabel>
                            <Input
                              id="github-path"
                              value={draft.backup.githubPath}
                              onChange={(event) =>
                                patchBackup({ githubPath: event.target.value })
                              }
                            />
                          </Field>
                          <Field className="sm:col-span-2">
                            <FieldLabel htmlFor="github-token">
                              {t("settings.backupGithubToken")}
                            </FieldLabel>
                            <Input
                              id="github-token"
                              type="password"
                              value={draft.backup.githubToken}
                              onChange={(event) =>
                                patchBackup({ githubToken: event.target.value })
                              }
                            />
                            <FieldDescription>
                              {t("settings.keychainStored")}
                            </FieldDescription>
                            <FieldDescription>
                              {t("settings.backupGithubHint")}
                            </FieldDescription>
                          </Field>
                        </div>
                      ) : null}

                      <label className="flex items-start justify-between gap-4 border-t border-border/60 pt-4">
                        <span>
                          <span className="block text-sm font-medium">
                            {t("settings.backupIncludeAudio")}
                          </span>
                          <span className="block text-xs leading-relaxed text-muted-foreground">
                            {t("settings.backupIncludeAudioHint")}
                          </span>
                        </span>
                        <Switch
                          aria-label={t("settings.backupIncludeAudio")}
                          checked={draft.backup.includeAudio}
                          onCheckedChange={(value) =>
                            patchBackup({ includeAudio: value })
                          }
                        />
                      </label>
                      <Field>
                        <FieldLabel htmlFor="backup-passphrase">
                          {t("settings.backupPassphrase")}
                        </FieldLabel>
                        <Input
                          id="backup-passphrase"
                          type="password"
                          autoComplete="new-password"
                          value={draft.backup.passphrase ?? ""}
                          onChange={(event) =>
                            patchBackup({ passphrase: event.target.value })
                          }
                        />
                        <FieldDescription>
                          {t("settings.backupPassphraseHint")}
                        </FieldDescription>
                      </Field>
                    </div>
                  </Group>

                  <Group title={t("settings.backupRun")}>
                    <Field>
                      <FieldLabel htmlFor="backup-schedule">
                        {t("settings.backupSchedule")}
                      </FieldLabel>
                      <Combobox
                        id="backup-schedule"
                        value={draft.backup.schedule ?? "manual"}
                        onChange={(value) => patchBackup({ schedule: value })}
                        options={[
                          {
                            value: "manual",
                            label: t("settings.backupScheduleManual"),
                          },
                          {
                            value: "daily",
                            label: t("settings.backupScheduleDaily"),
                          },
                          {
                            value: "weekly",
                            label: t("settings.backupScheduleWeekly"),
                          },
                        ]}
                        aria-label={t("settings.backupSchedule")}
                      />
                      <FieldDescription>
                        {t("settings.backupScheduleHint")}
                      </FieldDescription>
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="trash-retention">
                        {t("settings.trashRetention")}
                      </FieldLabel>
                      <Combobox
                        id="trash-retention"
                        value={String(draft.trashRetentionDays ?? 30)}
                        onChange={(value) =>
                          setDraft({
                            ...draft,
                            trashRetentionDays: Number(value),
                          })
                        }
                        options={[
                          {
                            value: "0",
                            label: t("settings.trashRetentionNever"),
                          },
                          {
                            value: "7",
                            label: t("settings.trashRetention7"),
                          },
                          {
                            value: "30",
                            label: t("settings.trashRetention30"),
                          },
                          {
                            value: "90",
                            label: t("settings.trashRetention90"),
                          },
                        ]}
                        aria-label={t("settings.trashRetention")}
                      />
                      <FieldDescription>
                        {t("settings.trashRetentionHint")}
                      </FieldDescription>
                    </Field>
                    <div className="flex flex-wrap items-center gap-3">
                      <Button
                        size="sm"
                        disabled={backupBusy}
                        onClick={() => void runBackup()}
                      >
                        <CloudUpload className="size-3.5" strokeWidth={1.75} />
                        {backupBusy
                          ? t("settings.backupRunning")
                          : t("settings.backupNow")}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => void chooseRestore()}
                      >
                        <RotateCcw className="size-3.5" strokeWidth={1.75} />
                        {t("settings.backupRestore")}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => void api.exportMeetingsCsv()}
                      >
                        <FileDown className="size-3.5" strokeWidth={1.75} />
                        {t("share.exportMeetingsCsv")}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => void api.exportNotesCsv()}
                      >
                        <FileDown className="size-3.5" strokeWidth={1.75} />
                        {t("share.exportNotesCsv")}
                      </Button>
                      <span className="text-xs text-muted-foreground">
                        {draft.backup.lastBackupAt
                          ? t("settings.backupLast", {
                              time: formatDate(
                                draft.backup.lastBackupAt,
                                draft.uiLanguage
                              ),
                            })
                          : t("settings.backupNever")}
                      </span>
                    </div>
                    {backupResult ? (
                      <p className="mt-3 text-xs text-success">
                        {t("settings.backupDone")} ·{" "}
                        {t("settings.backupUploaded", {
                          size: formatBytes(backupResult.bytes),
                          target: backupResult.location,
                        })}
                      </p>
                    ) : null}
                    {restoreOutcome ? (
                      <p className="mt-3 text-xs text-success">
                        {t("settings.backupRestored", {
                          imported: restoreOutcome.imported,
                          skipped: restoreOutcome.skipped,
                        })}
                      </p>
                    ) : null}
                    <p className="mt-3 text-2xs leading-relaxed text-muted-foreground">
                      {t("settings.backupNote")}
                    </p>
                  </Group>
                  <Group
                    title="Automatic Markdown export"
                    description="Write a Markdown copy of each finished meeting to a folder."
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <Input
                        readOnly
                        value={draft.autoExportMarkdownDir ?? ""}
                        placeholder="Choose a folder"
                        aria-label="Automatic Markdown export folder"
                        className="min-w-48 flex-1 font-mono text-xs"
                      />
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={async () => {
                          const selected = await Dialogs.OpenFile({
                            Title: "Choose automatic export folder",
                            CanChooseDirectories: true,
                            CanCreateDirectories: true,
                          })
                          const [first] = selected
                          if (typeof first === "string") {
                            setDraft({
                              ...draft,
                              autoExportMarkdownDir: first,
                            })
                          }
                        }}
                      >
                        Choose folder
                      </Button>
                      {draft.autoExportMarkdownDir ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            setDraft({ ...draft, autoExportMarkdownDir: "" })
                          }
                        >
                          Clear
                        </Button>
                      ) : null}
                    </div>
                  </Group>
                  <Group
                    title={t("settings.exportAllTitle")}
                    description={t("settings.exportAllHint")}
                  >
                    <div className="flex flex-wrap items-center gap-3">
                      <Button
                        size="sm"
                        onClick={async () => {
                          const toastId = toast.loading(
                            t("settings.exportAllWorking")
                          )
                          try {
                            await onSave(draft)
                            const target = await api.exportAll()
                            if (target) {
                              toast.success(t("settings.exportAllDone"), {
                                id: toastId,
                                description: target,
                              })
                            } else {
                              toast.dismiss(toastId)
                            }
                          } catch (failure) {
                            toast.error(String(failure), { id: toastId })
                          }
                        }}
                      >
                        <FileDown className="size-3.5" strokeWidth={1.75} />
                        {t("settings.exportAll")}
                      </Button>
                    </div>
                  </Group>
                  <Group
                    title={t("settings.importAllTitle")}
                    description={t("settings.importAllNote")}
                  >
                    <div className="flex flex-wrap items-center gap-3">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={async () => {
                          const selected = await Dialogs.OpenFile({
                            Title: t("settings.importAllTitle"),
                            Filters: [
                              {
                                DisplayName: "Oatara export",
                                Pattern: "*.zip",
                              },
                            ],
                          })
                          const [first] = selected
                          if (typeof first !== "string") {
                            return
                          }
                          const toastId = toast.loading(
                            t("settings.importAllWorking")
                          )
                          try {
                            const outcome = await api.importAll(
                              first,
                              draft.backup.passphrase?.trim()
                                ? draft.backup.passphrase
                                : undefined
                            )
                            toast.success(
                              t("settings.backupRestored", {
                                imported: outcome.imported,
                                skipped: outcome.skipped,
                              }),
                              { id: toastId }
                            )
                          } catch (failure) {
                            toast.error(String(failure), { id: toastId })
                          }
                        }}
                      >
                        <Upload className="size-3.5" strokeWidth={1.75} />
                        {t("settings.importAll")}
                      </Button>
                    </div>
                  </Group>
                </div>
              ) : null}

              {tab === "appearance" ? (
                <div className="flex w-full flex-col gap-4">
                  <Group
                    title={t("settings.theme")}
                    description={t("settings.themeHint")}
                  >
                    <div className="grid grid-cols-3 gap-1 rounded-full bg-muted/40 p-1">
                      {themeOptions.map((option) => {
                        const Icon = option.icon
                        const active = theme === option.value
                        return (
                          <button
                            key={option.value}
                            type="button"
                            aria-pressed={active}
                            onClick={() => setTheme(option.value)}
                            className={cn(
                              "flex h-9 items-center justify-center gap-1.5 rounded-full px-3 text-sm font-medium transition-colors",
                              active
                                ? "bg-primary text-primary-foreground shadow-sm"
                                : "text-muted-foreground hover:text-foreground"
                            )}
                          >
                            <Icon className="size-3.5" strokeWidth={1.75} />
                            {option.label}
                          </button>
                        )
                      })}
                    </div>

                    <div className="mt-5 border-t border-border/60 pt-4">
                      <p className="text-xs font-medium">
                        {t("settings.accent")}
                      </p>
                      <p className="mt-0.5 text-2xs leading-relaxed text-muted-foreground">
                        {t("settings.accentHint")}
                      </p>
                      <div className="mt-3 flex flex-wrap gap-2">
                        {accentOptions.map((option) => {
                          const active = draft.accent === option.id
                          return (
                            <button
                              key={option.id}
                              type="button"
                              aria-pressed={active}
                              onClick={() =>
                                void saveImmediate({ accent: option.id })
                              }
                              className={cn(
                                "flex items-center gap-2 rounded-full border px-2.5 py-1.5 text-xs transition-colors",
                                active
                                  ? "border-primary/50 bg-primary/10"
                                  : "border-border/70 hover:bg-muted/25"
                              )}
                            >
                              <span
                                aria-hidden
                                className="size-3 rounded-full ring-1 ring-black/10"
                                style={{ backgroundColor: option.swatch }}
                              />
                              {option.label}
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  </Group>

                  <Group
                    title={t("settings.text")}
                    description={t("settings.textHint")}
                  >
                    <Field>
                      <FieldLabel>{t("settings.textSize")}</FieldLabel>
                      <div className="grid grid-cols-4 gap-1 rounded-full bg-muted/40 p-1">
                        {fontSizes.map((option) => {
                          const active = draft.fontSize === option.id
                          return (
                            <button
                              key={option.id}
                              type="button"
                              aria-pressed={active}
                              onClick={() =>
                                void saveImmediate({ fontSize: option.id })
                              }
                              className={cn(
                                "h-8 rounded-full text-xs font-medium transition-colors",
                                active
                                  ? "bg-primary text-primary-foreground shadow-sm"
                                  : "text-muted-foreground hover:text-foreground"
                              )}
                            >
                              {option.label}
                            </button>
                          )
                        })}
                      </div>
                    </Field>

                    <label className="mt-5 flex items-start justify-between gap-4 border-t border-border/60 pt-4">
                      <span>
                        <span className="block text-sm font-medium">
                          {t("settings.dyslexicFont")}
                        </span>
                        <span className="block text-xs leading-relaxed text-muted-foreground">
                          {t("settings.dyslexicFontHint")}
                        </span>
                      </span>
                      <Switch
                        aria-label={t("settings.dyslexicFont")}
                        checked={draft.dyslexicFont}
                        onCheckedChange={(value) =>
                          void saveImmediate({ dyslexicFont: value })
                        }
                      />
                    </label>
                  </Group>

                  <Group
                    title={t("settings.accessibility")}
                    description={t("settings.accessibilityHint")}
                  >
                    <div className="grid gap-3">
                      <label className="flex items-start justify-between gap-4 rounded-lg bg-muted/30 px-4 py-3">
                        <span>
                          <span className="block text-sm font-medium">
                            {t("settings.highContrast")}
                          </span>
                          <span className="block text-xs leading-relaxed text-muted-foreground">
                            {t("settings.highContrastHint")}
                          </span>
                        </span>
                        <Switch
                          aria-label={t("settings.highContrast")}
                          checked={draft.highContrast}
                          onCheckedChange={(value) =>
                            void saveImmediate({ highContrast: value })
                          }
                        />
                      </label>
                      <label className="flex items-start justify-between gap-4 rounded-lg bg-muted/30 px-4 py-3">
                        <span>
                          <span className="block text-sm font-medium">
                            {t("settings.reduceMotion")}
                          </span>
                          <span className="block text-xs leading-relaxed text-muted-foreground">
                            {t("settings.reduceMotionHint")}
                          </span>
                        </span>
                        <Switch
                          aria-label={t("settings.reduceMotion")}
                          checked={draft.reduceMotion}
                          onCheckedChange={(value) =>
                            void saveImmediate({ reduceMotion: value })
                          }
                        />
                      </label>
                    </div>
                  </Group>
                </div>
              ) : null}

              {tab === "about" ? (
                <div className="flex w-full flex-col gap-4">
                  <Group
                    title={t("settings.about")}
                    description={t("settings.aboutHint")}
                  >
                    <div className="flex flex-col gap-4">
                      <div className="flex flex-col items-start gap-2 text-left">
                        <OataraMark className="size-14" />
                        <p className="font-serif text-2xl leading-none">
                          {t("app.name")}
                        </p>
                        <p className="text-xs text-muted-foreground tabular-nums">
                          {t("settings.version")} {version.data ?? "—"}
                        </p>
                        <p className="max-w-[52ch] text-xs leading-relaxed text-muted-foreground">
                          {t("settings.aboutBody")}
                        </p>
                        {update ? (
                          <p
                            className={cn(
                              "text-2xs",
                              update.newer
                                ? "text-foreground"
                                : "text-muted-foreground"
                            )}
                          >
                            {update.newer
                              ? t("settings.updateReady", {
                                  version: update.latest,
                                })
                              : t("settings.upToDate")}
                          </p>
                        ) : null}
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          size="sm"
                          variant="outline"
                          className="gap-2"
                          disabled={updateBusy}
                          onClick={() => {
                            setUpdateBusy(true)
                            api.checkUpdate().then(
                              (result) => {
                                setUpdate(result)
                                setUpdateBusy(false)
                                if (result.newer) {
                                  void api.openUrl(result.url)
                                }
                              },
                              (failure) => {
                                setUpdateBusy(false)
                                toast.error(t("settings.updateFailed"), {
                                  description: String(failure),
                                })
                              }
                            )
                          }}
                        >
                          <RefreshCcw
                            className={cn(
                              "size-3.5",
                              updateBusy && "animate-spin"
                            )}
                            strokeWidth={1.75}
                          />
                          {t("settings.checkUpdates")}
                        </Button>
                        {ABOUT_LINKS.map((link) => (
                          <Button
                            key={link.label}
                            asChild
                            variant="outline"
                            size="icon"
                            aria-label={link.label}
                            title={link.label}
                          >
                            <a
                              href={link.href}
                              target="_blank"
                              rel="noreferrer"
                              onClick={(event) => {
                                event.preventDefault()
                                void api.openUrl(link.href)
                              }}
                            >
                              {link.path ? (
                                <svg
                                  viewBox="0 0 24 24"
                                  className="size-4"
                                  fill="currentColor"
                                  aria-hidden="true"
                                >
                                  <path d={link.path} />
                                </svg>
                              ) : null}
                            </a>
                          </Button>
                        ))}
                      </div>
                    </div>
                  </Group>
                  <Group
                    title={t("settings.setup")}
                    description={t("settings.setupHint")}
                  >
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={onRestartSetup}
                    >
                      <RotateCcw className="size-3.5" strokeWidth={1.75} />
                      {t("settings.runSetup")}
                    </Button>
                  </Group>
                </div>
              ) : null}
            </div>
          </div>

          {error ? (
            <p className="mt-4 text-sm text-destructive" role="alert">
              {error}
            </p>
          ) : null}

          <AlertDialog
            open={audioRemove !== null}
            onOpenChange={(open) => {
              if (!open) {
                setAudioRemove(null)
              }
            }}
          >
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Remove audio model?</AlertDialogTitle>
                <AlertDialogDescription>
                  {audioRemove
                    ? `Remove ${audioRemove.label} from this computer?`
                    : ""}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
                <AlertDialogAction
                  onClick={() => {
                    if (audioRemove) {
                      void removeAudioModel(audioRemove.role)
                    }
                  }}
                >
                  Remove
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>

          <AlertDialog
            open={customRemove !== null}
            onOpenChange={(open) => {
              if (!open) {
                setCustomRemove(null)
              }
            }}
          >
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Remove custom model?</AlertDialogTitle>
                <AlertDialogDescription>
                  {customRemove
                    ? `Remove ${customRemove.name} from the list? The file stays on your computer.`
                    : ""}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
                <AlertDialogAction
                  onClick={() => {
                    if (customRemove) {
                      void removeCustomModel(customRemove)
                    }
                  }}
                >
                  Remove
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>

          <AlertDialog
            open={uninstall !== null}
            onOpenChange={(open) => {
              if (!open) {
                setUninstall(null)
              }
            }}
          >
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>
                  {t("settings.uninstallTitle", {
                    model: uninstall?.label ?? "",
                  })}
                </AlertDialogTitle>
                <AlertDialogDescription>
                  {t("settings.uninstallBody")}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
                <AlertDialogAction
                  disabled={uninstalling}
                  onClick={() => void removeModel()}
                >
                  {t("settings.uninstallConfirm")}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>

          <AlertDialog
            open={restorePath !== null}
            onOpenChange={(value) => {
              if (!value) {
                setRestorePath(null)
              }
            }}
          >
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>
                  {t("settings.backupRestoreConfirmTitle")}
                </AlertDialogTitle>
                <AlertDialogDescription>
                  {t("settings.backupRestoreConfirmBody")}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <Field>
                <FieldLabel htmlFor="restore-passphrase">
                  {t("settings.backupPassphrase")}
                </FieldLabel>
                <Input
                  id="restore-passphrase"
                  type="password"
                  autoComplete="off"
                  value={restorePassphrase}
                  onChange={(event) => setRestorePassphrase(event.target.value)}
                />
              </Field>
              <AlertDialogFooter>
                <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
                <AlertDialogAction
                  disabled={restoring}
                  onClick={() => void confirmRestore()}
                >
                  {t("settings.backupRestoreAction")}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      </div>
    </div>
  )
}
