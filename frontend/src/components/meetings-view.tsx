import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react"
import {
  ChevronLeft,
  ChevronRight,
  MoreHorizontal,
  Share2,
  Trash2,
  Upload,
} from "lucide-react"
import { useTranslation } from "react-i18next"

import { MeetingAppMark } from "@/components/brand-icon"
import { ExpandableSearch } from "@/components/expandable-search"
import { Highlight } from "@/components/highlight"
import { MetaDot } from "@/components/page-header"
import { StatusBadge } from "@/components/status-badge"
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
import { Checkbox } from "@/components/ui/checkbox"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty"
import { Kbd } from "@/components/ui/kbd"
import { Skeleton } from "@/components/ui/skeleton"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { useHotkeys } from "@/hooks/use-hotkeys"
import { useQuery } from "@/hooks/use-query"
import { toast } from "sonner"

import { Dialogs } from "@wailsio/runtime"
import { api } from "@/lib/api"
import { cn } from "@/lib/utils"
import { formatDate, formatLongDuration } from "@/lib/format"
import type { Language, MeetingListItem } from "@/lib/types"

interface MeetingsViewProps {
  languages: Language[]
  onOpen: (id: string) => void
  onRecord: () => void
  /** Show one folder instead of the whole library. */
  folderId?: string
  onCheckedChange?: (ids: string[]) => void
}

type Filter = "all" | "needs" | "ready"

const PAGE_SIZE = 10

export function MeetingsView(props: MeetingsViewProps) {
  const { languages, onOpen, onRecord, folderId } = props
  const { t } = useTranslation()
  const [query, setQuery] = useState("")
  const [filter, setFilter] = useState<Filter>("all")
  const [highlight, setHighlight] = useState(-1)
  const [page, setPage] = useState(1)
  const searchRef = useRef<HTMLInputElement>(null)

  const {
    meetings,
    rows: allRows,
    highlighted,
    debounced,
  } = useMeetingsRows({
    query,
    folderId,
    filter,
    highlight,
  })
  const pageCount = Math.max(1, Math.ceil(allRows.length / PAGE_SIZE))
  const highlightPage =
    highlighted >= 0
      ? Math.min(pageCount, Math.floor(highlighted / PAGE_SIZE) + 1)
      : 1
  const safePage = Math.min(Math.max(page, highlightPage), pageCount)
  const pageStart = (safePage - 1) * PAGE_SIZE
  const rows = allRows.slice(pageStart, pageStart + PAGE_SIZE)
  const pageHighlighted =
    highlighted >= pageStart && highlighted < pageStart + rows.length
      ? highlighted - pageStart
      : -1
  const {
    checked,
    toggleChecked,
    toggleCheckedRange,
    clearChecked,
    deleting,
    setDeleting,
    deleteError,
    setDeleteError,
    bulkOpen,
    setBulkOpen,
    confirmDelete,
    confirmBulkDelete,
  } = useMeetingsSelection({
    reload: meetings.reload,
    onCheckedChange: props.onCheckedChange,
  })

  useMeetingsKeys({
    rows: allRows,
    highlighted,
    onOpen,
    searchRef,
    onHighlight: setHighlight,
  })

  const total = meetings.data?.length ?? 0

  const importAudio = async () => {
    const selected = await Dialogs.OpenFile({
      Title: t("meetings.importAudioTitle"),
      Filters: [
        {
          DisplayName: "Audio",
          Pattern:
            "*.wav;*.flac;*.mp3;*.m4a;*.aac;*.ogg;*.opus;*.webm;*.aif;*.aiff",
        },
      ],
    })
    const [first] = selected
    if (typeof first !== "string") {
      return
    }
    const toastId = toast.loading(t("meetings.importAudioWorking"))
    try {
      const detail = await api.importAudio(first)
      toast.success(t("meetings.importAudioDone"), {
        id: toastId,
        description: detail.title,
      })
      onOpen(detail.id)
    } catch (failure) {
      toast.error(t("meetings.importAudio"), {
        id: toastId,
        description: String(failure),
      })
    }
  }

  return (
    <div className="animate-rise mx-auto flex w-full max-w-3xl flex-col gap-6 px-6 py-8">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <h1 className="font-serif text-2xl">{t("meetings.title")}</h1>
          {total > 0 ? (
            <span className="rounded-full border border-border/70 bg-muted/40 px-2.5 py-0.5 font-mono text-xs text-muted-foreground tabular-nums">
              {total}
            </span>
          ) : null}
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            className="rounded-full"
            onClick={() => void importAudio()}
          >
            <Upload className="size-4" strokeWidth={1.75} />
            {t("meetings.importAudio")}
          </Button>
          <Button className="rounded-full" onClick={onRecord}>
            {t("nav.newRecording")}
          </Button>
        </div>
      </div>

      {checked.size > 0 ? (
        <BulkBar
          count={checked.size}
          onClear={clearChecked}
          onDelete={() => setBulkOpen(true)}
        />
      ) : null}

      <div className="sticky top-0 z-20 -mx-6 bg-background/95 px-6 pt-1 pb-3 backdrop-blur">
        <MeetingsToolbar
          query={query}
          onQueryChange={(value) => {
            setQuery(value)
            setPage(1)
            setHighlight(-1)
          }}
          filter={filter}
          onFilterChange={(value) => {
            setFilter(value)
            setPage(1)
            setHighlight(-1)
          }}
          searchRef={searchRef}
        />
      </div>

      {deleteError ? (
        <p className="text-sm text-destructive" role="alert">
          {deleteError}
        </p>
      ) : null}

      <MeetingsList
        loading={meetings.loading}
        rows={rows}
        highlighted={pageHighlighted}
        checked={checked}
        debounced={debounced}
        filter={filter}
        previewOf={(meeting) =>
          debounced && meeting.snippet
            ? meeting.snippet
            : meeting.preview || languageLabel(languages, meeting.language)
        }
        onOpen={onOpen}
        onHighlight={(index) => setHighlight(pageStart + index)}
        toggleChecked={toggleChecked}
        toggleCheckedRange={(id, shift) =>
          toggleCheckedRange(id, shift, allRows)
        }
        copyMarkdown={(id) =>
          copyMarkdown(id, t("share.copied"), t("share.copyFailed"))
        }
        onDelete={(meeting) => {
          setDeleteError(null)
          setDeleting(meeting)
        }}
        onRecord={onRecord}
        total={total}
      />

      {allRows.length > PAGE_SIZE ? (
        <MeetingsPagination
          page={safePage}
          pageCount={pageCount}
          total={allRows.length}
          onPageChange={(next) => {
            setPage(next)
            setHighlight(-1)
          }}
        />
      ) : null}

      <ConfirmDialog
        open={bulkOpen}
        title={t("meetings.deleteTitle")}
        body={t("meetings.deleteSelectedBody", { count: checked.size })}
        onOpenChange={setBulkOpen}
        onConfirm={confirmBulkDelete}
      />
      <ConfirmDialog
        open={deleting !== null}
        title={t("meetings.deleteTitle")}
        body={
          t("meetings.deleteBody") + (deleting ? " — " + deleting.title : "")
        }
        onOpenChange={(open) => !open && setDeleting(null)}
        onConfirm={confirmDelete}
      />
    </div>
  )
}

function MeetingRow(props: {
  meeting: MeetingListItem
  query: string
  index: number
  highlighted: boolean
  checked: boolean
  preview: string
  onOpen: (id: string) => void
  onHighlight: (index: number) => void
  onToggleChecked: (id: string) => void
  onToggleCheckedRange: (id: string, shift: boolean) => void
  onCopyMarkdown: (id: string) => void
  onDelete: (meeting: MeetingListItem) => void
}) {
  const {
    meeting,
    query,
    index,
    highlighted,
    checked,
    preview,
    onOpen,
    onHighlight,
    onToggleChecked,
    onToggleCheckedRange,
    onCopyMarkdown,
    onDelete,
  } = props
  const { t, i18n } = useTranslation()
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          style={{ animationDelay: `${Math.min(index, 8) * 30}ms` }}
          className={cn(
            "group animate-rise flex items-center gap-3 rounded-2xl px-3 py-3 transition-colors",
            checked
              ? "bg-accent/60"
              : highlighted
                ? "bg-accent/40"
                : "hover:bg-accent/40"
          )}
          aria-selected={highlighted}
          role="listitem"
        >
          <span
            onClickCapture={(event) => {
              if (event.shiftKey) {
                event.preventDefault()
                event.stopPropagation()
                onToggleCheckedRange(meeting.id, true)
              }
            }}
          >
            <Checkbox
              checked={checked}
              onCheckedChange={() => onToggleChecked(meeting.id)}
              aria-label={meeting.title}
            />
          </span>
          <button
            type="button"
            onClick={() => {
              onHighlight(index)
              onOpen(meeting.id)
            }}
            className="flex min-w-0 flex-1 items-center gap-3 text-left"
          >
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-2">
                {meeting.app ? (
                  <MeetingAppMark
                    app={meeting.app}
                    className="size-3.5 text-muted-foreground"
                  />
                ) : null}
                <span className="truncate text-sm font-medium">
                  <Highlight text={meeting.title} query={query} />
                </span>
                <StatusBadge status={meeting.status} />
              </span>
              <span className="mt-0.5 flex items-center gap-1.5 truncate text-xs text-muted-foreground">
                <span className="truncate">
                  <Highlight text={preview} query={query} />
                </span>
              </span>
            </span>
            <span className="hidden w-32 shrink-0 items-center gap-1.5 text-xs text-muted-foreground sm:flex">
              <span className="font-mono tabular-nums">
                {formatLongDuration(meeting.durationMs)}
              </span>
              <MetaDot />
              <span className="truncate">
                {formatDate(meeting.startedAt, i18n.language).split(",")[0]}
              </span>
            </span>
          </button>

          <DropdownMenu>
            <TooltipProvider delayDuration={300}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={t("meeting.more")}
                      className="opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100"
                    >
                      <MoreHorizontal className="size-4" strokeWidth={1.75} />
                    </Button>
                  </DropdownMenuTrigger>
                </TooltipTrigger>
                <TooltipContent>{t("meeting.more")}</TooltipContent>
              </Tooltip>
            </TooltipProvider>
            <DropdownMenuContent align="end" className="min-w-48">
              <DropdownMenuItem onSelect={() => onOpen(meeting.id)}>
                {t("meetings.open")}
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() => void onCopyMarkdown(meeting.id)}
              >
                <Share2 className="size-3.5" strokeWidth={1.75} />
                {t("share.copyMarkdown")}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                variant="destructive"
                onSelect={() => onDelete(meeting)}
              >
                <Trash2 className="size-3.5" strokeWidth={1.75} />
                {t("meetings.delete")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent>
        <ContextMenuItem onSelect={() => onOpen(meeting.id)}>
          {t("meetings.open")}
        </ContextMenuItem>
        <ContextMenuItem onSelect={() => void onCopyMarkdown(meeting.id)}>
          <Share2 className="size-3.5" strokeWidth={1.75} />
          {t("share.copyMarkdown")}
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem
          variant="destructive"
          onSelect={() => onDelete(meeting)}
        >
          <Trash2 className="size-3.5" strokeWidth={1.75} />
          {t("meetings.delete")}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}

function BulkBar(props: {
  count: number
  onClear: () => void
  onDelete: () => void
}) {
  const { count, onClear, onDelete } = props
  const { t } = useTranslation()
  return (
    <div className="flex items-center gap-2 rounded-xl border border-border/70 bg-muted/40 px-3 py-2">
      <span className="text-sm">{t("meetings.selected", { count })}</span>
      <Button variant="ghost" size="sm" onClick={onClear}>
        {t("common.cancel")}
      </Button>
      <Button
        variant="destructive"
        size="sm"
        className="ml-auto"
        onClick={onDelete}
      >
        <Trash2 className="size-3.5" strokeWidth={1.75} />
        {t("meetings.delete")}
      </Button>
    </div>
  )
}

function ConfirmDialog(props: {
  open: boolean
  title: string
  body: string
  onOpenChange: (open: boolean) => void
  onConfirm: () => void
}) {
  const { open, title, body, onOpenChange, onConfirm } = props
  const { t } = useTranslation()
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{body}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm}>
            {t("meetings.delete")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
function MeetingsToolbar(props: {
  query: string
  onQueryChange: (value: string) => void
  filter: Filter
  onFilterChange: (filter: Filter) => void
  searchRef: RefObject<HTMLInputElement | null>
}) {
  const { query, onQueryChange, filter, onFilterChange, searchRef } = props
  const { t } = useTranslation()
  return (
    <div className="flex flex-wrap items-center gap-2">
      <ExpandableSearch
        value={query}
        onChange={onQueryChange}
        placeholder={t("meetings.search")}
        ariaLabel={t("meetings.search")}
        inputRef={searchRef}
        className="max-w-sm"
      />
      <ToggleGroup
        type="single"
        value={filter}
        onValueChange={(value) => value && onFilterChange(value as Filter)}
        size="sm"
        className="ml-auto rounded-full bg-muted/40 p-1"
      >
        <ToggleGroupItem
          value="all"
          className="h-9 rounded-full px-4 text-sm data-[state=on]:bg-primary data-[state=on]:text-primary-foreground data-[state=on]:shadow-sm"
        >
          {t("meetings.filterAll")}
        </ToggleGroupItem>
        <ToggleGroupItem
          value="needs"
          className="h-9 rounded-full px-4 text-sm data-[state=on]:bg-primary data-[state=on]:text-primary-foreground data-[state=on]:shadow-sm"
        >
          {t("meetings.filterNeeds")}
        </ToggleGroupItem>
        <ToggleGroupItem
          value="ready"
          className="h-9 rounded-full px-4 text-sm data-[state=on]:bg-primary data-[state=on]:text-primary-foreground data-[state=on]:shadow-sm"
        >
          {t("meetings.filterReady")}
        </ToggleGroupItem>
      </ToggleGroup>
    </div>
  )
}

async function copyMarkdown(id: string, copied: string, failed: string) {
  try {
    await navigator.clipboard.writeText(await api.meetingMarkdown(id))
    toast.success(copied)
  } catch (failure) {
    toast.error(failed, { description: String(failure) })
  }
}

function MeetingsList(props: {
  loading: boolean
  rows: MeetingListItem[]
  highlighted: number
  checked: ReadonlySet<string>
  debounced: string
  filter: Filter
  previewOf: (meeting: MeetingListItem) => string
  onOpen: (id: string) => void
  onHighlight: (index: number) => void
  toggleChecked: (id: string) => void
  toggleCheckedRange: (id: string, shift: boolean) => void
  copyMarkdown: (id: string) => void
  onDelete: (meeting: MeetingListItem) => void
  onRecord: () => void
  total: number
}) {
  const {
    loading,
    rows,
    highlighted,
    checked,
    debounced,
    filter,
    previewOf,
    onOpen,
    onHighlight,
    toggleChecked,
    toggleCheckedRange,
    copyMarkdown,
    onDelete,
    onRecord,
    total,
  } = props
  const { t } = useTranslation()
  if (loading) {
    return (
      <div className="space-y-1.5">
        {Array.from({ length: 4 }, (_, index) => (
          <div
            key={index}
            className="flex items-center gap-4 rounded-2xl px-3 py-3"
          >
            <div className="flex-1 space-y-2">
              <Skeleton className="h-3.5 w-48" />
              <Skeleton className="h-3 w-72" />
            </div>
            <Skeleton className="h-3 w-16" />
            <Skeleton className="h-3 w-24" />
          </div>
        ))}
      </div>
    )
  }
  if (rows.length === 0) {
    return (
      <Empty className="border-t border-border/70 pt-12">
        <EmptyHeader>
          <EmptyTitle>
            {debounced || filter !== "all"
              ? t("meetings.noResults")
              : t("meetings.empty")}
          </EmptyTitle>
          <EmptyDescription>
            {debounced || filter !== "all"
              ? t("meetings.noResultsHint")
              : t("meetings.emptyHint")}
          </EmptyDescription>
        </EmptyHeader>
        {!debounced && filter === "all" ? (
          <Button size="sm" onClick={onRecord}>
            {t("nav.newRecording")}
          </Button>
        ) : null}
      </Empty>
    )
  }
  return (
    <>
      <div className="space-y-1.5">
        {rows.map((meeting, index) => (
          <MeetingRow
            key={meeting.id}
            meeting={meeting}
            query={debounced}
            index={index}
            highlighted={highlighted === index}
            checked={checked.has(meeting.id)}
            preview={previewOf(meeting)}
            onOpen={onOpen}
            onHighlight={onHighlight}
            onToggleChecked={toggleChecked}
            onToggleCheckedRange={toggleCheckedRange}
            onCopyMarkdown={copyMarkdown}
            onDelete={onDelete}
          />
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-3 text-2xs text-muted-foreground">
        <span className="flex items-center gap-1">
          <Kbd>↑</Kbd>
          <Kbd>↓</Kbd>
          {t("meetings.moveHint")}
        </span>
        <span className="flex items-center gap-1">
          <Kbd>↵</Kbd>
          {t("meetings.openHint")}
        </span>
        {total > rows.length ? (
          <span className="ml-auto font-mono tabular-nums">
            {rows.length}/{total}
          </span>
        ) : null}
      </div>
    </>
  )
}

function MeetingsPagination(props: {
  page: number
  pageCount: number
  total: number
  onPageChange: (page: number) => void
}) {
  const { page, pageCount, total, onPageChange } = props
  const { t } = useTranslation()
  const pages: number[] = []
  for (let value = 1; value <= pageCount; value++) {
    if (value === 1 || value === pageCount || Math.abs(value - page) <= 1) {
      pages.push(value)
    } else if (pages[pages.length - 1] !== -1) {
      pages.push(-1)
    }
  }
  return (
    <nav
      aria-label={t("meetings.pagination")}
      className="flex flex-wrap items-center gap-2"
    >
      <Button
        size="sm"
        variant="outline"
        disabled={page <= 1}
        onClick={() => onPageChange(page - 1)}
        aria-label={t("meetings.previousPage")}
      >
        <ChevronLeft className="size-3.5" strokeWidth={1.75} />
        {t("meetings.previousPage")}
      </Button>
      <div className="flex items-center gap-1">
        {pages.map((value, index) =>
          value === -1 ? (
            <span key={`gap-${index}`} className="px-1 text-muted-foreground">
              …
            </span>
          ) : (
            <Button
              key={value}
              size="sm"
              variant={value === page ? "default" : "ghost"}
              onClick={() => onPageChange(value)}
              aria-current={value === page ? "page" : undefined}
              className="min-w-8 px-2 font-mono tabular-nums"
            >
              {value}
            </Button>
          )
        )}
      </div>
      <Button
        size="sm"
        variant="outline"
        disabled={page >= pageCount}
        onClick={() => onPageChange(page + 1)}
        aria-label={t("meetings.nextPage")}
      >
        {t("meetings.nextPage")}
        <ChevronRight className="size-3.5" strokeWidth={1.75} />
      </Button>
      <span className="ml-auto font-mono text-xs text-muted-foreground tabular-nums">
        {t("meetings.pageOf", { page, total: pageCount, count: total })}
      </span>
    </nav>
  )
}

function useMeetingsKeys(props: {
  rows: MeetingListItem[]
  highlighted: number
  onOpen: (id: string) => void
  searchRef: RefObject<HTMLInputElement | null>
  onHighlight: Dispatch<SetStateAction<number>>
}) {
  const { rows, highlighted, onOpen, searchRef, onHighlight } = props
  useHotkeys([
    {
      combo: "mod+f",
      allowInInput: true,
      run: () => {
        searchRef.current?.focus()
        searchRef.current?.select()
      },
    },
    {
      combo: "arrowdown",
      run: () =>
        onHighlight((current) => Math.min(rows.length - 1, current + 1)),
    },
    {
      combo: "arrowup",
      run: () => onHighlight((current) => Math.max(0, current - 1)),
    },
    {
      combo: "enter",
      run: () => {
        const row = rows[highlighted]
        if (row) {
          onOpen(row.id)
        }
      },
    },
  ])
}

async function deleteMeetings(ids: string[]) {
  await Promise.all(ids.map((id) => api.deleteMeeting(id)))
}

function languageLabel(languages: Language[], code: string) {
  return (
    languages.find((language) => language.code === code)?.label ??
    code.toUpperCase()
  )
}

function useMeetingsRows(props: {
  query: string
  folderId?: string
  filter: Filter
  highlight: number
}) {
  const { query, folderId, filter, highlight } = props
  const [debounced, setDebounced] = useState("")
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(query.trim()), 200)
    return () => clearTimeout(timer)
  }, [query])
  const meetings = useQuery(
    () => api.listMeetings(debounced, folderId),
    [debounced, folderId]
  )
  const rows = (meetings.data ?? []).filter((meeting) => {
    if (filter === "ready") {
      return meeting.status === "ready"
    }
    if (filter === "needs") {
      return meeting.status !== "ready"
    }
    return true
  })
  const highlighted = highlight >= 0 && highlight < rows.length ? highlight : -1
  return { meetings, rows, highlighted, debounced }
}

function useMeetingsSelection(props: {
  reload: () => void
  onCheckedChange?: (ids: string[]) => void
}) {
  const { reload } = props
  const [deleting, setDeleting] = useState<MeetingListItem | null>(null)
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set())
  useEffect(() => {
    props.onCheckedChange?.([...checked])
  }, [checked, props])
  const [bulkOpen, setBulkOpen] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)

  const lastCheckedRef = useRef<string | null>(null)
  const toggleChecked = (id: string) => {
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
  }
  const toggleCheckedRange = (
    id: string,
    shift: boolean,
    rows: MeetingListItem[]
  ) => {
    const anchor = lastCheckedRef.current
    if (!shift || !anchor || anchor === id) {
      toggleChecked(id)
      return
    }
    const from = rows.findIndex((row) => row.id === anchor)
    const to = rows.findIndex((row) => row.id === id)
    if (from < 0 || to < 0) {
      toggleChecked(id)
      return
    }
    const [lo, hi] = from <= to ? [from, to] : [to, from]
    const adding = !checked.has(id)
    setChecked((current) => {
      const next = new Set(current)
      for (let index = lo; index <= hi; index += 1) {
        if (adding) {
          next.add(rows[index].id)
        } else {
          next.delete(rows[index].id)
        }
      }
      return next
    })
    lastCheckedRef.current = id
  }

  const clearChecked = () => setChecked(new Set())

  const confirmDelete = useCallback(async () => {
    if (!deleting) {
      return
    }
    try {
      await deleteMeetings([deleting.id])
      setDeleting(null)
      reload()
    } catch (error) {
      setDeleteError(String(error))
    }
  }, [deleting, reload])

  const confirmBulkDelete = useCallback(async () => {
    try {
      await deleteMeetings([...checked])
      setBulkOpen(false)
      setChecked(new Set())
      reload()
    } catch (error) {
      setDeleteError(String(error))
    }
  }, [checked, reload])

  return {
    checked,
    toggleChecked,
    toggleCheckedRange,
    clearChecked,
    deleting,
    setDeleting,
    deleteError,
    setDeleteError,
    bulkOpen,
    setBulkOpen,
    confirmDelete,
    confirmBulkDelete,
  }
}
