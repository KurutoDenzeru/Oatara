import { useTranslation } from "react-i18next"

import { Badge } from "@/components/ui/badge"
import { cn } from "@/lib/utils"
import type { MeetingStatus } from "@/lib/types"

const STATUS_STYLES: Record<MeetingStatus, string> = {
  recording: "border-recording/30 bg-recording/10 text-recording",
  recorded: "border-border bg-muted text-muted-foreground",
  transcribing: "border-warning/40 bg-warning/10 text-warning",
  transcribed: "border-border bg-transparent text-muted-foreground",
  summarizing: "border-warning/40 bg-warning/10 text-warning",
  ready: "border-success/30 bg-success/10 text-success",
  failed: "border-destructive/40 bg-destructive/10 text-destructive",
}

export function StatusBadge({ status }: { status: MeetingStatus }) {
  const { t } = useTranslation()
  return (
    <Badge
      variant="outline"
      className={cn("font-medium", STATUS_STYLES[status])}
    >
      {t(`status.${status}`)}
    </Badge>
  )
}
