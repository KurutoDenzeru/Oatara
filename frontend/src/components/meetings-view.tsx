import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react"
import { FileDown, MoreHorizontal, Search, Share2, Trash2 } from "lucide-react"
import { useTranslation } from "react-i18next"

import { MeetingAppMark } from "@/components/brand-icon"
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
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group"
import { Kbd } from "@/components/ui/kbd"
import { Skeleton } from "@/components/ui/skeleton"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { useHotkeys } from "@/hooks/use-hotkeys"
import { useQuery } from "@/hooks/use-query"
import { toast } from "sonner"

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
}

type Filter = "all" | "needs" | "ready"

export function MeetingsView(props: MeetingsViewProps) {
  const { languages, onOpen, onRecord, folderId } = props
  const { t } = useTranslation()
  const [query, setQuery] = useState("")
  const [filter, setFilter] = useState<Filter>("all")
  const [highlight, setHighlight] = useState(-1)
  const searchRef = useRef<HTMLInputElement>(null)

  const { meetings, rows, highlighted, debounced } = useMeetingsRows({
    query,
    folderId,
    filter,
    highlight,
  })
  const {
    checked,
    toggleChecked,
    clearChecked,
    deleting,
    setDeleting,
    deleteError,
    setDeleteError,
    bulkOpen,
    setBulkOpen,
    confirmDelete,
    confirmBulkDelete,
  } = useMeetingsSelection({ reload: meetings.reload })

  useMeetingsKeys({
    rows,
    highlighted,
    onOpen,
    searchRef,
    onHighlight: setHighlight,
  })

  const total = meetings.data?.length ?? 0

  return (
    <div className="animate-rise mx-auto flex w-full max-w-5xl flex-col gap-6 px-6 py-8">
      <div className="flex justify-end">
        <Button onClick={onRecord}>{t("nav.newRecording")}</Button>
      </div>

      {checked.size > 0 ? (
        <BulkBar
          count={checked.size}
          onClear={clearChecked}
          onDelete={() => setBulkOpen(true)}
        />
      ) : null}

      <MeetingsToolbar
        query={query}
        onQueryChange={setQuery}
        filter={filter}
        onFilterChange={setFilter}
        searchRef={searchRef}
      />

      {deleteError ? (
        <p className="text-sm text-destructive" role="alert">
          {deleteError}
        </p>
      ) : null}

      <MeetingsList
        loading={meetings.loading}
        rows={rows}
        highlighted={highlighted}
        checked={checked}
        debounced={debounced}
        filter={filter}
        previewOf={(meeting) =>
          meeting.preview || languageLabel(languages, meeting.language)
        }
        onOpen={onOpen}
        onHighlight={setHighlight}
        toggleChecked={toggleChecked}
        copyMarkdown={(id) =>
          copyMarkdown(id, t("share.copied"), t("share.copyFailed"))
        }
        exportPage={(id) =>
          exportPage(id, t("share.exported"), t("share.exportFailed"))
        }
        onDelete={(meeting) => {
          setDeleteError(null)
          setDeleting(meeting)
        }}
        onRecord={onRecord}
        total={total}
      />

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
  index: number
  highlighted: boolean
  checked: boolean
  preview: string
  onOpen: (id: string) => void
  onHighlight: (index: number) => void
  onToggleChecked: (id: string) => void
  onCopyMarkdown: (id: string) => void
  onExportPage: (id: string) => void
  onDelete: (meeting: MeetingListItem) => void
}) {
  const {
    meeting,
    index,
    highlighted,
    checked,
    preview,
    onOpen,
    onHighlight,
    onToggleChecked,
    onCopyMarkdown,
    onExportPage,
    onDelete,
  } = props
  const { t, i18n } = useTranslation()
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          style={{ animationDelay: `${Math.min(index, 8) * 30}ms` }}
          className={cn(
            "group animate-rise flex items-center gap-3 border-b border-border/70 py-3.5 transition-colors",
            highlighted ? "bg-accent/50" : "hover:bg-muted/40"
          )}
          aria-selected={highlighted}
          role="listitem"
        >
          <Checkbox
            checked={checked}
            onCheckedChange={() => onToggleChecked(meeting.id)}
            aria-label={meeting.title}
          />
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
                  {meeting.title}
                </span>
                <StatusBadge status={meeting.status} />
              </span>
              <span className="mt-0.5 flex items-center gap-1.5 truncate text-xs text-muted-foreground">
                <span className="truncate">{preview}</span>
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
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t("meetings.open")}
                className="opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100"
              >
                <MoreHorizontal className="size-4" strokeWidth={1.75} />
              </Button>
            </DropdownMenuTrigger>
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
              <DropdownMenuItem onSelect={() => void onExportPage(meeting.id)}>
                <FileDown className="size-3.5" strokeWidth={1.75} />
                {t("share.exportPage")}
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
        <ContextMenuItem onSelect={() => void onExportPage(meeting.id)}>
          <FileDown className="size-3.5" strokeWidth={1.75} />
          {t("share.exportPage")}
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
      <InputGroup className="w-full max-w-sm min-w-0">
        <InputGroupAddon>
          <Search className="size-3.5 shrink-0" strokeWidth={1.75} />
        </InputGroupAddon>
        <InputGroupInput
          ref={searchRef}
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
          placeholder={t("meetings.search")}
          aria-label={t("meetings.search")}
        />
        <InputGroupAddon
          align="inline-end"
          className="shrink-0 has-[>kbd]:mr-0"
        >
          <Kbd>⌘F</Kbd>
        </InputGroupAddon>
      </InputGroup>
      <ToggleGroup
        type="single"
        value={filter}
        onValueChange={(value) => value && onFilterChange(value as Filter)}
        size="sm"
        className="ml-auto rounded-xl bg-muted/40 p-1"
      >
        <ToggleGroupItem
          value="all"
          className="h-9 px-4 text-sm data-[state=on]:bg-primary data-[state=on]:text-primary-foreground data-[state=on]:shadow-sm"
        >
          {t("meetings.filterAll")}
        </ToggleGroupItem>
        <ToggleGroupItem
          value="needs"
          className="h-9 px-4 text-sm data-[state=on]:bg-primary data-[state=on]:text-primary-foreground data-[state=on]:shadow-sm"
        >
          {t("meetings.filterNeeds")}
        </ToggleGroupItem>
        <ToggleGroupItem
          value="ready"
          className="h-9 px-4 text-sm data-[state=on]:bg-primary data-[state=on]:text-primary-foreground data-[state=on]:shadow-sm"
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

async function exportPage(id: string, exported: string, failed: string) {
  try {
    const path = await api.exportMeetingHtml(id)
    if (path) {
      toast.success(exported, { description: path })
    }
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
  copyMarkdown: (id: string) => void
  exportPage: (id: string) => void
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
    copyMarkdown,
    exportPage,
    onDelete,
    onRecord,
    total,
  } = props
  const { t } = useTranslation()
  if (loading) {
    return (
      <div className="divide-y divide-border/70 border-t border-border/70">
        {Array.from({ length: 4 }, (_, index) => (
          <div key={index} className="flex items-center gap-4 py-3.5">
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
      <div className="border-t border-border/70">
        {rows.map((meeting, index) => (
          <MeetingRow
            key={meeting.id}
            meeting={meeting}
            index={index}
            highlighted={highlighted === index}
            checked={checked.has(meeting.id)}
            preview={previewOf(meeting)}
            onOpen={onOpen}
            onHighlight={onHighlight}
            onToggleChecked={toggleChecked}
            onCopyMarkdown={copyMarkdown}
            onExportPage={exportPage}
            onDelete={onDelete}
          />
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-3 text-2xs text-muted-foreground">
        <span className="flex items-center gap-1">
          <Kbd>J</Kbd>
          <Kbd>K</Kbd>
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
      combo: "j",
      run: () =>
        onHighlight((current) => Math.min(rows.length - 1, current + 1)),
    },
    {
      combo: "arrowdown",
      run: () =>
        onHighlight((current) => Math.min(rows.length - 1, current + 1)),
    },
    {
      combo: "k",
      run: () => onHighlight((current) => Math.max(0, current - 1)),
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

function useMeetingsSelection(props: { reload: () => void }) {
  const { reload } = props
  const [deleting, setDeleting] = useState<MeetingListItem | null>(null)
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set())
  const [bulkOpen, setBulkOpen] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)

  const toggleChecked = (id: string) => {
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
