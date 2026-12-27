import {
  ChevronLeft,
  ChevronRight,
  FileAudio,
  Loader2,
  Image as ImageIcon,
  NotebookPen,
  RotateCcw,
  Trash2,
} from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { ExpandableSearch } from "@/components/expandable-search"
import { Highlight } from "@/components/highlight"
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
import { Checkbox } from "@/components/ui/checkbox"

import { Button } from "@/components/ui/button"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { useQuery } from "@/hooks/use-query"
import { dismissPersistentToasts, persistentToast } from "@/lib/action-toast"
import { api } from "@/lib/api"
import { formatDate } from "@/lib/format"
import type { TrashedItem } from "@/lib/types"

const PAGE_SIZE = 12

const keyOf = (item: TrashedItem) => `${item.kind}-${item.id}`

async function restoreOne(item: TrashedItem) {
  if (item.kind === "meeting") {
    await api.restoreMeeting(item.id)
  } else if (item.kind === "image") {
    await api.restoreMeetingImage(item.id)
  } else {
    await api.restoreNote(item.id)
  }
}

async function deleteOne(item: TrashedItem) {
  if (item.kind === "meeting") {
    await api.deleteMeetingForever(item.id)
  } else if (item.kind === "image") {
    await api.deleteMeetingImageForever(item.id)
  } else {
    await api.deleteNoteForever(item.id)
  }
}

async function trashOne(item: TrashedItem) {
  if (item.kind === "meeting") {
    await api.deleteMeeting(item.id)
  } else if (item.kind === "image") {
    await api.deleteMeetingImage(item.id)
  } else {
    await api.trashNote(item.id)
  }
}

/** Trashed meetings and notes, with restore and permanent delete. */
export function TrashView() {
  const { t, i18n } = useTranslation()
  const [busyId, setBusyId] = useState<string | null>(null)
  const [page, setPage] = useState(1)
  const [query, setQuery] = useState("")
  const [debounced, setDebounced] = useState("")
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(query.trim()), 200)
    return () => clearTimeout(timer)
  }, [query])
  const trash = useQuery(() => api.listTrash(debounced), [debounced])
  const allTrash = useQuery(() => api.listTrash(""), [])
  const totalCount = allTrash.data?.length ?? 0
  const items = trash.data ?? []
  const pageCount = Math.max(1, Math.ceil(items.length / PAGE_SIZE))
  const safePage = Math.min(page, pageCount)
  const pageItems = items.slice(
    (safePage - 1) * PAGE_SIZE,
    safePage * PAGE_SIZE
  )
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set())
  const [bulkOpen, setBulkOpen] = useState(false)
  const [bulkBusy, setBulkBusy] = useState(false)
  const [emptyOpen, setEmptyOpen] = useState(false)
  const [emptyBusy, setEmptyBusy] = useState(false)
  const [titlebarEnd, setTitlebarEnd] = useState<HTMLElement | null>(null)
  const lastCheckedRef = useRef<string | null>(null)
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- portal target lives in shell DOM, resolved after mount
    setTitlebarEnd(document.getElementById("titlebar-end"))
  }, [])
  const toggleChecked = (item: TrashedItem, shift: boolean) => {
    const key = keyOf(item)
    const anchor = lastCheckedRef.current
    if (shift && anchor && anchor !== key) {
      const from = items.findIndex((entry) => keyOf(entry) === anchor)
      const to = items.findIndex((entry) => keyOf(entry) === key)
      if (from >= 0 && to >= 0) {
        const [lo, hi] = from <= to ? [from, to] : [to, from]
        const adding = !checked.has(key)
        setChecked((current) => {
          const next = new Set(current)
          for (let index = lo; index <= hi; index += 1) {
            if (adding) {
              next.add(keyOf(items[index]))
            } else {
              next.delete(keyOf(items[index]))
            }
          }
          return next
        })
        lastCheckedRef.current = key
        return
      }
    }
    lastCheckedRef.current = key
    setChecked((current) => {
      const next = new Set(current)
      if (next.has(key)) {
        next.delete(key)
      } else {
        next.add(key)
      }
      return next
    })
  }
  const runBulk = async (action: "restore" | "delete") => {
    const selected = items.filter((item) => checked.has(keyOf(item)))
    if (selected.length === 0) {
      return
    }
    setBulkBusy(true)
    try {
      for (const item of selected) {
        if (action === "restore") {
          await restoreOne(item)
        } else {
          await deleteOne(item)
        }
      }
      setChecked(new Set())
      setBulkOpen(false)
      dismissPersistentToasts()
      trash.reload()
      allTrash.reload()
      if (action === "restore") {
        persistentToast({
          message: t("trash.restored"),
          action: {
            label: t("common.undo"),
            onClick: async () => {
              for (const item of selected) {
                await trashOne(item)
              }
              trash.reload()
              allTrash.reload()
            },
          },
        })
      } else {
        persistentToast({
          message: t("trash.deletedForever"),
          cancel: { label: t("common.dismiss"), onClick: () => {} },
        })
      }
    } catch (failure) {
      toast.error(String(failure))
    } finally {
      setBulkBusy(false)
    }
  }

  const runEmptyTrash = async () => {
    setEmptyBusy(true)
    try {
      await api.emptyTrash()
      setChecked(new Set())
      setEmptyOpen(false)
      dismissPersistentToasts()
      trash.reload()
      allTrash.reload()
      persistentToast({
        message: t("trash.emptied"),
        cancel: { label: t("common.dismiss"), onClick: () => {} },
      })
    } catch (error) {
      toast.error(t("trash.emptiedFailed"), {
        description: String(error),
      })
    } finally {
      setEmptyBusy(false)
    }
  }

  const act = async (item: TrashedItem, action: "restore" | "delete") => {
    setBusyId(item.id)
    try {
      if (action === "restore") {
        await restoreOne(item)
        dismissPersistentToasts()
        trash.reload()
        allTrash.reload()
        persistentToast({
          message: t("trash.restored"),
          action: {
            label: t("common.undo"),
            onClick: async () => {
              await trashOne(item)
              trash.reload()
              allTrash.reload()
            },
          },
        })
      } else {
        await deleteOne(item)
        dismissPersistentToasts()
        trash.reload()
        allTrash.reload()
        persistentToast({
          message: t("trash.deletedForever"),
          cancel: { label: t("common.dismiss"), onClick: () => {} },
        })
      }
    } catch (failure) {
      toast.error(String(failure))
    } finally {
      setBusyId(null)
    }
  }

  const emptyTrashButton = (
    <Button
      variant="outline"
      size="sm"
      disabled={totalCount === 0 || emptyBusy}
      onClick={() => setEmptyOpen(true)}
    >
      <Trash2 className="size-3.5" strokeWidth={1.75} />
      {t("trash.emptyTrash")}
    </Button>
  )

  useSelectionToast({
    id: "selection-trash",
    message:
      checked.size > 0 ? t("meetings.selected", { count: checked.size }) : "",
    cancelLabel: t("common.cancel"),
    selectAll: {
      label: t("common.selectAll"),
      onClick: () => setChecked(new Set(items.map(keyOf))),
      disabled: items.length === 0 || checked.size >= items.length,
    },
    actions:
      checked.size > 0
        ? [
            {
              label: t("trash.restore"),
              icon: <RotateCcw className="size-3.5" strokeWidth={1.75} />,
              onClick: () => void runBulk("restore"),
              disabled: bulkBusy,
            },
            {
              label: t("trash.deleteForever"),
              variant: "destructive" as const,
              icon: <Trash2 className="size-3.5" strokeWidth={1.75} />,
              onClick: () => setBulkOpen(true),
              disabled: bulkBusy,
            },
          ]
        : [],
    onCancel: () => setChecked(new Set()),
  })

  return (
    <TooltipProvider delayDuration={300}>
      <div className="animate-rise mx-auto w-full max-w-3xl px-6 pb-8">
        <div className="sticky top-0 z-20 -mx-6 bg-background/95 px-6 pt-8 pb-3 backdrop-blur">
          <div className="flex items-center gap-3">
            <h1 className="font-serif text-3xl">{t("trash.title")}</h1>
            {items.length > 0 ? (
              <span className="rounded-full border border-border/70 bg-muted/40 px-2.5 py-0.5 font-mono text-xs text-muted-foreground tabular-nums">
                {items.length}
              </span>
            ) : null}
            <span className="flex-1" />
            <ExpandableSearch
              value={query}
              onChange={(value) => {
                setQuery(value)
                setPage(1)
              }}
              placeholder={t("meetings.search")}
              ariaLabel={t("meetings.search")}
              className="max-w-56"
            />
            {titlebarEnd ? null : emptyTrashButton}
          </div>
          <p className="mt-1 max-w-[60ch] text-sm text-muted-foreground">
            {t("trash.hint")}
          </p>
        </div>
        {items.length === 0 ? (
          <div className="mt-8 flex flex-col items-center gap-3 rounded-3xl border border-dashed border-border/70 px-6 py-14 text-center">
            <span className="flex size-12 items-center justify-center rounded-full bg-muted/60 text-muted-foreground">
              <Trash2 className="size-5" strokeWidth={1.75} />
            </span>
            <p className="text-sm text-muted-foreground">{t("trash.empty")}</p>
          </div>
        ) : (
          <>
            <ul className="mt-6 space-y-1.5">
              {pageItems.map((item) => {
                const busy = busyId === item.id
                const Icon =
                  item.kind === "meeting"
                    ? FileAudio
                    : item.kind === "image"
                      ? ImageIcon
                      : NotebookPen
                return (
                  <li
                    key={`${item.kind}-${item.id}`}
                    className="flex items-center gap-3 rounded-2xl px-3 py-3 transition-colors hover:bg-accent/40"
                  >
                    <span
                      onClickCapture={(event) => {
                        if (event.shiftKey) {
                          event.preventDefault()
                          event.stopPropagation()
                          toggleChecked(item, true)
                        }
                      }}
                    >
                      <Checkbox
                        checked={checked.has(keyOf(item))}
                        onCheckedChange={() => toggleChecked(item, false)}
                        aria-label={item.title}
                      />
                    </span>
                    <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted/60 text-muted-foreground">
                      <Icon className="size-4" strokeWidth={1.75} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">
                        <Highlight text={item.title} query={debounced} />
                      </p>
                      {debounced && item.snippet ? (
                        <p className="truncate text-xs text-muted-foreground">
                          <Highlight text={item.snippet} query={debounced} />
                        </p>
                      ) : null}
                      <p className="text-xs text-muted-foreground tabular-nums">
                        {item.kind === "meeting"
                          ? t("trash.meeting")
                          : item.kind === "image"
                            ? t("trash.image")
                            : t("trash.note")}{" "}
                        · {formatDate(item.deletedAt, i18n.language)}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            aria-label={t("trash.restore")}
                            disabled={busy}
                            onClick={() => void act(item, "restore")}
                          >
                            {busy ? (
                              <Loader2
                                className="size-3.5 animate-spin"
                                strokeWidth={1.75}
                              />
                            ) : (
                              <RotateCcw
                                className="size-3.5"
                                strokeWidth={1.75}
                              />
                            )}
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>{t("trash.restore")}</TooltipContent>
                      </Tooltip>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            aria-label={t("trash.deleteForever")}
                            disabled={busy}
                            onClick={() => {
                              if (window.confirm(t("trash.confirmForever"))) {
                                void act(item, "delete")
                              }
                            }}
                          >
                            {busy ? (
                              <Loader2
                                className="size-3.5 animate-spin"
                                strokeWidth={1.75}
                              />
                            ) : (
                              <Trash2 className="size-3.5" strokeWidth={1.75} />
                            )}
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>
                          {t("trash.deleteForever")}
                        </TooltipContent>
                      </Tooltip>
                    </div>
                  </li>
                )
              })}
            </ul>
            {pageCount > 1 ? (
              <div className="mt-6 flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  className="rounded-full"
                  disabled={safePage <= 1}
                  onClick={() => setPage(safePage - 1)}
                >
                  <ChevronLeft className="size-3.5" strokeWidth={1.75} />
                  {t("meetings.previousPage")}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="rounded-full"
                  disabled={safePage >= pageCount}
                  onClick={() => setPage(safePage + 1)}
                >
                  {t("meetings.nextPage")}
                  <ChevronRight className="size-3.5" strokeWidth={1.75} />
                </Button>
                <span className="ml-auto font-mono text-xs text-muted-foreground tabular-nums">
                  {t("meetings.pageOf", {
                    page: safePage,
                    total: pageCount,
                    count: items.length,
                  })}
                </span>
              </div>
            ) : null}
          </>
        )}
      </div>
      <AlertDialog open={bulkOpen} onOpenChange={setBulkOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("trash.deleteForever")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("meetings.deleteSelectedBody", { count: checked.size })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              disabled={bulkBusy}
              onClick={() => void runBulk("delete")}
            >
              {t("trash.deleteForever")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {titlebarEnd ? createPortal(emptyTrashButton, titlebarEnd) : null}
      <AlertDialog open={emptyOpen} onOpenChange={setEmptyOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("trash.emptyTrash")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("trash.emptyTrashBody", { count: totalCount })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              disabled={emptyBusy}
              onClick={() => void runEmptyTrash()}
            >
              {t("trash.emptyTrash")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </TooltipProvider>
  )
}
