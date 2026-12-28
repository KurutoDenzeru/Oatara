import { useEffect, useState } from "react"
import {
  Camera,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Images,
  Loader2,
  Share2,
  Trash2,
  X,
} from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { useSelectionToast } from "@/components/selection-toast"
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
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { useQuery } from "@/hooks/use-query"
import { persistentToast } from "@/lib/action-toast"
import { api } from "@/lib/api"
import { formatDate } from "@/lib/format"
import { cn } from "@/lib/utils"
import { Checkbox } from "@/components/ui/checkbox"
import type { MeetingImage } from "@/lib/types"

interface MeetingImagesProps {
  meetingId: string
  recording: boolean
}

export function MeetingImages({ meetingId, recording }: MeetingImagesProps) {
  const { t, i18n } = useTranslation()
  const imageAlt = (image: MeetingImage) =>
    `${t("meeting.images")}: ${formatDate(image.capturedAt, i18n.language)}`
  const settings = useQuery(() => api.getSettings(), [])
  const images = useQuery(() => api.listMeetingImages(meetingId), [meetingId])
  const [expanded, setExpanded] = useState(true)
  const [open, setOpen] = useState<MeetingImage | null>(null)
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [pendingDelete, setPendingDelete] = useState<MeetingImage[] | null>(
    null
  )
  const [capturing, setCapturing] = useState(false)

  const captureNow = async () => {
    setCapturing(true)
    try {
      await api.captureMeetingImage(meetingId)
      images.reload()
      setExpanded(true)
      toast.success(
        t("meeting.imagesCaptured", { defaultValue: "Snapshot captured" })
      )
    } catch (error) {
      toast.error(
        t("meeting.imagesCaptureFailed", {
          defaultValue: "Could not capture a screen",
        }),
        { description: String(error) }
      )
    } finally {
      setCapturing(false)
    }
  }

  useEffect(() => {
    if (!recording) {
      return
    }
    const timer = setInterval(() => images.reload(), 15000)
    return () => clearInterval(timer)
  }, [recording, images.reload])

  const captureEnabled = settings.data?.captureSharedScreens === true
  const list = images.data ?? []

  useSelectionToast({
    id: "selection-images",
    message:
      selected.size > 0
        ? t("meeting.imagesSelected", { count: selected.size })
        : "",
    cancelLabel: t("common.cancel"),
    selectAll: {
      label: t("common.selectAll"),
      onClick: () => setSelected(new Set(list.map((image) => image.id))),
      disabled: list.length === 0 || selected.size >= list.length,
    },
    actions:
      selected.size > 0
        ? [
            {
              label: t("meeting.imagesRemove"),
              variant: "destructive" as const,
              icon: <Trash2 className="size-3.5" strokeWidth={1.75} />,
              onClick: () =>
                setPendingDelete(list.filter((i) => selected.has(i.id))),
            },
          ]
        : [],
    onCancel: () => setSelected(new Set()),
  })

  const openIndex = open ? list.findIndex((image) => image.id === open.id) : -1
  const stepImage = (direction: 1 | -1) => {
    if (openIndex < 0 || list.length < 2) {
      return
    }
    setOpen(list[(openIndex + direction + list.length) % list.length])
  }

  useEffect(() => {
    if (!open) {
      return
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(null)
        return
      }
      const target = event.target as HTMLElement | null
      if (target?.closest("input, textarea, [contenteditable='true']")) {
        return
      }
      if (event.key === "ArrowLeft") {
        stepImage(-1)
      } else if (event.key === "ArrowRight") {
        stepImage(1)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [open, openIndex, list.length])
  if (list.length === 0 && !recording) {
    return null
  }

  const removeImages = async (targets: MeetingImage[]) => {
    if (targets.length === 0) {
      return
    }
    try {
      await Promise.all(
        targets.map((image) => api.deleteMeetingImage(image.id))
      )
      images.reload()
      const ids = new Set(targets.map((image) => image.id))
      setSelected((prev) => {
        const next = new Set(prev)
        for (const id of ids) {
          next.delete(id)
        }
        return next
      })
      persistentToast({
        message:
          targets.length === 1
            ? t("meeting.imagesRemovedOne")
            : t("meeting.imagesRemovedMany", { count: targets.length }),
        action: {
          label: t("common.undo"),
          onClick: async () => {
            await Promise.all(
              targets.map((image) => api.restoreMeetingImage(image.id))
            )
            images.reload()
          },
        },
      })
    } catch (error) {
      toast.error(t("meeting.imagesRemoveFailed"), {
        description: String(error),
      })
    }
  }

  const confirmDelete = async () => {
    const targets = pendingDelete ?? []
    setPendingDelete(null)
    await removeImages(targets)
    setSelected(new Set())
  }

  const copyImage = async (image: MeetingImage) => {
    try {
      const response = await fetch(`/note-assets/${image.file}`)
      const blob = await response.blob()
      await navigator.clipboard.write([
        new ClipboardItem({ [blob.type || "image/webp"]: blob }),
      ])
      toast.success(t("share.copied"))
    } catch {
      toast.error(t("share.exportFailed"))
    }
  }

  const downloadImage = (image: MeetingImage) => {
    const link = document.createElement("a")
    link.href = `/note-assets/${image.file}`
    link.download = image.file
    link.click()
  }

  const shareImage = async (image: MeetingImage) => {
    try {
      const response = await fetch(`/note-assets/${image.file}`)
      const blob = await response.blob()
      const file = new File([blob], image.file, {
        type: blob.type || "image/webp",
      })
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: image.file })
        return
      }
      await copyImage(image)
    } catch (failure) {
      if (failure instanceof Error && failure.name === "AbortError") {
        return
      }
      toast.error(t("share.exportFailed"))
    }
  }

  return (
    <section className="mt-10">
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setExpanded((value) => !value)}
          aria-expanded={expanded}
          className="flex items-center gap-2 text-sm font-medium"
        >
          <Images className="size-4 text-muted-foreground" strokeWidth={1.75} />
          {t("meeting.images")}
          {list.length > 0 ? (
            <span className="text-xs text-muted-foreground">
              ({list.length})
            </span>
          ) : null}
          {recording && captureEnabled ? (
            <span className="flex items-center gap-1.5 text-xs font-normal text-muted-foreground">
              <span className="size-1.5 animate-pulse rounded-full bg-destructive" />
              {t("meeting.imagesCapturing")}
            </span>
          ) : null}
          <ChevronDown
            className={cn(
              "size-4 text-muted-foreground transition-transform",
              expanded && "rotate-180"
            )}
          />
        </button>
        {recording ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="outline"
                size="sm"
                className="h-7 gap-1.5 rounded-full px-2.5 text-xs"
                disabled={capturing}
                onClick={() => void captureNow()}
              >
                {capturing ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <Camera className="size-3.5" strokeWidth={1.75} />
                )}
                {t("meeting.imagesCapture", {
                  defaultValue: "Capture screen",
                })}
              </Button>
            </TooltipTrigger>
            <TooltipContent>
              {t("meeting.imagesCaptureHint", {
                defaultValue: "Save the largest shared window now",
              })}
            </TooltipContent>
          </Tooltip>
        ) : null}
      </div>
      {expanded ? (
        list.length > 0 ? (
          <div className="mt-4 grid grid-cols-1 gap-3 min-[480px]:grid-cols-2">
            {list.map((image) => (
              <div key={image.id} className="group relative">
                <button
                  type="button"
                  onClick={() => setOpen(image)}
                  className={cn(
                    "block w-full overflow-hidden rounded-lg border border-border",
                    selected.has(image.id) && "ring-2 ring-primary"
                  )}
                >
                  <img
                    src={`/note-assets/${image.file}`}
                    alt={imageAlt(image)}
                    className="aspect-video w-full object-cover"
                    loading="lazy"
                  />
                </button>
                <span className="absolute top-2 left-2 flex size-7 items-center justify-center rounded-full bg-background/80 shadow-sm">
                  <Checkbox
                    checked={selected.has(image.id)}
                    onCheckedChange={(value) =>
                      setSelected((prev) => {
                        const next = new Set(prev)
                        if (value === true) {
                          next.add(image.id)
                        } else {
                          next.delete(image.id)
                        }
                        return next
                      })
                    }
                    aria-label={imageAlt(image)}
                  />
                </span>
                <Button
                  type="button"
                  variant="secondary"
                  size="icon"
                  onClick={() => setPendingDelete([image])}
                  aria-label={t("meeting.imagesRemove")}
                  title={t("meeting.imagesRemove")}
                  className="absolute top-2 right-2 size-7 rounded-full opacity-0 shadow-sm transition-opacity group-hover:opacity-100 focus:opacity-100"
                >
                  <X className="size-3.5" />
                </Button>
              </div>
            ))}
          </div>
        ) : (
          <p className="mt-3 text-xs text-muted-foreground">
            {t("meeting.imagesCapturing")}
          </p>
        )
      ) : null}
      <Dialog
        open={open !== null}
        onOpenChange={(next) => !next && setOpen(null)}
      >
        <DialogContent className="max-h-[92svh] w-[min(1200px,94vw)] overflow-y-auto sm:max-w-[min(1200px,94vw)]">
          <DialogTitle className="sr-only">{t("meeting.images")}</DialogTitle>
          {open ? (
            <>
              <div className="relative">
                <img
                  src={`/note-assets/${open.file}`}
                  alt={imageAlt(open)}
                  className="max-h-[76svh] w-full rounded-md object-contain"
                />
                {list.length > 1 ? (
                  <>
                    <Button
                      type="button"
                      size="icon"
                      variant="outline"
                      className="absolute top-1/2 left-2 -translate-y-1/2 rounded-full bg-background/80 backdrop-blur"
                      aria-label={t("panel.previous")}
                      onClick={() => stepImage(-1)}
                    >
                      <ChevronLeft className="size-4" strokeWidth={1.75} />
                    </Button>
                    <Button
                      type="button"
                      size="icon"
                      variant="outline"
                      className="absolute top-1/2 right-2 -translate-y-1/2 rounded-full bg-background/80 backdrop-blur"
                      aria-label={t("panel.next")}
                      onClick={() => stepImage(1)}
                    >
                      <ChevronRight className="size-4" strokeWidth={1.75} />
                    </Button>
                    <span className="absolute bottom-2 left-2 rounded-full bg-background/80 px-2 py-0.5 font-mono text-xs tabular-nums backdrop-blur">
                      {openIndex + 1} / {list.length}
                    </span>
                  </>
                ) : null}
              </div>
              <DialogFooter className="gap-2 sm:justify-end">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      size="icon"
                      variant="outline"
                      className="rounded-full"
                      aria-label={t("settings.analyticsShareCopy")}
                      onClick={() => void copyImage(open)}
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
                      onClick={() => downloadImage(open)}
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
                      className="rounded-full"
                      aria-label={t("share.action")}
                      onClick={() => void shareImage(open)}
                    >
                      <Share2 className="size-4" strokeWidth={1.75} />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>{t("share.action")}</TooltipContent>
                </Tooltip>
              </DialogFooter>
            </>
          ) : null}
        </DialogContent>
      </Dialog>
      <AlertDialog
        open={pendingDelete !== null}
        onOpenChange={(next) => !next && setPendingDelete(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("meeting.imagesRemove")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("meeting.imagesDeleteBody", {
                count: pendingDelete?.length ?? 0,
              })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => void confirmDelete()}
            >
              {t("meeting.imagesRemove")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  )
}
