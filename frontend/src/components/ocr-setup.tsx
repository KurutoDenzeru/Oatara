import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  Check,
  Download,
  Pause,
  Play,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react"
import { toast } from "sonner"

import { BaiduMark } from "@/components/brand-icon"
import { InfoPopover } from "@/components/info-popover"
import { Group } from "@/components/settings-group"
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
import { Button } from "@/components/ui/button"
import { ButtonGroup } from "@/components/ui/button-group"
import { Progress } from "@/components/ui/progress"
import { useQuery } from "@/hooks/use-query"
import { api } from "@/lib/api"
import { formatBytes } from "@/lib/format"
import { cn, isDownloadCancelled } from "@/lib/utils"
import type { OcrModelStatus, OcrProgress } from "@/lib/types"

function statusKey(model: OcrModelStatus): string {
  return `${model.generation}:${model.tier}`
}

function sizeLabel(bytes: number): string {
  return bytes > 0 ? formatBytes(bytes) : "Size pending"
}

function progressPercent(done: number, total: number): number {
  if (total <= 0) {
    return 0
  }
  return Math.min(100, Math.round((done / total) * 100))
}

/**
 * Screenshot OCR setup. Models are optional and download once; the catalog
 * resolves the newest PP-OCR generation from the Hub.
 */
export function OcrSetup() {
  const catalog = useQuery(api.ocrCatalog, [])
  const models = catalog.data ?? []
  const [selected, setSelected] = useState("")
  const [progress, setProgress] = useState<Record<string, OcrProgress>>({})
  const [paused, setPaused] = useState<ReadonlySet<string>>(new Set())
  const [busy, setBusy] = useState("")
  const [refreshing, setRefreshing] = useState(false)
  const [confirmRemove, setConfirmRemove] = useState<OcrModelStatus | null>(
    null
  )
  const reloadTimer = useRef<number | undefined>(undefined)
  const reloadCatalog = catalog.reload

  const recommended = useMemo(
    () =>
      models.find((model) => model.installed) ??
      models.find((model) => model.recommended) ??
      models[0],
    [models]
  )
  const activeKey = selected || (recommended ? statusKey(recommended) : "")
  const active = models.find((model) => statusKey(model) === activeKey)
  const generation = models[0]?.generation?.toUpperCase() ?? ""

  useEffect(() => {
    let dispose: (() => void) | undefined
    void api
      .ocrProgress((payload) => {
        setProgress((current) => ({ ...current, [payload.key]: payload }))
        if (payload.total > 0 && payload.done >= payload.total) {
          window.clearTimeout(reloadTimer.current)
          reloadTimer.current = window.setTimeout(() => reloadCatalog(), 400)
        }
      })
      .then((stop) => {
        dispose = stop
      })
    return () => {
      window.clearTimeout(reloadTimer.current)
      dispose?.()
    }
  }, [reloadCatalog])

  const refresh = useCallback(async () => {
    setRefreshing(true)
    try {
      const next = await api.refreshOcrCatalog()
      catalog.setData(next)
      toast.success("OCR catalog refreshed")
    } catch (failure) {
      toast.error(String(failure))
    } finally {
      setRefreshing(false)
    }
  }, [catalog])

  const download = useCallback(
    async (model: OcrModelStatus) => {
      const key = statusKey(model)
      setBusy(key)
      setPaused((current) => {
        const next = new Set(current)
        next.delete(key)
        return next
      })
      try {
        await api.downloadOcrModel(model.generation, model.tier)
        catalog.setData(await api.ocrCatalog())
        toast.success(`${model.label} installed`)
      } catch (failure) {
        setProgress((current) => {
          const next = { ...current }
          delete next[key]
          return next
        })
        if (!isDownloadCancelled(failure)) {
          toast.error(String(failure))
        }
        catalog.setData(await api.ocrCatalog())
      } finally {
        setBusy("")
      }
    },
    [catalog]
  )

  const cancelDownload = useCallback(async (model: OcrModelStatus) => {
    const key = statusKey(model)
    setPaused((current) => {
      const next = new Set(current)
      next.delete(key)
      return next
    })
    try {
      await api.cancelOcrDownload(key)
    } catch (failure) {
      toast.error(String(failure))
    }
  }, [])

  const remove = useCallback(
    async (model: OcrModelStatus) => {
      const key = statusKey(model)
      setBusy(key)
      try {
        await api.removeOcrModel(model.generation, model.tier)
        setProgress((current) => {
          const next = { ...current }
          delete next[key]
          return next
        })
        catalog.setData(await api.ocrCatalog())
        toast.success(`${model.label} removed`)
      } catch (failure) {
        toast.error(String(failure))
      } finally {
        setBusy("")
      }
    },
    [catalog]
  )

  const togglePause = useCallback(
    async (model: OcrModelStatus) => {
      const key = statusKey(model)
      const nextPaused = !paused.has(key)
      setPaused((current) => {
        const next = new Set(current)
        if (nextPaused) {
          next.add(key)
        } else {
          next.delete(key)
        }
        return next
      })
      try {
        await api.pauseOcrDownload(key, nextPaused)
      } catch (failure) {
        setPaused((current) => {
          const next = new Set(current)
          if (nextPaused) {
            next.delete(key)
          } else {
            next.add(key)
          }
          return next
        })
        toast.error(String(failure))
      }
    },
    [paused]
  )

  const isRunning = useCallback(
    (model: OcrModelStatus) => {
      const key = statusKey(model)
      const live = progress[key]
      return (
        model.downloading ||
        busy === key ||
        (live !== undefined && live.total > 0 && live.done < live.total)
      )
    },
    [busy, progress]
  )

  const isPaused = useCallback(
    (model: OcrModelStatus) => {
      const key = statusKey(model)
      return paused.has(key) || model.paused
    },
    [paused]
  )

  const installed = models.some((model) => model.installed)
  const activeRunning = active ? isRunning(active) : false
  const activePaused = active ? isPaused(active) : false
  const activeProgress = active ? progress[statusKey(active)] : undefined
  const activeDone = activeProgress?.done ?? active?.done ?? 0
  const activeTotal =
    activeProgress?.total || active?.total || active?.totalBytes || 0
  const activePercent = progressPercent(activeDone, activeTotal)

  return (
    <Group
      title="Screenshot OCR"
      description="Read text from screenshots on this device. Models download once and stay offline."
      info={
        <InfoPopover
          label="About reading text from screenshots"
          title="Read text from screenshots"
          description="Reads text from your meeting pictures. That text helps write notes and answer questions."
          note="Works with Capture shared screens in General."
          poweredBy={{
            name: "Baidu",
            icon: <BaiduMark className="size-3.5" />,
          }}
        />
      }
      action={
        <div className="flex items-center gap-1">
          {installed ? (
            <Badge variant="secondary" className="gap-1 text-2xs">
              <Check className="size-3" strokeWidth={2} />
              Ready
            </Badge>
          ) : (
            <Badge variant="outline" className="text-2xs">
              Not set up
            </Badge>
          )}
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-label="Refresh OCR catalog"
            title="Refresh OCR catalog"
            disabled={refreshing}
            onClick={() => void refresh()}
          >
            <RefreshCw
              className={cn("size-3.5", refreshing && "animate-spin")}
              strokeWidth={1.75}
            />
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <p className="text-xs text-muted-foreground">
          {generation
            ? `PP-OCR ${generation} models fetched from Hugging Face.`
            : "Loading the latest PP-OCR models."}
        </p>

        <div className="grid gap-2 sm:grid-cols-3">
          {models.map((model) => {
            const key = statusKey(model)
            const selectedModel = key === activeKey
            const running = isRunning(model)
            const modelPaused = isPaused(model)
            const live = progress[key]
            const done = live?.done ?? model.done ?? 0
            const total = live?.total || model.total || model.totalBytes || 0
            const percent = progressPercent(done, total)
            return (
              <div
                key={key}
                className={cn(
                  "flex flex-col gap-2 rounded-lg border px-3 py-2.5 transition-colors",
                  selectedModel
                    ? "border-primary/60 bg-primary/5"
                    : "border-border/70 hover:border-border"
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setSelected(key)}
                    aria-pressed={selectedModel}
                    className="flex min-w-0 flex-1 flex-col items-start gap-1 text-left"
                  >
                    <span className="flex w-full items-center justify-between gap-2">
                      <span className="text-sm font-medium capitalize">
                        {model.tier}
                      </span>
                      {model.recommended && !model.installed ? (
                        <Badge variant="secondary" className="text-2xs">
                          Recommended
                        </Badge>
                      ) : null}
                    </span>
                    <span className="text-2xs text-muted-foreground tabular-nums">
                      {sizeLabel(model.totalBytes)}
                    </span>
                    <span className="text-2xs text-muted-foreground">
                      {model.installed
                        ? `Installed · ${sizeLabel(model.totalBytes)}`
                        : "Download on first use"}
                    </span>
                  </button>
                  {model.installed && !running ? (
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      aria-label={`Remove ${model.label}`}
                      title={`Remove ${model.label}`}
                      disabled={busy === key}
                      onClick={() => setConfirmRemove(model)}
                    >
                      <Trash2 className="size-3.5" strokeWidth={1.75} />
                    </Button>
                  ) : null}
                </div>

                {running ? (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-2xs text-muted-foreground tabular-nums">
                      <span>
                        {modelPaused ? "Paused" : "Downloading"} · {percent}%
                      </span>
                      <span>
                        {formatBytes(done)} / {formatBytes(total)}
                      </span>
                    </div>
                    <Progress
                      value={percent}
                      aria-label={`${model.label} download`}
                    />
                    <ButtonGroup className="w-full">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="flex-1"
                        onClick={() => void togglePause(model)}
                      >
                        {modelPaused ? (
                          <>
                            <Play className="size-3.5" strokeWidth={1.75} />
                            Resume
                          </>
                        ) : (
                          <>
                            <Pause className="size-3.5" strokeWidth={1.75} />
                            Pause
                          </>
                        )}
                      </Button>
                      <Button
                        type="button"
                        size="icon-sm"
                        variant="outline"
                        aria-label="Cancel download"
                        title="Cancel download"
                        onClick={() => void cancelDownload(model)}
                      >
                        <X className="size-3.5" strokeWidth={1.75} />
                      </Button>
                    </ButtonGroup>
                  </div>
                ) : null}
              </div>
            )
          })}
        </div>

        {active?.error ? (
          <p className="text-xs text-destructive" role="alert">
            {active.error}
          </p>
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="flex items-center gap-1.5 text-2xs text-muted-foreground">
            <ShieldCheck className="size-3.5" strokeWidth={1.75} />
            Runs offline. No image leaves this device.
          </p>
          <div className="flex items-center gap-2">
            {active && activeRunning ? (
              <span className="text-2xs text-muted-foreground tabular-nums">
                {formatBytes(activeDone)} / {formatBytes(activeTotal)}
                {activePaused ? ` · ${activePercent}%` : ""}
              </span>
            ) : active && !active.installed ? (
              <Button
                type="button"
                size="sm"
                disabled={!active}
                onClick={() => active && void download(active)}
              >
                <Download className="size-3.5" strokeWidth={1.75} />
                Download OCR models
              </Button>
            ) : null}
          </div>
        </div>
      </div>

      <AlertDialog
        open={confirmRemove !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            setConfirmRemove(null)
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirmRemove
                ? `Remove ${confirmRemove.label}?`
                : "Remove OCR model?"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              OCR stops reading new snapshots until you download a model again.
              Cached snapshot text stays.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                const target = confirmRemove
                setConfirmRemove(null)
                if (target) {
                  void remove(target)
                }
              }}
            >
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Group>
  )
}
