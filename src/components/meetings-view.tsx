import { useCallback, useEffect, useRef, useState } from "react"
import { FileDown, MoreHorizontal, Search, Share2, Trash2 } from "lucide-react"
import { useTranslation } from "react-i18next"

import { MeetingAppMark } from "@/components/brand-icon"
import { MetaDot, PageHeader } from "@/components/page-header"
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

export function MeetingsView({
  languages,
  onOpen,
  onRecord,
  folderId,
}: MeetingsViewProps) {
  const { t, i18n } = useTranslation()
  const [query, setQuery] = useState("")
  const [debounced, setDebounced] = useState("")
  const [filter, setFilter] = useState<Filter>("all")
  const [highlight, setHighlight] = useState(-1)
  const [deleting, setDeleting] = useState<MeetingListItem | null>(null)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const searchRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(query.trim()), 200)
    return () => clearTimeout(timer)
  }, [query])

  const folders = useQuery(api.folders, [folderId])
  const folder = (folders.data ?? []).find((entry) => entry.id === folderId)
  const meetings = useQuery(
    () => api.listMeetings(debounced, folderId),
    [debounced, folderId]
  )
  const stats = useQuery(api.stats, [meetings.data])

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

  // Row actions reuse the note pipeline, so a list action matches its page.
  const copyMarkdown = async (id: string) => {
    try {
      await navigator.clipboard.writeText(await api.meetingMarkdown(id))
      toast.success(t("share.copied"))
    } catch (failure) {
      toast.error(t("share.copyFailed"), { description: String(failure) })
    }
  }

  const exportPage = async (id: string) => {
    try {
      const path = await api.exportMeetingHtml(id)
      if (path) {
        toast.success(t("share.exported"), { description: path })
      }
    } catch (failure) {
      toast.error(t("share.exportFailed"), { description: String(failure) })
    }
  }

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
        setHighlight((current) => Math.min(rows.length - 1, current + 1)),
    },
    {
      combo: "arrowdown",
      run: () =>
        setHighlight((current) => Math.min(rows.length - 1, current + 1)),
    },
    {
      combo: "k",
      run: () => setHighlight((current) => Math.max(0, current - 1)),
    },
    {
      combo: "arrowup",
      run: () => setHighlight((current) => Math.max(0, current - 1)),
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

  const languageLabel = (code: string) =>
    languages.find((language) => language.code === code)?.label ??
    code.toUpperCase()

  const confirmDelete = useCallback(async () => {
    if (!deleting) {
      return
    }
    try {
      await api.deleteMeeting(deleting.id)
      setDeleting(null)
      meetings.reload()
    } catch (error) {
      setDeleteError(String(error))
    }
  }, [deleting, meetings])

  const total = meetings.data?.length ?? 0

  return (
    <div className="animate-rise mx-auto flex w-full max-w-5xl flex-col gap-6 px-6 py-8">
      <PageHeader
        title={folder ? folder.name : t("meetings.title")}
        description={
          stats.data ? (
            <span className="font-mono text-xs tabular-nums">
              {t("meetings.summary", {
                count: stats.data.meetings,
                duration: formatLongDuration(stats.data.totalMs),
              })}
            </span>
          ) : undefined
        }
        actions={<Button onClick={onRecord}>{t("nav.newRecording")}</Button>}
      />

      <div className="flex flex-wrap items-center gap-2">
        <InputGroup className="w-full max-w-sm min-w-0">
          <InputGroupAddon>
            <Search className="size-3.5 shrink-0" strokeWidth={1.75} />
          </InputGroupAddon>
          <InputGroupInput
            ref={searchRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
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
          onValueChange={(value) => value && setFilter(value as Filter)}
          size="sm"
          className="ml-auto rounded-lg bg-muted p-0.5"
        >
          <ToggleGroupItem
            value="all"
            className="h-7 px-2.5 text-xs data-[state=on]:bg-primary data-[state=on]:text-primary-foreground data-[state=on]:shadow-sm"
          >
            {t("meetings.filterAll")}
          </ToggleGroupItem>
          <ToggleGroupItem
            value="needs"
            className="h-7 px-2.5 text-xs data-[state=on]:bg-primary data-[state=on]:text-primary-foreground data-[state=on]:shadow-sm"
          >
            {t("meetings.filterNeeds")}
          </ToggleGroupItem>
          <ToggleGroupItem
            value="ready"
            className="h-7 px-2.5 text-xs data-[state=on]:bg-primary data-[state=on]:text-primary-foreground data-[state=on]:shadow-sm"
          >
            {t("meetings.filterReady")}
          </ToggleGroupItem>
        </ToggleGroup>
      </div>

      {deleteError ? (
        <p className="text-sm text-destructive" role="alert">
          {deleteError}
        </p>
      ) : null}

      {meetings.loading ? (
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
      ) : rows.length === 0 ? (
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
      ) : (
        <div className="border-t border-border/70">
          {rows.map((meeting, index) => (
            <div
              key={meeting.id}
              style={{ animationDelay: `${Math.min(index, 8) * 30}ms` }}
              className={cn(
                "group animate-rise flex items-center gap-3 border-b border-border/70 py-3.5 transition-colors",
                highlighted === index ? "bg-accent/50" : "hover:bg-muted/40"
              )}
              aria-selected={highlighted === index}
              role="listitem"
            >
              <button
                type="button"
                onClick={() => {
                  setHighlight(index)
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
                    <span className="truncate">
                      {meeting.preview || languageLabel(meeting.language)}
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
                    onSelect={() => void copyMarkdown(meeting.id)}
                  >
                    <Share2 className="size-3.5" strokeWidth={1.75} />
                    {t("share.copyMarkdown")}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onSelect={() => void exportPage(meeting.id)}
                  >
                    <FileDown className="size-3.5" strokeWidth={1.75} />
                    {t("share.exportPage")}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    variant="destructive"
                    onSelect={() => {
                      setDeleteError(null)
                      setDeleting(meeting)
                    }}
                  >
                    <Trash2 className="size-3.5" strokeWidth={1.75} />
                    {t("meetings.delete")}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          ))}
        </div>
      )}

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

      <AlertDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("meetings.deleteTitle")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("meetings.deleteBody")}
              {deleting ? ` — ${deleting.title}` : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction onClick={confirmDelete}>
              {t("meetings.delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
