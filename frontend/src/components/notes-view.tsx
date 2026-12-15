import { useCallback, useEffect, useRef, useState } from "react"
import { Pin, PinOff, Plus, Search, Trash2 } from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { RichNoteEditor } from "@/components/rich-note-editor"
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
import { Input } from "@/components/ui/input"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { useQuery } from "@/hooks/use-query"

import { api } from "@/lib/api"
import {
  DICTATION_COMMAND_EVENT,
  type DictationCommand,
} from "@/lib/dictation-commands"
import { cn } from "@/lib/utils"
import { formatDate } from "@/lib/format"
import { favoriteFirst } from "@/lib/suggest-template"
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

export function NotesView({
  initialNoteId,
  onInitialNoteOpened,
}: {
  initialNoteId?: string | null
  onInitialNoteOpened?: () => void
} = {}) {
  const { t, i18n } = useTranslation()
  const [query, setQuery] = useState("")
  const [debounced, setDebounced] = useState("")
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [draft, setDraft] = useState<Note | null>(null)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const savedRef = useRef("")

  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(query.trim()), 250)
    return () => window.clearTimeout(timer)
  }, [query])

  const notes = useQuery(
    () => (debounced ? api.searchNotes(debounced) : api.listNotes()),
    [debounced]
  )
  const templates = useQuery(api.templates, [])
  const listRef = useRef<Note[]>([])
  useEffect(() => {
    listRef.current = notes.data ?? []
  }, [notes.data])

  const select = useCallback((note: Note) => {
    setSelectedId(note.id)
    setDraft(note)
    savedRef.current = JSON.stringify({
      title: note.title,
      body: note.body,
      pinned: note.pinned,
    })
  }, [])

  useEffect(() => {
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
      const saving: Note = {
        ...draft,
        updatedAt: new Date().toISOString(),
      }
      api
        .saveNote(saving)
        .then((saved) => {
          savedRef.current = payload
          notes.setData(
            sortNotes(
              listRef.current.map((note) =>
                note.id === saved.id ? saved : note
              )
            )
          )
        })
        .catch((failure: unknown) => {
          toast.error(String(failure))
        })
    }, 700)
    return () => window.clearTimeout(timer)
    // notes.setData stays stable across renders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft])

  const createNote = useCallback(
    async (content?: { title: string; body: string }) => {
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
        notes.setData([saved, ...listRef.current])
        select(saved)
        if (content) {
          toast.success(content.title ? "Created new note" : "Created note")
        }
      } catch (failure) {
        toast.error(String(failure))
      }
    },
    [notes, select]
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
        setSelectedId(null)
        toast("Discarded unsaved note changes")
      }
    }
    window.addEventListener(DICTATION_COMMAND_EVENT, onCommand)
    return () => {
      window.removeEventListener(DICTATION_COMMAND_EVENT, onCommand)
    }
  }, [createNote, draft, notes])

  const removeDraft = useCallback(async () => {
    if (!draft) {
      return
    }
    try {
      await api.trashNote(draft.id)
      notes.setData(listRef.current.filter((note) => note.id !== draft.id))
      setDraft(null)
      setSelectedId(null)
      setDeleteOpen(false)
    } catch (failure) {
      toast.error(String(failure))
    }
  }, [draft, notes])

  const list = notes.data ?? []

  return (
    <div className="animate-rise flex h-full min-h-0">
      <aside className="flex w-56 shrink-0 flex-col border-r border-border/70 sm:w-80">
        <div className="space-y-3 px-4 pt-6 pb-3">
          <div className="flex items-center gap-2.5">
            <h1 className="font-serif text-2xl">{t("notes.title")}</h1>
            {list.length > 0 ? (
              <span className="rounded-full border border-border/70 bg-muted/40 px-2.5 py-0.5 font-mono text-xs text-muted-foreground tabular-nums">
                {list.length}
              </span>
            ) : null}
          </div>
          <p className="text-xs text-muted-foreground">{t("notes.subtitle")}</p>
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={t("notes.search")}
                aria-label={t("notes.search")}
                className="rounded-full ps-9"
              />
            </div>
            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="outline"
                    size="icon"
                    className="shrink-0 rounded-full"
                    aria-label={t("notes.new")}
                    onClick={() => void createNote()}
                  >
                    <Plus className="size-4" strokeWidth={1.75} />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{t("notes.new")}</TooltipContent>
              </Tooltip>
            </TooltipProvider>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
          {notes.loading ? (
            <p className="px-3 py-4 text-sm text-muted-foreground">
              {t("common.loading")}…
            </p>
          ) : list.length === 0 ? null : (
            list.map((note) => (
              <button
                key={note.id}
                type="button"
                onClick={() => select(note)}
                className={cn(
                  "flex w-full items-start justify-between gap-2 rounded-lg px-3 py-2.5 text-left transition-colors",
                  note.id === selectedId
                    ? "bg-sidebar-accent text-sidebar-accent-foreground"
                    : "text-muted-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-foreground"
                )}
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
            ))
          )}
        </div>
      </aside>

      <section className="flex min-w-0 flex-1 flex-col">
        {draft ? (
          <>
            <div className="flex items-center gap-2 px-6 pt-5">
              <Input
                value={draft.title}
                onChange={(event) =>
                  setDraft({ ...draft, title: event.target.value })
                }
                placeholder={t("notes.titlePlaceholder")}
                aria-label={t("notes.titlePlaceholder")}
                className="max-w-md border-0 bg-transparent font-serif text-xl shadow-none focus-visible:ring-0"
              />
              <span className="flex-1" />
              <Button
                variant="ghost"
                size="icon"
                aria-label={t(draft.pinned ? "notes.unpin" : "notes.pin")}
                title={t(draft.pinned ? "notes.unpin" : "notes.pin")}
                onClick={() => setDraft({ ...draft, pinned: !draft.pinned })}
              >
                {draft.pinned ? (
                  <PinOff className="size-4" />
                ) : (
                  <Pin className="size-4" />
                )}
              </Button>
              <Button
                variant="ghost"
                size="icon"
                aria-label={t("notes.delete")}
                title={t("notes.delete")}
                onClick={() => setDeleteOpen(true)}
              >
                <Trash2 className="size-4" />
              </Button>
            </div>
            <RichNoteEditor
              value={draft.body}
              onChange={(body) => setDraft({ ...draft, body })}
              placeholder={t("notes.bodyPlaceholder")}
              slashTemplates={favoriteFirst(templates.data ?? [])}
              className="rich-editor min-h-0 flex-1 overflow-y-auto px-6 pt-2 pb-10 [&>div]:mx-auto [&>div]:max-w-3xl"
            />
          </>
        ) : (
          <div className="flex flex-1 items-center justify-center px-6">
            <div className="max-w-xs text-center">
              {list.length === 0 ? (
                <>
                  <p className="font-serif text-xl">{t("notes.empty")}</p>
                  <p className="mt-2 text-sm text-muted-foreground">
                    {t("notes.emptyHint")}
                  </p>
                </>
              ) : (
                <p className="text-sm text-muted-foreground">
                  {t("notes.emptyHint")}
                </p>
              )}
            </div>
          </div>
        )}
      </section>

      <AlertDialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("notes.deleteTitle")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("notes.deleteBody")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction onClick={() => void removeDraft()}>
              {t("notes.delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
