import { useCallback, useState } from "react"
import { History, NotebookPen, Plus, Trash2 } from "lucide-react"
import { useTranslation } from "react-i18next"

import { NotesHistoryDialog } from "@/components/notes-history-dialog"
import { RichNoteEditor } from "@/components/rich-note-editor"
import { CopyNoteButton } from "@/components/share-menu"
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
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { useQuery } from "@/hooks/use-query"
import { api } from "@/lib/api"
import { formatDate } from "@/lib/format"
import type { Note } from "@/lib/types"

function blankNote(): Note {
  const now = new Date().toISOString()
  return {
    id: crypto.randomUUID(),
    title: "",
    body: "",
    createdAt: now,
    updatedAt: now,
    pinned: false,
    folderId: null,
  }
}

/**
 * The note's own title is the page heading. The list lives in a dialog so the
 * editor owns the canvas and a long note never competes with a rail.
 */
export function NotesView() {
  const { t, i18n } = useTranslation()
  const notes = useQuery(api.listNotes, [])
  const [draft, setDraft] = useState<Note | null>(null)
  const [deleting, setDeleting] = useState<Note | null>(null)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const rows = notes.data ?? []
  const active = draft ?? rows[0] ?? null
  const activeId = draft?.id ?? rows[0]?.id ?? null

  const select = useCallback((note: Note) => {
    setDraft(note)
  }, [])

  const startNew = useCallback(() => {
    setDraft(blankNote())
  }, [])

  const persist = useCallback(async () => {
    if (!active) {
      return
    }
    if (active.title.trim() === "" && active.body.trim() === "") {
      return
    }
    setError(null)
    try {
      const saved = await api.saveNote({
        ...active,
        updatedAt: new Date().toISOString(),
      })
      notes.setData(
        [saved, ...rows.filter((entry) => entry.id !== saved.id)].sort((a, b) =>
          b.updatedAt.localeCompare(a.updatedAt)
        )
      )
    } catch (failure) {
      setError(String(failure))
    }
    // `active` changes identity on every keystroke; the body and title are
    // read at call time, so the callback only needs the save targets.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active?.id, notes, rows])

  const remove = useCallback(async () => {
    if (!deleting) {
      return
    }
    try {
      await api.deleteNote(deleting.id)
      notes.setData(rows.filter((entry) => entry.id !== deleting.id))
      setDeleting(null)
      if (activeId === deleting.id) {
        setDraft(null)
      }
    } catch (failure) {
      setError(String(failure))
    }
  }, [activeId, deleting, notes, rows])

  return (
    <div className="animate-rise mx-auto flex h-full min-h-0 w-full max-w-5xl flex-col gap-5 px-6 py-8">
      {error ? (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      ) : null}

      {rows.length === 0 && !active ? (
        <Empty className="min-h-0 flex-1 justify-center border border-dashed border-border/70">
          <EmptyMedia variant="icon">
            <NotebookPen strokeWidth={1.75} />
          </EmptyMedia>
          <EmptyHeader>
            <EmptyTitle className="font-serif text-xl leading-tight">
              {t("notes.empty")}
            </EmptyTitle>
            <EmptyDescription>{t("notes.emptyHint")}</EmptyDescription>
          </EmptyHeader>
          <Button size="sm" onClick={startNew}>
            <Plus className="size-3.5" strokeWidth={1.75} />
            {t("notes.new")}
          </Button>
        </Empty>
      ) : active ? (
        <>
          <header className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0 flex-1">
              <input
                value={active.title}
                placeholder={t("notes.titlePlaceholder")}
                aria-label={t("notes.titlePlaceholder")}
                onChange={(event) =>
                  setDraft({ ...active, title: event.target.value })
                }
                onBlur={() => void persist()}
                className="w-full min-w-0 bg-transparent font-serif text-3xl leading-[1.1] tracking-[-0.01em] outline-none placeholder:text-muted-foreground/60"
              />
              <p className="mt-1.5 text-xs text-muted-foreground">
                {t("notes.updated", {
                  time: formatDate(active.updatedAt, i18n.language),
                })}
              </p>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-1.5">
              <CopyNoteButton note={active} />
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t("notes.delete")}
                    onClick={() => setDeleting(active)}
                  >
                    <Trash2 className="size-3.5" strokeWidth={1.75} />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{t("notes.delete")}</TooltipContent>
              </Tooltip>
              <span aria-hidden className="mx-0.5 h-4 w-px bg-border" />
              <Button variant="outline" onClick={() => setHistoryOpen(true)}>
                <History className="size-4" strokeWidth={1.75} />
                {t("notes.historyTitle")}
                <span className="text-2xs tabular-nums opacity-60">
                  {rows.length}
                </span>
              </Button>
              <Button onClick={startNew}>
                <Plus className="size-4" strokeWidth={1.75} />
                {t("notes.new")}
              </Button>
            </div>
          </header>

          <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-border/60 bg-card/20">
            <RichNoteEditor
              key={active.id}
              value={active.body}
              onChange={(body) => setDraft({ ...active, body })}
              onBlur={() => void persist()}
              placeholder={t("notes.bodyPlaceholder")}
              className="rich-editor min-h-0 w-full flex-1 overflow-y-auto px-4 pt-3 pb-4 text-[15px] leading-7 outline-none"
            />
          </div>
        </>
      ) : null}

      <AlertDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) {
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
            <AlertDialogAction onClick={() => void remove()}>
              {t("notes.delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <NotesHistoryDialog
        open={historyOpen}
        onOpenChange={setHistoryOpen}
        notes={rows}
        activeId={activeId}
        onSelect={select}
        onChanged={() => notes.reload()}
        onRenamed={(id, title) => {
          if (draft?.id === id) {
            setDraft({ ...draft, title })
          }
        }}
        onDeleted={(id) => {
          if (activeId === id) {
            setDraft(null)
          }
        }}
      />
    </div>
  )
}
