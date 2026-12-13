import { RotateCcw, Trash2 } from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { useQuery } from "@/hooks/use-query"
import { api } from "@/lib/api"
import { formatDate } from "@/lib/format"
import type { TrashedItem } from "@/lib/types"

/** Trashed meetings and notes, with restore and permanent delete. */
export function TrashView() {
  const { t, i18n } = useTranslation()
  const trash = useQuery(api.listTrash, [])
  const [busyId, setBusyId] = useState<string | null>(null)
  const items = trash.data ?? []

  const act = async (item: TrashedItem, action: "restore" | "delete") => {
    setBusyId(item.id)
    try {
      if (item.kind === "meeting") {
        if (action === "restore") {
          await api.restoreMeeting(item.id)
        } else {
          await api.deleteMeetingForever(item.id)
        }
      } else if (action === "restore") {
        await api.restoreNote(item.id)
      } else {
        await api.deleteNoteForever(item.id)
      }
      trash.reload()
      toast.success(
        action === "restore" ? t("trash.restored") : t("trash.deletedForever")
      )
    } catch (failure) {
      toast.error(String(failure))
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div className="animate-rise mx-auto w-full max-w-3xl px-6 py-8">
      <h1 className="font-serif text-3xl">{t("trash.title")}</h1>
      <p className="mt-1 max-w-[60ch] text-sm text-muted-foreground">
        {t("trash.hint")}
      </p>
      {items.length === 0 ? (
        <p className="mt-8 text-sm text-muted-foreground">{t("trash.empty")}</p>
      ) : (
        <ul className="mt-6 divide-y divide-border/60">
          {items.map((item) => (
            <li
              key={`${item.kind}-${item.id}`}
              className="flex flex-wrap items-center justify-between gap-3 py-3"
            >
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{item.title}</p>
                <p className="text-xs text-muted-foreground tabular-nums">
                  {item.kind === "meeting"
                    ? t("trash.meeting")
                    : t("trash.note")}{" "}
                  · {formatDate(item.deletedAt, i18n.language)}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={t("trash.restore")}
                  title={t("trash.restore")}
                  disabled={busyId === item.id}
                  onClick={() => void act(item, "restore")}
                >
                  <RotateCcw className="size-3.5" strokeWidth={1.75} />
                </Button>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={t("trash.deleteForever")}
                  title={t("trash.deleteForever")}
                  disabled={busyId === item.id}
                  onClick={() => {
                    if (window.confirm(t("trash.confirmForever"))) {
                      void act(item, "delete")
                    }
                  }}
                >
                  <Trash2 className="size-3.5" strokeWidth={1.75} />
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
