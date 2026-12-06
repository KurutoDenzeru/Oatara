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
import { cn } from "@/lib/utils"
import type { Conversation, Folder } from "@/lib/types"

interface ChatHistoryDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  conversations: Conversation[]
  activeId: string | null
  onOpen: (id: string) => void
  /** Reload the list after a rename, pin, tag, or delete. */
  onChanged: () => void
  /** The open chat was deleted; the page must leave it. */
  onDeleted?: (id: string) => void
}

/**
 * The chat list lives in a dialog so the transcript keeps the page. Each row
 * carries the same controls as a meeting: pin, rename, tag, delete.
 */
export function ChatHistoryDialog({
  open,
  onOpenChange,
  conversations,
  activeId,
  onOpen,
  onChanged,
  onDeleted,
}: ChatHistoryDialogProps) {
  const { t, i18n } = useTranslation()
  const folders = useQuery(api.folders, [])
  const [query, setQuery] = useState("")
  const [renaming, setRenaming] = useState<string | null>(null)
  const [title, setTitle] = useState("")
  const [deleting, setDeleting] = useState<Conversation | null>(null)

  const folderOf = (id: string | null) =>
    (folders.data ?? []).find((folder) => folder.id === id)

  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (!needle) {
      return conversations
    }
    return conversations.filter((entry) =>
      entry.title.toLowerCase().includes(needle)
    )
  }, [conversations, query])

  const run = async (work: Promise<unknown>) => {
    try {
      await work
      onChanged()
    } catch (failure) {
      toast.error(String(failure))
    }
  }

  const saveTitle = (entry: Conversation) => {
    const next = title.trim()
    setRenaming(null)
    if (next && next !== entry.title) {
      void run(api.renameChatConversation(entry.id, next))
    }
  }

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="gap-0 overflow-hidden p-0 sm:max-w-md">
          <DialogHeader className="gap-1 px-5 pt-5 pb-3">
            <DialogTitle className="font-serif text-xl leading-tight">
              {t("chat.historyTitle")}
            </DialogTitle>
            <DialogDescription className="text-xs">
              {t("chat.historyDescription")}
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
                placeholder={t("chat.searchHistory")}
                aria-label={t("chat.searchHistory")}
              />
            </InputGroup>
          </div>

          <ul className="max-h-[420px] overflow-y-auto border-t border-border/60 pb-1">
            {rows.length === 0 ? (
              <li className="px-5 py-6 text-center text-xs text-muted-foreground">
                {t("chat.historyEmpty")}
              </li>
            ) : null}
            {rows.map((entry) => {
              const current = entry.id === activeId
              const folder = folderOf(entry.folderId)
              return (
                <ContextMenu key={entry.id}>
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
                          onOpen(entry.id)
                          onOpenChange(false)
                        }}
                        aria-current={current ? "true" : undefined}
                        aria-label={entry.title}
                        className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1 text-left"
                      >
                        {entry.pinned ? (
                          <Pin
                            className="size-3 shrink-0 text-primary"
                            strokeWidth={2}
                            aria-hidden
                          />
                        ) : null}
                        <span className="min-w-0 flex-1">
                          {renaming === entry.id ? (
                            <input
                              value={title}
                              autoFocus
                              onClick={(event) => event.stopPropagation()}
                              onChange={(event) => setTitle(event.target.value)}
                              onBlur={() => saveTitle(entry)}
                              onKeyDown={(event) => {
                                if (event.key === "Enter") {
                                  saveTitle(entry)
                                }
                                if (event.key === "Escape") {
                                  setRenaming(null)
                                }
                              }}
                              className="w-full min-w-0 rounded border border-border bg-background px-1.5 py-0.5 text-sm outline-none"
                              aria-label={t("chat.rename")}
                            />
                          ) : (
                            <span className="block truncate text-sm">
                              {entry.title}
                            </span>
                          )}
                          <span className="mt-0.5 flex items-center gap-2 text-2xs text-muted-foreground">
                            {folder ? (
                              <span className="inline-flex items-center gap-1">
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
                            <span>
                              {formatDate(entry.updatedAt, i18n.language)}
                            </span>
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
                              entry.pinned ? t("chat.unpin") : t("chat.pin")
                            }
                            onClick={() =>
                              void run(
                                api.pinChatConversation(entry.id, !entry.pinned)
                              )
                            }
                          >
                            {entry.pinned ? (
                              <PinOff className="size-3.5" strokeWidth={1.75} />
                            ) : (
                              <Pin className="size-3.5" strokeWidth={1.75} />
                            )}
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>
                          {entry.pinned ? t("chat.unpin") : t("chat.pin")}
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
                                aria-label={t("chat.rename")}
                              >
                                <MoreHorizontal
                                  className="size-3.5"
                                  strokeWidth={1.75}
                                />
                              </Button>
                            </DropdownMenuTrigger>
                          </TooltipTrigger>
                          <TooltipContent>{t("chat.rename")}</TooltipContent>
                        </Tooltip>
                        <DropdownMenuContent align="end" className="min-w-40">
                          <DropdownMenuItem
                            onSelect={() => {
                              setRenaming(entry.id)
                              setTitle(entry.title)
                            }}
                          >
                            {t("chat.rename")}
                          </DropdownMenuItem>
                          <DropdownMenuSub>
                            <DropdownMenuSubTrigger>
                              {t("chat.tag")}
                            </DropdownMenuSubTrigger>
                            <DropdownMenuSubContent>
                              <DropdownMenuItem
                                onSelect={() =>
                                  void run(api.setChatFolder(entry.id, null))
                                }
                              >
                                <span className="flex-1">
                                  {t("chat.noTag")}
                                </span>
                                {entry.folderId === null ? (
                                  <Check className="size-3.5" strokeWidth={2} />
                                ) : null}
                              </DropdownMenuItem>
                              {(folders.data ?? []).map((folder) => (
                                <FolderChoice
                                  key={folder.id}
                                  folder={folder}
                                  active={entry.folderId === folder.id}
                                  onSelect={() =>
                                    void run(
                                      api.setChatFolder(entry.id, folder.id)
                                    )
                                  }
                                />
                              ))}
                            </DropdownMenuSubContent>
                          </DropdownMenuSub>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            variant="destructive"
                            onSelect={() => setDeleting(entry)}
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
                        void run(
                          api.pinChatConversation(entry.id, !entry.pinned)
                        )
                      }
                    >
                      {entry.pinned ? t("chat.unpin") : t("chat.pin")}
                    </ContextMenuItem>
                    <ContextMenuItem
                      onSelect={() => {
                        setRenaming(entry.id)
                        setTitle(entry.title)
                      }}
                    >
                      {t("chat.rename")}
                    </ContextMenuItem>
                    <ContextMenuSeparator />
                    <ContextMenuItem
                      variant="destructive"
                      onSelect={() => setDeleting(entry)}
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
            <AlertDialogTitle>
              {t("chat.deleteConversation", {
                title: deleting?.title ?? "",
              })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("common.confirm")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (deleting) {
                  onDeleted?.(deleting.id)
                  void run(api.deleteChatConversation(deleting.id))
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

function FolderChoice({
  folder,
  active,
  onSelect,
}: {
  folder: Folder
  active: boolean
  onSelect: () => void
}) {
  return (
    <DropdownMenuItem onSelect={onSelect}>
      <span
        aria-hidden
        className="size-1.5 rounded-full"
        style={{ background: folder.color || "var(--muted-foreground)" }}
      />
      <span className="flex-1">{folder.name}</span>
      {active ? <Check className="size-3.5" strokeWidth={2} /> : null}
    </DropdownMenuItem>
  )
}
