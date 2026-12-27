import { useCallback, useEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { Pencil, Pin, PinOff, Plus, Trash2 } from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { ExpandableSearch } from "@/components/expandable-search"
import { ListPagination } from "@/components/list-pagination"
import { RichNoteEditor } from "@/components/rich-note-editor"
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
import { Button } from "@/components/ui/button"
import { ButtonGroup } from "@/components/ui/button-group"
import { Checkbox } from "@/components/ui/checkbox"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu"
import { Input } from "@/components/ui/input"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { useQuery } from "@/hooks/use-query"

import { persistentToast } from "@/lib/action-toast"
import { api } from "@/lib/api"
import {
  DICTATION_COMMAND_EVENT,
  type DictationCommand,
} from "@/lib/dictation-commands"
import { formatDate } from "@/lib/format"
import { favoriteFirst } from "@/lib/suggest-template"
import { cn } from "@/lib/utils"
import type { Note } from "@/lib/types"

function displayTitle(note: Note, untitled: string): string {
  const title = note.title.trim()
  if (title) {
    return title
  }
  for (const line of note.body.split("\n")) {
    const plain = line.replace(/[#>*`-]/g, "").trim()
    if (plain) {
      return plain.slice(0, 80)
    }
  }
  return untitled
}

function sortNotes(list: Note[]): Note[] {
  return list.toSorted((a, b) =>
    a.pinned !== b.pinned
      ? a.pinned
        ? -1
        : 1
      : b.updatedAt.localeCompare(a.updatedAt)
  )
}

const EMPTY_NOTES: Note[] = []
const PAGE_SIZE = 10

export function NotesView({
  initialNoteId,
  onInitialNoteOpened,
  backSignal,
  onDraftChange,
}: {
  initialNoteId?: string | null
  onInitialNoteOpened?: () => void
  backSignal?: number
  onDraftChange?: (open: boolean) => void
} = {}) {
  const { t, i18n } = useTranslation()
  const [query, setQuery] = useState("")
  const [debounced, setDebounced] = useState("")
  const [draft, setDraft] = useState<Note | null>(null)
  const [titleEditing, setTitleEditing] = useState(false)
  const [titlebarEnd, setTitlebarEnd] = useState<HTMLElement | null>(null)
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- portal target lives in shell DOM, resolved after mount
    setTitlebarEnd(document.getElementById("titlebar-end"))
  }, [])
  const [deleteTargets, setDeleteTargets] = useState<Note[] | null>(null)
  const [page, setPage] = useState(1)
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set())
  const lastCheckedRef = useRef<string | null>(null)
  const savedRef = useRef("")
  const draftRef = useRef<Note | null>(null)
  const saveTimerRef = useRef<number | undefined>(undefined)

  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(query.trim()), 250)
    return () => window.clearTimeout(timer)
  }, [query])

  const notes = useQuery(
    () => (debounced ? api.searchNotes(debounced) : api.listNotes()),
    [debounced]
  )
  const templates = useQuery(api.templates, [])
  const list = notes.data ?? EMPTY_NOTES
  const pageCount = Math.max(1, Math.ceil(list.length / PAGE_SIZE))
  const safePage = Math.min(Math.max(page, 1), pageCount)
  const pageStart = (safePage - 1) * PAGE_SIZE
  const pageRows = list.slice(pageStart, pageStart + PAGE_SIZE)
  const { setData: setNotesData } = notes
  const listRef = useRef<Note[]>([])
  useEffect(() => {
    listRef.current = notes.data ?? EMPTY_NOTES
  }, [notes.data])

  const flushDraft = useCallback(() => {
    if (saveTimerRef.current !== undefined) {
      window.clearTimeout(saveTimerRef.current)
      saveTimerRef.current = undefined
    }
    const current = draftRef.current
    if (!current) {
      return
    }
    const payload = JSON.stringify({
      title: current.title,
      body: current.body,
      pinned: current.pinned,
    })
    if (payload === savedRef.current) {
      return
    }
    const saving: Note = { ...current, updatedAt: new Date().toISOString() }
    savedRef.current = payload
    api
      .saveNote(saving)
      .then((saved) => {
        setNotesData(
          sortNotes(
            listRef.current.map((note) => (note.id === saved.id ? saved : note))
          )
        )
      })
      .catch((failure: unknown) => {
        if (savedRef.current === payload) {
          savedRef.current = ""
        }
        toast.error(String(failure))
      })
  }, [setNotesData])

  const select = useCallback(
    (note: Note) => {
      flushDraft()
      setChecked(new Set())
      setTitleEditing(false)
      setDraft(note)
      draftRef.current = note
      savedRef.current = JSON.stringify({
        title: note.title,
        body: note.body,
        pinned: note.pinned,
      })
    },
    [flushDraft]
  )

  const closeDraft = useCallback(() => {
    flushDraft()
    draftRef.current = null
    setTitleEditing(false)
    setDraft(null)
  }, [flushDraft])

  useEffect(() => {
    onDraftChange?.(draft !== null)
  }, [draft, onDraftChange])

  const backSignalRef = useRef(backSignal)
  useEffect(() => {
    if (backSignalRef.current === backSignal) {
      return
    }
    backSignalRef.current = backSignal
    if (draftRef.current) {
      closeDraft()
    }
  }, [backSignal, closeDraft])

  const toggleChecked = useCallback((id: string) => {
    lastCheckedRef.current = id
    setChecked((current) => {
      const next = new Set(current)
      if (next.has(id)) {
        next.delete(id)
      } else {
        next.add(id)
      }
      return next
    })
  }, [])

  const toggleCheckedRange = useCallback(
    (id: string, shift: boolean) => {
      const anchor = lastCheckedRef.current
      if (!shift || !anchor || anchor === id) {
        toggleChecked(id)
        return
      }
      const from = list.findIndex((note) => note.id === anchor)
      const to = list.findIndex((note) => note.id === id)
      if (from < 0 || to < 0) {
        toggleChecked(id)
        return
      }
      const [lo, hi] = from <= to ? [from, to] : [to, from]
      setChecked((current) => {
        const adding = !current.has(id)
        const next = new Set(current)
        for (let index = lo; index <= hi; index += 1) {
          if (adding) {
            next.add(list[index].id)
          } else {
            next.delete(list[index].id)
          }
        }
        return next
      })
      lastCheckedRef.current = id
    },
    [list, toggleChecked]
  )

  const clearChecked = useCallback(() => setChecked(new Set()), [])

  const setPinned = useCallback(
    async (targets: Note[], pinned: boolean) => {
      if (targets.length === 0) {
        return
      }
      try {
        const saved = await Promise.all(
          targets.map((note) => {
            const source = draft?.id === note.id ? draft : note
            return api.saveNote({ ...source, pinned })
          })
        )
        const byId = new Map(saved.map((note) => [note.id, note]))
        setNotesData(
          sortNotes(listRef.current.map((note) => byId.get(note.id) ?? note))
        )
        if (draft && byId.has(draft.id)) {
          const next = byId.get(draft.id) as Note
          savedRef.current = JSON.stringify({
            title: next.title,
            body: next.body,
            pinned: next.pinned,
          })
          setDraft(next)
          draftRef.current = next
        }
      } catch (failure) {
        toast.error(String(failure))
      }
    },
    [draft, setNotesData]
  )

  const trashNotes = useCallback(
    async (targets: Note[]) => {
      if (targets.length === 0) {
        return
      }
      const ids = new Set(targets.map((note) => note.id))
      try {
        await Promise.all(targets.map((note) => api.trashNote(note.id)))
        setNotesData(listRef.current.filter((note) => !ids.has(note.id)))
        if (draft && ids.has(draft.id)) {
          if (saveTimerRef.current !== undefined) {
            window.clearTimeout(saveTimerRef.current)
            saveTimerRef.current = undefined
          }
          draftRef.current = null
          setDraft(null)
        }
        setChecked((current) => {
          const next = new Set(current)
          for (const id of ids) {
            next.delete(id)
          }
          return next
        })
        persistentToast({
          message:
            targets.length === 1
              ? t("notes.deletedOne")
              : t("notes.deletedMany", { count: targets.length }),
          action: {
            label: t("common.undo"),
            onClick: async () => {
              await Promise.all(targets.map((note) => api.restoreNote(note.id)))
              notes.reload()
            },
          },
        })
      } catch (failure) {
        toast.error(String(failure))
      }
    },
    [draft, setNotesData, t]
  )

  useEffect(() => {
    draftRef.current = draft
    if (!draft) {
      return
    }
    const payload = JSON.stringify({
      title: draft.title,
      body: draft.body,
      pinned: draft.pinned,
    })
    if (payload === savedRef.current) {
      return
    }
    const timer = window.setTimeout(() => {
      saveTimerRef.current = undefined
      flushDraft()
    }, 700)
    saveTimerRef.current = timer
    return () => {
      window.clearTimeout(timer)
      if (saveTimerRef.current === timer) {
        saveTimerRef.current = undefined
      }
    }
  }, [draft, flushDraft])

  useEffect(
    () => () => {
      flushDraft()
    },
    [flushDraft]
  )

  const createNote = useCallback(
    async (content?: { title: string; body: string }) => {
      flushDraft()
      const now = new Date().toISOString()
      const note: Note = {
        id: crypto.randomUUID(),
        title: content?.title ?? "",
        body: content?.body ?? "",
        createdAt: now,
        updatedAt: now,
        pinned: false,
        folderId: null,
      }
      try {
        const saved = await api.saveNote(note)
        setNotesData([saved, ...listRef.current])
        select(saved)
        if (content) {
          toast.success(content.title ? "Created new note" : "Created note")
        } else {
          toast.success(t("notes.created", { defaultValue: "Note created" }))
        }
      } catch (failure) {
        toast.error(String(failure))
      }
    },
    [flushDraft, select, setNotesData, t]
  )

  const openedNoteRef = useRef<string | null>(null)
  useEffect(() => {
    if (!initialNoteId || openedNoteRef.current === initialNoteId) {
      return
    }
    const note = (notes.data ?? []).find((item) => item.id === initialNoteId)
    if (!note) {
      return
    }
    openedNoteRef.current = initialNoteId
    const timer = window.setTimeout(() => {
      select(note)
      onInitialNoteOpened?.()
    }, 0)
    return () => window.clearTimeout(timer)
  }, [initialNoteId, notes.data, onInitialNoteOpened, select])

  useEffect(() => {
    const onCommand = (event: Event) => {
      const command = (event as CustomEvent<DictationCommand>).detail
      if (!command) {
        return
      }
      if (command.kind === "new_note") {
        void createNote({ title: command.title, body: command.body })
        return
      }
      if (command.kind === "append_note") {
        if (!draft) {
          toast.error("Open a note first")
          return
        }
        const body = draft.body.trimEnd()
        setDraft({
          ...draft,
          body: body ? `${body}\n\n${command.text}` : command.text,
        })
        toast.success("Text appended to note")
        return
      }
      if (command.kind === "save_note") {
        if (!draft) {
          toast.error("Open a note first")
          return
        }
        const saving: Note = { ...draft, updatedAt: new Date().toISOString() }
        const payload = JSON.stringify({
          title: saving.title,
          body: saving.body,
          pinned: saving.pinned,
        })
        void api
          .saveNote(saving)
          .then((saved) => {
            savedRef.current = payload
            setDraft(saved)
            notes.setData(
              sortNotes(
                listRef.current.map((note) =>
                  note.id === saved.id ? saved : note
                )
              )
            )
            toast.success("Note saved")
          })
          .catch((failure: unknown) => toast.error(String(failure)))
        return
      }
      if (command.kind === "discard_note") {
        if (!draft) {
          return
        }
        setDraft(null)
        toast("Discarded unsaved note changes")
      }
    }
    window.addEventListener(DICTATION_COMMAND_EVENT, onCommand)
    return () => {
      window.removeEventListener(DICTATION_COMMAND_EVENT, onCommand)
    }
  }, [createNote, draft, notes])

  const selectedNotes = list.filter((note) => checked.has(note.id))
  const allPinned =
    selectedNotes.length > 0 && selectedNotes.every((note) => note.pinned)

  useSelectionToast({
    id: "selection-notes",
    message:
      checked.size > 0 ? t("notes.selected", { count: checked.size }) : "",
    cancelLabel: t("common.cancel"),
    selectAll: {
      label: t("common.selectAll"),
      onClick: () => setChecked(new Set(list.map((note) => note.id))),
      disabled: list.length === 0 || checked.size >= list.length,
    },
    actions:
      checked.size > 0
        ? [
            {
              label: t(allPinned ? "notes.unpin" : "notes.pin"),
              icon: allPinned ? (
                <PinOff className="size-3.5" strokeWidth={1.75} />
              ) : (
                <Pin className="size-3.5" strokeWidth={1.75} />
              ),
              onClick: () => void setPinned(selectedNotes, !allPinned),
            },
            {
              label: t("common.delete"),
              variant: "destructive" as const,
              icon: <Trash2 className="size-3.5" strokeWidth={1.75} />,
              onClick: () => setDeleteTargets(selectedNotes),
            },
          ]
        : [],
    onCancel: clearChecked,
  })

  const newNoteButton = (
    <Button variant="outline" size="sm" onClick={() => void createNote()}>
      <Plus className="size-3.5" strokeWidth={1.75} />
      {t("notes.new")}
    </Button>
  )

  const draftActions = draft ? (
    <TooltipProvider delayDuration={300}>
      <ButtonGroup>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="outline"
              size="icon-sm"
              aria-label={t(draft.pinned ? "notes.unpin" : "notes.pin")}
              onClick={() => setDraft({ ...draft, pinned: !draft.pinned })}
            >
              {draft.pinned ? (
                <PinOff className="size-3.5" strokeWidth={1.75} />
              ) : (
                <Pin className="size-3.5" strokeWidth={1.75} />
              )}
            </Button>
          </TooltipTrigger>
          <TooltipContent>
            {t(draft.pinned ? "notes.unpin" : "notes.pin")}
          </TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="outline"
              size="icon-sm"
              aria-label={t("notes.delete")}
              onClick={() => setDeleteTargets([draft])}
            >
              <Trash2 className="size-3.5" strokeWidth={1.75} />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{t("notes.delete")}</TooltipContent>
        </Tooltip>
      </ButtonGroup>
    </TooltipProvider>
  ) : null

  return (
    <>
      <div className="animate-rise mx-auto flex h-full min-h-0 w-full max-w-3xl flex-col px-6 py-8">
        {draft ? null : (
          <section
            aria-label={t("notes.title")}
            className="flex min-h-0 flex-1 flex-col gap-5"
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <h1 className="font-serif text-3xl leading-[1.1] tracking-[-0.01em]">
                  {t("notes.title")}
                </h1>
                {list.length > 0 ? (
                  <span className="rounded-full border border-border/70 bg-muted/40 px-2.5 py-0.5 font-mono text-xs text-muted-foreground tabular-nums">
                    {list.length}
                  </span>
                ) : null}
              </div>
              <div className="flex min-w-0 items-center gap-2">
                <ExpandableSearch
                  value={query}
                  onChange={(value) => {
                    setQuery(value)
                    setPage(1)
                    clearChecked()
                  }}
                  placeholder={t("notes.search")}
                  ariaLabel={t("notes.search")}
                />
                {titlebarEnd ? null : newNoteButton}
              </div>
            </div>
            <p className="-mt-2 text-xs text-muted-foreground">
              {t("notes.subtitle")}
            </p>
            <div className="min-h-0 flex-1 overflow-y-auto">
              {notes.loading ? (
                <p className="py-4 text-sm text-muted-foreground">
                  {t("common.loading")}…
                </p>
              ) : list.length === 0 ? (
                <div className="flex h-full items-center justify-center py-16 text-center">
                  <div className="max-w-xs">
                    <p className="font-serif text-xl">{t("notes.empty")}</p>
                    <p className="mt-2 text-sm text-muted-foreground">
                      {t("notes.emptyHint")}
                    </p>
                  </div>
                </div>
              ) : (
                pageRows.map((note) => (
                  <ContextMenu key={note.id}>
                    <ContextMenuTrigger asChild>
                      <div className="group flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-muted-foreground transition-colors hover:bg-sidebar-accent/60 hover:text-sidebar-foreground">
                        <span
                          onClickCapture={(event) => {
                            if (event.shiftKey) {
                              event.preventDefault()
                              event.stopPropagation()
                              toggleCheckedRange(note.id, true)
                            }
                          }}
                        >
                          <Checkbox
                            checked={checked.has(note.id)}
                            onCheckedChange={() => toggleChecked(note.id)}
                            aria-label={displayTitle(note, t("notes.untitled"))}
                          />
                        </span>
                        <button
                          type="button"
                          onClick={() => select(note)}
                          className="flex min-w-0 flex-1 items-start justify-between gap-2 text-left"
                        >
                          <span className="min-w-0">
                            <span className="block truncate text-sm font-medium text-foreground">
                              {displayTitle(note, t("notes.untitled"))}
                            </span>
                            <span className="mt-0.5 block text-2xs">
                              {formatDate(note.updatedAt, i18n.language)}
                            </span>
                          </span>
                          {note.pinned ? (
                            <Pin className="mt-0.5 size-3.5 shrink-0 text-primary" />
                          ) : null}
                        </button>
                      </div>
                    </ContextMenuTrigger>
                    <ContextMenuContent>
                      <ContextMenuItem onSelect={() => select(note)}>
                        {t("notes.open")}
                      </ContextMenuItem>
                      <ContextMenuItem
                        onSelect={() => void setPinned([note], !note.pinned)}
                      >
                        {note.pinned ? (
                          <PinOff className="size-3.5" strokeWidth={1.75} />
                        ) : (
                          <Pin className="size-3.5" strokeWidth={1.75} />
                        )}
                        {t(note.pinned ? "notes.unpin" : "notes.pin")}
                      </ContextMenuItem>
                      <ContextMenuSeparator />
                      <ContextMenuItem
                        variant="destructive"
                        onSelect={() => setDeleteTargets([note])}
                      >
                        <Trash2 className="size-3.5" strokeWidth={1.75} />
                        {t("notes.delete")}
                      </ContextMenuItem>
                    </ContextMenuContent>
                  </ContextMenu>
                ))
              )}
            </div>
            {list.length > PAGE_SIZE ? (
              <ListPagination
                page={safePage}
                pageCount={pageCount}
                total={list.length}
                onPageChange={setPage}
              />
            ) : null}
          </section>
        )}

        {draft ? (
          <section
            aria-label={t("notes.title")}
            className="flex min-w-0 flex-1 flex-col"
          >
            <>
              {titlebarEnd ? null : (
                <div className="flex items-center justify-end gap-2">
                  {draftActions}
                </div>
              )}
              <div className="mt-5 w-full">
                {titleEditing ? (
                  <Input
                    autoFocus
                    value={draft.title}
                    onChange={(event) =>
                      setDraft({ ...draft, title: event.target.value })
                    }
                    onBlur={() => setTitleEditing(false)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === "Escape") {
                        setTitleEditing(false)
                      }
                    }}
                    placeholder={t("notes.titlePlaceholder")}
                    aria-label={t("notes.titlePlaceholder")}
                    className="h-11 border-0 bg-transparent px-0 font-serif text-3xl leading-[1.1] tracking-[-0.01em] shadow-none focus-visible:ring-0 dark:bg-transparent"
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => setTitleEditing(true)}
                    className="group flex max-w-full min-w-0 cursor-text items-center gap-2 text-left"
                  >
                    <span
                      className={cn(
                        "truncate font-serif text-3xl leading-[1.1] tracking-[-0.01em]",
                        !draft.title && "text-muted-foreground"
                      )}
                    >
                      {draft.title || t("notes.titlePlaceholder")}
                    </span>
                    <Pencil
                      className="size-3.5 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-70"
                      strokeWidth={1.75}
                    />
                  </button>
                )}
              </div>
              <RichNoteEditor
                value={draft.body}
                onChange={(body) => setDraft({ ...draft, body })}
                placeholder={t("notes.bodyPlaceholder")}
                slashTemplates={favoriteFirst(templates.data ?? [])}
                className="rich-editor min-h-0 flex-1 overflow-y-auto pt-4 pb-10 [&>div]:mx-auto [&>div]:max-w-3xl"
              />
            </>
          </section>
        ) : null}

        <AlertDialog
          open={deleteTargets !== null}
          onOpenChange={(open) => {
            if (!open) {
              setDeleteTargets(null)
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
                  const targets = deleteTargets ?? []
                  setDeleteTargets(null)
                  void trashNotes(targets)
                }}
              >
                {t("notes.delete")}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
      {titlebarEnd
        ? createPortal(
            <>
              {draftActions}
              {newNoteButton}
            </>,
            titlebarEnd
          )
        : null}
    </>
  )
}
