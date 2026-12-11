import { useMemo, useState } from "react"
import { Check, MoreHorizontal, Pin, PinOff, Search } from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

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
import { Button } from "@/components/ui/button"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { useQuery } from "@/hooks/use-query"
import { api } from "@/lib/api"
import { formatDate } from "@/lib/format"
import { plainText } from "@/lib/markdown"
import { cn } from "@/lib/utils"
import type { Folder, Note } from "@/lib/types"

interface NotesHistoryDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  notes: Note[]
  activeId: string | null
  onSelect: (note: Note) => void
  onChanged: () => void
  onRenamed: (id: string, title: string) => void
  onDeleted: (id: string) => void
}

/**
 * The scratchpad list, moved out of the page and into a dialog so the editor
 * keeps the whole canvas. Rows carry pin, rename, tag, and delete.
 */
export function NotesHistoryDialog({
  open,
  onOpenChange,
  notes,
  activeId,
  onSelect,
  onChanged,
  onRenamed,
  onDeleted,
}: NotesHistoryDialogProps) {
  const { t, i18n } = useTranslation()
  const folders = useQuery(api.folders, [])
  const [query, setQuery] = useState("")
  const [renaming, setRenaming] = useState<string | null>(null)
  const [title, setTitle] = useState("")
  const [deleting, setDeleting] = useState<Note | null>(null)

  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (!needle) {
      return notes
    }
    return notes.filter(
      (note) =>
        note.title.toLowerCase().includes(needle) ||
        plainText(note.body).toLowerCase().includes(needle)
    )
  }, [notes, query])

  const run = async (work: Promise<unknown>) => {
    try {
      await work
      onChanged()
    } catch (failure) {
      toast.error(String(failure))
    }
  }

  const saveTitle = (note: Note) => {
    const next = title.trim()
    setRenaming(null)
    if (next && next !== note.title) {
      onRenamed(note.id, next)
      void run(api.renameNote(note.id, next))
    }
  }

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="gap-0 overflow-hidden p-0 sm:max-w-md">
          <DialogHeader className="gap-1 px-5 pt-5 pb-3">
            <DialogTitle className="font-serif text-xl leading-tight">
              {t("notes.historyTitle")}
            </DialogTitle>
            <DialogDescription className="text-xs">
              {t("notes.historyDescription")}
            </DialogDescription>
          </DialogHeader>

          <div className="px-5 pb-3">
            <InputGroup>
              <InputGroupAddon>
                <Search className="size-3.5 shrink-0" strokeWidth={1.75} />
              </InputGroupAddon>
              <InputGroupInput
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={t("notes.searchHistory")}
                aria-label={t("notes.searchHistory")}
              />
            </InputGroup>
          </div>

          <ul className="max-h-[420px] overflow-y-auto border-t border-border/60 pb-1">
            {rows.length === 0 ? (
              <li className="px-5 py-6 text-center text-xs text-muted-foreground">
                {t("notes.empty")}
              </li>
            ) : null}
            {rows.map((note) => {
              const current = note.id === activeId
              const folder = (folders.data ?? []).find(
                (entry) => entry.id === note.folderId
              )
              return (
                <ContextMenu key={note.id}>
                  <ContextMenuTrigger asChild>
                    <li
                      className={cn(
                        "group flex items-center gap-2 px-3 py-2",
                        current ? "bg-accent/50" : "hover:bg-accent/30"
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          onSelect(note)
                          onOpenChange(false)
                        }}
                        aria-current={current ? "true" : undefined}
                        aria-label={note.title.trim() || t("notes.untitled")}
                        className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1 text-left"
                      >
                        {note.pinned ? (
                          <Pin
                            className="size-3 shrink-0 text-primary"
                            strokeWidth={2}
                            aria-hidden
                          />
                        ) : null}
                        <span className="min-w-0 flex-1">
                          {renaming === note.id ? (
                            <input
                              value={title}
                              autoFocus
                              onClick={(event) => event.stopPropagation()}
                              onChange={(event) => setTitle(event.target.value)}
                              onBlur={() => saveTitle(note)}
                              onKeyDown={(event) => {
                                if (event.key === "Enter") {
                                  saveTitle(note)
                                }
                                if (event.key === "Escape") {
                                  setRenaming(null)
                                }
                              }}
                              className="w-full min-w-0 rounded border border-border bg-background px-1.5 py-0.5 text-sm outline-none"
                              aria-label={t("notes.rename")}
                            />
                          ) : (
                            <span className="block truncate text-sm">
                              {note.title.trim() || t("notes.untitled")}
                            </span>
                          )}
                          <span className="mt-0.5 flex items-center gap-2 text-2xs text-muted-foreground">
                            <span className="truncate">
                              {plainText(note.body) ||
                                formatDate(note.updatedAt, i18n.language)}
                            </span>
                            {folder ? (
                              <span className="inline-flex shrink-0 items-center gap-1">
                                <span
                                  aria-hidden
                                  className="size-1.5 rounded-full"
                                  style={{
                                    background:
                                      folder.color || "var(--muted-foreground)",
                                  }}
                                />
                                {folder.name}
                              </span>
                            ) : null}
                          </span>
                        </span>
                      </button>

                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            className="size-7 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                            aria-label={
                              note.pinned ? t("notes.unpin") : t("notes.pin")
                            }
                            onClick={() =>
                              void run(api.pinNote(note.id, !note.pinned))
                            }
                          >
                            {note.pinned ? (
                              <PinOff className="size-3.5" strokeWidth={1.75} />
                            ) : (
                              <Pin className="size-3.5" strokeWidth={1.75} />
                            )}
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>
                          {note.pinned ? t("notes.unpin") : t("notes.pin")}
                        </TooltipContent>
                      </Tooltip>

                      <DropdownMenu>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <DropdownMenuTrigger asChild>
                              <Button
                                variant="ghost"
                                size="icon-sm"
                                className="size-7 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                                aria-label={t("notes.rename")}
                              >
                                <MoreHorizontal
                                  className="size-3.5"
                                  strokeWidth={1.75}
                                />
                              </Button>
                            </DropdownMenuTrigger>
                          </TooltipTrigger>
                          <TooltipContent>{t("notes.rename")}</TooltipContent>
                        </Tooltip>
                        <DropdownMenuContent align="end" className="min-w-40">
                          <DropdownMenuItem
                            onSelect={() => {
                              setRenaming(note.id)
                              setTitle(note.title)
                            }}
                          >
                            {t("notes.rename")}
                          </DropdownMenuItem>
                          <DropdownMenuSub>
                            <DropdownMenuSubTrigger>
                              {t("notes.tag")}
                            </DropdownMenuSubTrigger>
                            <DropdownMenuSubContent>
                              <DropdownMenuItem
                                onSelect={() =>
                                  void run(api.setNoteFolder(note.id, null))
                                }
                              >
                                <span className="flex-1">
                                  {t("notes.noTag")}
                                </span>
                                {note.folderId === null ? (
                                  <Check className="size-3.5" strokeWidth={2} />
                                ) : null}
                              </DropdownMenuItem>
                              {(folders.data ?? []).map((choice: Folder) => (
                                <DropdownMenuItem
                                  key={choice.id}
                                  onSelect={() =>
                                    void run(
                                      api.setNoteFolder(note.id, choice.id)
                                    )
                                  }
                                >
                                  <span
                                    aria-hidden
                                    className="size-1.5 rounded-full"
                                    style={{
                                      background:
                                        choice.color ||
                                        "var(--muted-foreground)",
                                    }}
                                  />
                                  <span className="flex-1">{choice.name}</span>
                                  {note.folderId === choice.id ? (
                                    <Check
                                      className="size-3.5"
                                      strokeWidth={2}
                                    />
                                  ) : null}
                                </DropdownMenuItem>
                              ))}
                            </DropdownMenuSubContent>
                          </DropdownMenuSub>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            variant="destructive"
                            onSelect={() => setDeleting(note)}
                          >
                            {t("common.delete")}
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </li>
                  </ContextMenuTrigger>
                  <ContextMenuContent>
                    <ContextMenuItem
                      onSelect={() =>
                        void run(api.pinNote(note.id, !note.pinned))
                      }
                    >
                      {note.pinned ? t("notes.unpin") : t("notes.pin")}
                    </ContextMenuItem>
                    <ContextMenuItem
                      onSelect={() => {
                        setRenaming(note.id)
                        setTitle(note.title)
                      }}
                    >
                      {t("notes.rename")}
                    </ContextMenuItem>
                    <ContextMenuSeparator />
                    <ContextMenuItem
                      variant="destructive"
                      onSelect={() => setDeleting(note)}
                    >
                      {t("common.delete")}
                    </ContextMenuItem>
                  </ContextMenuContent>
                </ContextMenu>
              )
            })}
          </ul>
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={deleting !== null}
        onOpenChange={(next) => {
          if (!next) {
            setDeleting(null)
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("notes.deleteTitle")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("notes.deleteBody")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (deleting) {
                  onDeleted(deleting.id)
                  void run(api.deleteNote(deleting.id))
                }
                setDeleting(null)
              }}
            >
              {t("common.delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
