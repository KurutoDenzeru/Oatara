import { useEffect, useState } from "react"
import { ChevronDown, Images, X } from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { useQuery } from "@/hooks/use-query"
import { api } from "@/lib/api"
import { cn } from "@/lib/utils"
import type { MeetingImage } from "@/lib/types"

interface MeetingImagesProps {
  meetingId: string
  recording: boolean
}

export function MeetingImages({ meetingId, recording }: MeetingImagesProps) {
  const { t } = useTranslation()
  const settings = useQuery(() => api.getSettings(), [])
  const images = useQuery(() => api.listMeetingImages(meetingId), [meetingId])
  const [expanded, setExpanded] = useState(true)
  const [open, setOpen] = useState<MeetingImage | null>(null)

  useEffect(() => {
    if (!recording) {
      return
    }
    const timer = setInterval(() => images.reload(), 15000)
    return () => clearInterval(timer)
  }, [recording, images])

  const captureEnabled = settings.data?.captureSharedScreens === true
  const list = images.data ?? []
  if (list.length === 0 && !(recording && captureEnabled)) {
    return null
  }

  const remove = async (image: MeetingImage) => {
    try {
      await api.deleteMeetingImage(image.id)
      images.reload()
    } catch (error) {
      toast.error(t("meeting.imagesRemoveFailed"), {
        description: String(error),
      })
    }
  }

  return (
    <section className="mt-10">
      <button
        type="button"
        onClick={() => setExpanded((value) => !value)}
        aria-expanded={expanded}
        className="flex items-center gap-2 text-sm font-medium"
      >
        <Images className="size-4 text-muted-foreground" strokeWidth={1.75} />
        {t("meeting.images")}
        {list.length > 0 ? (
          <span className="text-xs text-muted-foreground">({list.length})</span>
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
      {expanded ? (
        list.length > 0 ? (
          <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-3">
            {list.map((image) => (
              <div key={image.id} className="group relative">
                <button
                  type="button"
                  onClick={() => setOpen(image)}
                  className="block w-full overflow-hidden rounded-lg border border-border"
                >
                  <img
                    src={`/note-assets/${image.file}`}
                    alt=""
                    className="aspect-video w-full object-cover"
                    loading="lazy"
                  />
                </button>
                <Button
                  type="button"
                  variant="secondary"
                  size="icon"
                  onClick={() => void remove(image)}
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
        <DialogContent className="max-w-4xl">
          <DialogTitle className="sr-only">{t("meeting.images")}</DialogTitle>
          {open ? (
            <img
              src={`/note-assets/${open.file}`}
              alt=""
              className="max-h-[80vh] w-full rounded-md object-contain"
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </section>
  )
}
