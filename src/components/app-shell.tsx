import { useRef, useState, type ReactNode } from "react"
import {
  ChevronDown,
  ChevronUp,
  Cog,
  GripVertical,
  Tag as TagIcon,
  House,
  Library,
  MessageSquare,
  NotebookPen,
  PanelLeftClose,
  PanelLeftOpen,
  MoreHorizontal,
  Pencil,
  Search as SearchIcon,
  Trash2,
  Plus,
  Square,
} from "lucide-react"
import { listen } from "@tauri-apps/api/event"
import { useEffect } from "react"
import { useTranslation } from "react-i18next"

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
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu"
import { Input } from "@/components/ui/input"
import { Kbd } from "@/components/ui/kbd"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { useQuery } from "@/hooks/use-query"
import { api } from "@/lib/api"
import { cn } from "@/lib/utils"
import { formatTimestamp } from "@/lib/format"
import type { Folder, RecordingStatus } from "@/lib/types"
import { AskDock } from "@/components/ask-dock"
import { MuesliMark } from "@/components/muesli-mark"

export type View =
  | { name: "record" }
  | { name: "meetings"; folderId?: string }
  | { name: "meeting"; id: string; auto?: boolean }
  | { name: "notes" }
  | { name: "chat" }
  | { name: "settings" }

export interface AppShellProps {
  view: View
  onNavigate: (view: View) => void
  recording: RecordingStatus
  collapsed: boolean
  onToggleSidebar: () => void
  onPalette: () => void
  onStopRecording: () => void
  /** True when the OS material is applied behind a translucent veil. */
  material: boolean
  children: ReactNode
}

const NAV = [
  { view: "record" as const, icon: House, key: "nav.home", shortcut: "⌘1" },
  {
    view: "meetings" as const,
    icon: Library,
    key: "nav.meetings",
    shortcut: "⌘2",
  },
  {
    view: "notes" as const,
    icon: NotebookPen,
    key: "nav.notes",
    shortcut: "⌘4",
  },
  {
    view: "chat" as const,
    icon: MessageSquare,
    key: "nav.chat",
    shortcut: "⌘5",
  },
]

export function AppShell({
  view,
  onNavigate,
  recording,
  collapsed,
  onToggleSidebar,
  onPalette,
  onStopRecording,
  material,
  children,
}: AppShellProps) {
  const { t } = useTranslation()
  const active = view.name === "meeting" ? "meetings" : view.name
  const folders = useQuery(api.folders, [])
  const reloadFolders = folders.reload
  // A meeting moved on its own page changes the folder counts.
  useEffect(() => {
    const unlisten = listen("meetings:changed", () => reloadFolders())
    return () => {
      void unlisten.then((stop) => stop())
    }
  }, [reloadFolders])
  const [folderDialog, setFolderDialog] = useState<{
    mode: "create" | "rename"
    id?: string
    name: string
    color: string
    parentId?: string | null
  } | null>(null)
  const [folderDelete, setFolderDelete] = useState<Folder | null>(null)
  const [dragged, setDragged] = useState<string | null>(null)
  const [dropTarget, setDropTarget] = useState<string | null>(null)
  const folderList = folders.data ?? []
  const total = folderList.length

  // Any depth. A visited set stops a stored cycle from hanging the sidebar.
  const tagTree: { folder: Folder; depth: number }[] = []
  {
    const seen = new Set<string>()
    const byParent = new Map<string | null, Folder[]>()
    for (const folder of folderList) {
      const key = folder.parentId ?? null
      const list = byParent.get(key) ?? []
      list.push(folder)
      byParent.set(key, list)
    }
    const walk = (parentId: string | null, depth: number) => {
      for (const folder of byParent.get(parentId) ?? []) {
        if (seen.has(folder.id)) {
          continue
        }
        seen.add(folder.id)
        tagTree.push({ folder, depth })
        walk(folder.id, depth + 1)
      }
    }
    walk(null, 0)
    // A tag whose parent is gone still shows, at the top level.
    for (const folder of folderList) {
      if (!seen.has(folder.id)) {
        seen.add(folder.id)
        tagTree.push({ folder, depth: 0 })
      }
    }
  }

  // Pointer reorder, not HTML5 drag: WKWebView will not start a native drag
  // from a button, and every sidebar row is a button.
  const dragOrigin = useRef<string | null>(null)

  const commitOrder = async (source: string, target: string) => {
    const ids = folderList.map((folder) => folder.id)
    const from = ids.indexOf(source)
    const to = ids.indexOf(target)
    if (from < 0 || to < 0 || from === to) {
      return
    }
    ids.splice(to, 0, ...ids.splice(from, 1))
    // Paint the new order now; the reload confirms it.
    folders.setData(
      ids.map((id) => folderList.find((folder) => folder.id === id)!)
    )
    try {
      await api.reorderFolders(ids)
    } finally {
      folders.reload()
    }
  }

  const startDrag = (event: React.PointerEvent<HTMLElement>, id: string) => {
    if (event.button !== 0) {
      return
    }
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    dragOrigin.current = id
    setDragged(id)
    setDropTarget(id)
  }

  const trackDrag = (event: React.PointerEvent<HTMLElement>) => {
    if (!dragOrigin.current) {
      return
    }
    // Hit test the row under the pointer; capture keeps events on the handle.
    const hit = document.elementFromPoint(event.clientX, event.clientY)
    const row = hit?.closest<HTMLElement>("[data-folder-id]")
    const id = row?.dataset.folderId
    if (id && id !== dropTarget) {
      setDropTarget(id)
    }
  }

  const endDrag = (event: React.PointerEvent<HTMLElement>) => {
    const source = dragOrigin.current
    const target = dropTarget
    dragOrigin.current = null
    setDragged(null)
    setDropTarget(null)
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    if (source && target && source !== target) {
      void commitOrder(source, target)
    }
  }

  const moveFolder = async (folder: Folder, up: boolean) => {
    await api.moveFolder(folder.id, up)
    folders.reload()
  }

  const saveFolder = async () => {
    if (!folderDialog || folderDialog.name.trim() === "") {
      return
    }
    if (folderDialog.mode === "create") {
      const created = await api.createFolder(
        folderDialog.name.trim(),
        folderDialog.color,
        folderDialog.parentId ?? null
      )
      if (folderDialog.parentId) {
        // A new child sits under its parent; the list reloads sorted.
        void created
      }
    } else if (folderDialog.id) {
      await api.renameFolder(folderDialog.id, folderDialog.name.trim())
      await api.setFolderColor(folderDialog.id, folderDialog.color)
      await api.setFolderParent(folderDialog.id, folderDialog.parentId ?? null)
    }
    folders.reload()
    setFolderDialog(null)
  }

  const removeFolder = async () => {
    if (!folderDelete) {
      return
    }
    await api.deleteFolder(folderDelete.id)
    folders.reload()
    if (view.name === "meetings" && view.folderId === folderDelete.id) {
      onNavigate({ name: "meetings" })
    }
    setFolderDelete(null)
  }

  const activeFolder = view.name === "meetings" ? (view.folderId ?? null) : null

  return (
    <TooltipProvider delayDuration={220}>
      <div
        className={cn(
          "flex h-svh w-full flex-col overflow-hidden rounded-[10px] text-foreground",
          // Glass: the OS material sits behind a readable veil. Classic: opaque.
          material ? "bg-background/80" : "bg-background"
        )}
      >
        {/* One window bar across the app. The left inset holds the traffic lights. */}
        <header
          data-tauri-drag-region
          className="flex h-9 shrink-0 items-center gap-2 pr-3 pl-[84px]"
        >
          <IconButton
            label={collapsed ? t("nav.expand") : t("nav.collapse")}
            onClick={onToggleSidebar}
            className="-ml-1 shrink-0 hover:bg-accent hover:text-foreground"
          >
            {collapsed ? (
              <PanelLeftOpen className="size-4" strokeWidth={1.75} />
            ) : (
              <PanelLeftClose className="size-4" strokeWidth={1.75} />
            )}
          </IconButton>

          <div className="ml-auto flex items-center gap-2">
            {recording.active ? (
              <button
                type="button"
                onClick={() => onNavigate({ name: "record" })}
                className="flex items-center gap-2 rounded-full border border-recording/25 bg-recording/5 py-1 pr-2.5 pl-2 text-2xs font-medium text-recording"
              >
                <span className="relative flex size-1.5">
                  <span className="absolute inline-flex size-1.5 animate-ping rounded-full bg-recording/70" />
                  <span className="relative inline-flex size-1.5 rounded-full bg-recording" />
                </span>
                <span className="font-mono tabular-nums">
                  {formatTimestamp(recording.elapsedMs)}
                </span>
              </button>
            ) : null}
          </div>
        </header>

        <div className="flex min-h-0 flex-1">
          <aside
            className={cn(
              "flex shrink-0 flex-col border-r border-sidebar-border/70 transition-[width] duration-200",
              collapsed ? "w-16" : "w-60"
            )}
          >
            <div
              className={cn(
                "flex items-center gap-2.5 pt-3 pb-4",
                collapsed ? "justify-center" : "px-4"
              )}
            >
              <MuesliMark className={collapsed ? "size-9" : "size-8"} />
              {collapsed ? null : (
                <div className="min-w-0 flex-1">
                  <div className="truncate font-serif text-xl leading-none tracking-[-0.01em] capitalize">
                    {t("app.name")}
                  </div>
                  <div className="truncate text-2xs text-muted-foreground">
                    {t("app.tagline")}
                  </div>
                </div>
              )}
            </div>

            <div className="px-2 pb-1">
              {collapsed ? (
                <RailTooltip label={t("nav.newRecording")}>
                  <Button
                    aria-label={t("nav.newRecording")}
                    onClick={() => onNavigate({ name: "record" })}
                    className="h-9 w-full rounded-lg px-0"
                  >
                    <Plus className="size-4" strokeWidth={2} />
                  </Button>
                </RailTooltip>
              ) : (
                <Button
                  className="h-9 w-full justify-between rounded-lg"
                  onClick={() => onNavigate({ name: "record" })}
                >
                  <span className="flex items-center gap-2">
                    <Plus className="size-4" strokeWidth={2} />
                    {t("nav.newRecording")}
                  </span>
                  <Kbd className="border-primary-foreground/25 bg-primary-foreground/15 text-primary-foreground">
                    ⌘N
                  </Kbd>
                </Button>
              )}
            </div>

            <div className="px-2 pt-1 pb-3">
              {collapsed ? (
                <RailTooltip label={`${t("palette.open")} · ⌘K`}>
                  <button
                    type="button"
                    onClick={onPalette}
                    aria-label={t("palette.open")}
                    className="flex h-9 w-full items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-sidebar-accent/60 hover:text-sidebar-foreground"
                  >
                    <SearchIcon className="size-4" strokeWidth={1.75} />
                  </button>
                </RailTooltip>
              ) : (
                <button
                  type="button"
                  onClick={onPalette}
                  aria-label={t("palette.open")}
                  className="flex h-9 w-full items-center gap-2.5 rounded-lg border border-sidebar-border/60 px-2.5 text-sm text-muted-foreground transition-colors hover:border-sidebar-border hover:bg-sidebar-accent/40 hover:text-sidebar-foreground"
                >
                  <SearchIcon
                    className="size-3.5 shrink-0"
                    strokeWidth={1.75}
                  />
                  <span className="truncate">{t("palette.open")}</span>
                  <Kbd className="ml-auto h-4 border-0 bg-transparent px-1 text-2xs">
                    ⌘K
                  </Kbd>
                </button>
              )}
            </div>

            <nav
              aria-label={t("nav.label")}
              className="flex flex-col gap-0.5 px-2"
            >
              {NAV.map(({ view: target, icon: Icon, key, shortcut }) => {
                const item = (
                  <button
                    key={target}
                    type="button"
                    onClick={() => onNavigate({ name: target })}
                    aria-label={t(key)}
                    className={cn(
                      "group flex h-9 w-full items-center rounded-lg text-sm font-medium transition-colors",
                      collapsed ? "justify-center" : "gap-2.5 px-2.5",
                      active === target
                        ? "bg-sidebar-accent text-sidebar-accent-foreground"
                        : "text-muted-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-foreground"
                    )}
                  >
                    <Icon className="size-4 shrink-0" strokeWidth={1.75} />
                    {collapsed ? null : (
                      <>
                        <span className="truncate">{t(key)}</span>
                        <span className="ml-auto text-2xs text-muted-foreground/70 opacity-0 transition-opacity group-hover:opacity-100">
                          {shortcut}
                        </span>
                      </>
                    )}
                  </button>
                )
                return collapsed ? (
                  <RailTooltip key={target} label={`${t(key)} · ${shortcut}`}>
                    {item}
                  </RailTooltip>
                ) : (
                  item
                )
              })}
            </nav>

            <div className="mt-4 flex flex-1 flex-col gap-0.5 overflow-y-auto px-2">
              <div
                className={cn(
                  "flex h-6 items-center",
                  collapsed ? "justify-center" : "justify-between px-2.5"
                )}
              >
                {collapsed ? null : (
                  <span className="text-2xs font-medium tracking-wide text-muted-foreground uppercase">
                    {t("folders.title")}
                  </span>
                )}
                {collapsed ? (
                  <RailTooltip label={t("folders.new")}>
                    <button
                      type="button"
                      aria-label={t("folders.new")}
                      onClick={() =>
                        setFolderDialog({ mode: "create", name: "", color: "" })
                      }
                      className="flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-foreground"
                    >
                      <Plus className="size-3.5" strokeWidth={2} />
                    </button>
                  </RailTooltip>
                ) : (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        aria-label={t("folders.new")}
                        onClick={() =>
                          setFolderDialog({
                            mode: "create",
                            name: "",
                            color: "",
                          })
                        }
                        className="flex size-5 items-center justify-center rounded text-muted-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-foreground"
                      >
                        <Plus className="size-3.5" strokeWidth={2} />
                      </button>
                    </TooltipTrigger>
                    <TooltipContent side="right">
                      {t("folders.new")}
                    </TooltipContent>
                  </Tooltip>
                )}
              </div>
              {tagTree.map(({ folder, depth }, index) => {
                const tint = tagTint(folder.color)
                const row = (
                  <ContextMenu key={folder.id}>
                    <ContextMenuTrigger asChild>
                      <div
                        data-folder-id={folder.id}
                        className={cn(
                          "group/folder flex h-9 w-full items-center rounded-lg text-sidebar-foreground transition-colors",
                          depth > 0 && "w-[calc(100%-0.75rem)]",
                          depth === 1 && "ml-3",
                          depth >= 2 && "ml-6",
                          dragged === folder.id && "opacity-40",
                          Boolean(dragged) &&
                            dropTarget === folder.id &&
                            dragged !== folder.id &&
                            "ring-1 ring-foreground/40"
                        )}
                        style={
                          activeFolder === folder.id
                            ? { backgroundColor: tint.active }
                            : { backgroundColor: tint.idle }
                        }
                      >
                        {collapsed ? null : (
                          <span
                            role="button"
                            tabIndex={-1}
                            aria-label={t("folders.drag", {
                              name: folder.name,
                            })}
                            onPointerDown={(event) =>
                              startDrag(event, folder.id)
                            }
                            onPointerMove={trackDrag}
                            onPointerUp={endDrag}
                            onPointerCancel={endDrag}
                            className="-mr-1 ml-1 flex h-7 w-4 shrink-0 cursor-grab touch-none items-center justify-center text-muted-foreground/40 opacity-0 transition-opacity group-hover/folder:opacity-100 active:cursor-grabbing"
                          >
                            <GripVertical
                              className="size-3.5"
                              strokeWidth={2}
                            />
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            onNavigate({
                              name: "meetings",
                              folderId: folder.id,
                            })
                          }
                          aria-label={folder.name}
                          className={cn(
                            "flex min-w-0 flex-1 items-center gap-2.5 text-sm font-medium",
                            collapsed ? "justify-center" : "pl-0.5"
                          )}
                        >
                          <TagIcon
                            className="size-4 shrink-0"
                            strokeWidth={1.75}
                            style={{ color: folder.color || undefined }}
                          />
                          {collapsed ? null : (
                            <>
                              <span className="min-w-0 flex-1 truncate text-left">
                                {folder.name}
                              </span>
                              <span className="shrink-0 text-2xs tabular-nums opacity-60">
                                {folder.count}
                              </span>
                            </>
                          )}
                        </button>
                        {collapsed ? null : (
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <button
                                type="button"
                                aria-label={t("folders.options", {
                                  name: folder.name,
                                })}
                                className="mr-1 flex size-6 shrink-0 items-center justify-center rounded opacity-0 transition-opacity group-hover/folder:opacity-100 focus-visible:opacity-100"
                              >
                                <MoreHorizontal
                                  className="size-3.5"
                                  strokeWidth={1.75}
                                />
                              </button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent
                              align="end"
                              className="min-w-40"
                            >
                              <DropdownMenuItem
                                className="whitespace-nowrap"
                                onSelect={() =>
                                  setFolderDialog({
                                    mode: "rename",
                                    id: folder.id,
                                    name: folder.name,
                                    color: folder.color,
                                  })
                                }
                              >
                                <Pencil
                                  className="size-3.5"
                                  strokeWidth={1.75}
                                />
                                {t("folders.edit")}
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                className="whitespace-nowrap"
                                onSelect={() =>
                                  setFolderDialog({
                                    mode: "create",
                                    name: "",
                                    color: "",
                                    parentId: folder.id,
                                  })
                                }
                              >
                                <Plus
                                  className="size-3.5"
                                  strokeWidth={1.75}
                                />
                                {t("folders.addChild")}
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                className="whitespace-nowrap"
                                disabled={index === 0}
                                onSelect={() => void moveFolder(folder, true)}
                              >
                                <ChevronUp
                                  className="size-3.5"
                                  strokeWidth={1.75}
                                />
                                {t("folders.moveUp")}
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                className="whitespace-nowrap"
                                disabled={index === total - 1}
                                onSelect={() => void moveFolder(folder, false)}
                              >
                                <ChevronDown
                                  className="size-3.5"
                                  strokeWidth={1.75}
                                />
                                {t("folders.moveDown")}
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                className="whitespace-nowrap"
                                variant="destructive"
                                onSelect={() => setFolderDelete(folder)}
                              >
                                <Trash2
                                  className="size-3.5"
                                  strokeWidth={1.75}
                                />
                                {t("folders.delete")}
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        )}
                      </div>
                    </ContextMenuTrigger>
                    <ContextMenuContent className="min-w-40">
                      <ContextMenuItem
                        onSelect={() =>
                          setFolderDialog({
                            mode: "rename",
                            id: folder.id,
                            name: folder.name,
                            color: folder.color,
                          })
                        }
                      >
                        {t("folders.edit")}
                      </ContextMenuItem>
                      <ContextMenuItem
                        disabled={index === 0}
                        onSelect={() => void moveFolder(folder, true)}
                      >
                        {t("folders.moveUp")}
                      </ContextMenuItem>
                      <ContextMenuItem
                        disabled={index === total - 1}
                        onSelect={() => void moveFolder(folder, false)}
                      >
                        {t("folders.moveDown")}
                      </ContextMenuItem>
                      <ContextMenuSeparator />
                      <ContextMenuItem
                        variant="destructive"
                        onSelect={() => setFolderDelete(folder)}
                      >
                        {t("folders.delete")}
                      </ContextMenuItem>
                    </ContextMenuContent>
                  </ContextMenu>
                )
                return collapsed ? (
                  <RailTooltip key={folder.id} label={folder.name}>
                    {row}
                  </RailTooltip>
                ) : (
                  row
                )
              })}
            </div>

            <div
              className={cn(
                "mt-auto space-y-2",
                collapsed ? "px-2 pb-4" : "px-3 pb-4"
              )}
            >
              {recording.active ? (
                collapsed ? (
                  <div
                    className="flex justify-center"
                    role="status"
                    aria-label={t("record.recording")}
                  >
                    <span className="relative flex size-2.5">
                      <span className="absolute inline-flex size-2.5 animate-ping rounded-full bg-recording/70" />
                      <span className="relative inline-flex size-2.5 rounded-full bg-recording" />
                    </span>
                  </div>
                ) : (
                  <div className="rounded-lg border border-recording/25 bg-recording/5 px-3 py-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-2 text-2xs font-semibold tracking-wide text-recording uppercase">
                        <span className="relative flex size-1.5">
                          <span className="absolute inline-flex size-1.5 animate-ping rounded-full bg-recording/70" />
                          <span className="relative inline-flex size-1.5 rounded-full bg-recording" />
                        </span>
                        {t("record.recording")}
                      </span>
                      <IconButton
                        label={t("record.stop")}
                        onClick={onStopRecording}
                        className="size-6 text-recording hover:bg-recording/10 hover:text-recording"
                      >
                        <Square className="size-3" strokeWidth={2.5} />
                      </IconButton>
                    </div>
                    <div className="mt-1 font-mono text-lg font-medium tabular-nums">
                      {formatTimestamp(recording.elapsedMs)}
                    </div>
                  </div>
                )
              ) : null}

              {collapsed ? (
                <RailTooltip label={`${t("nav.settings")} · ⌘3`}>
                  <button
                    type="button"
                    onClick={() => onNavigate({ name: "settings" })}
                    aria-label={t("nav.settings")}
                    className={cn(
                      "flex h-9 w-full items-center justify-center rounded-lg transition-colors",
                      active === "settings"
                        ? "bg-sidebar-accent text-sidebar-accent-foreground"
                        : "text-muted-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-foreground"
                    )}
                  >
                    <Cog className="size-4 shrink-0" strokeWidth={1.75} />
                  </button>
                </RailTooltip>
              ) : (
                <button
                  type="button"
                  onClick={() => onNavigate({ name: "settings" })}
                  aria-label={t("nav.settings")}
                  className={cn(
                    "flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-sm font-medium transition-colors",
                    active === "settings"
                      ? "bg-sidebar-accent text-sidebar-accent-foreground"
                      : "text-muted-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-foreground"
                  )}
                >
                  <Cog className="size-4 shrink-0" strokeWidth={1.75} />
                  <span>{t("nav.settings")}</span>
                </button>
              )}
            </div>
          </aside>

          <main className="flex min-w-0 flex-1 flex-col">
            {/* The page inset starts below the title bar and to the right of
                the rail, so both read as window chrome, not as content. */}
            <div className="relative flex min-h-0 flex-1 flex-col">
              <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
              {/* Granola keeps one bar at the bottom: on the library and,
                  scoped, inside a note. Chat and Settings already own their
                  surface, so the bar stays out of them. */}
              {view.name === "chat" || view.name === "settings" ? null : (
                <AskDock
                  meetingId={view.name === "meeting" ? view.id : null}
                  folderId={
                    view.name === "meetings" ? (view.folderId ?? null) : null
                  }
                />
              )}
            </div>
          </main>
        </div>
      </div>

      <Dialog
        open={folderDialog !== null}
        onOpenChange={(open) => {
          if (!open) {
            setFolderDialog(null)
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {folderDialog?.mode === "rename"
                ? t("folders.renameTitle")
                : t("folders.newTitle")}
            </DialogTitle>
            <DialogDescription>{t("folders.hint")}</DialogDescription>
          </DialogHeader>
          <Input
            autoFocus
            value={folderDialog?.name ?? ""}
            placeholder={t("folders.name")}
            aria-label={t("folders.name")}
            onChange={(event) =>
              setFolderDialog((current) =>
                current ? { ...current, name: event.target.value } : current
              )
            }
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                void saveFolder()
              }
            }}
          />
          <TagColors
            value={folderDialog?.color ?? ""}
            onChange={(color) =>
              setFolderDialog((current) =>
                current ? { ...current, color } : current
              )
            }
          />
          <DialogFooter>
            <Button variant="ghost" onClick={() => setFolderDialog(null)}>
              {t("common.cancel")}
            </Button>
            <Button onClick={() => void saveFolder()}>
              {t("common.save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={folderDelete !== null}
        onOpenChange={(open) => {
          if (!open) {
            setFolderDelete(null)
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("folders.deleteTitle")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("folders.deleteBody", { name: folderDelete?.name ?? "" })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction onClick={() => void removeFolder()}>
              {t("folders.delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </TooltipProvider>
  )
}

/** Swatches for tags. Empty means the theme's default ink. */
const TAG_COLORS = [
  "",
  "#8aa891",
  "#7d97b8",
  "#c0a06a",
  "#b58aa6",
  "#a08bb5",
  "#b8807a",
] as const

/**
 * Soft button tints for a tag. The swatch is an authored hex, so a translucent
 * overlay keeps the row readable in both themes without a second palette.
 */
function tagTint(color: string) {
  if (!color) {
    return { idle: undefined, active: undefined }
  }
  return { idle: `${color}1f`, active: `${color}3d` }
}

function TagColors({
  value,
  onChange,
}: {
  value: string
  onChange: (color: string) => void
}) {
  const { t } = useTranslation()
  return (
    <div className="space-y-1.5">
      <p className="text-xs text-muted-foreground">{t("folders.color")}</p>
      <div className="flex items-center gap-1.5">
        {TAG_COLORS.map((color) => (
          <button
            key={color || "default"}
            type="button"
            aria-label={
              color ? t("folders.colorValue", { color }) : t("folders.default")
            }
            aria-pressed={value === color}
            onClick={() => onChange(color)}
            className={cn(
              "flex size-6 items-center justify-center rounded-full border transition-colors",
              value === color
                ? "border-foreground"
                : "border-border/70 hover:border-foreground/50"
            )}
          >
            <span
              className="size-3.5 rounded-full"
              style={{ background: color || "currentColor" }}
            />
          </button>
        ))}
      </div>
    </div>
  )
}

function RailTooltip({
  label,
  children,
}: {
  label: string
  children: ReactNode
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="right" sideOffset={8}>
        {label}
      </TooltipContent>
    </Tooltip>
  )
}

function IconButton({
  label,
  onClick,
  children,
  className,
}: {
  label: string
  onClick: () => void
  children: ReactNode
  className?: string
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className={cn(
        "flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground",
        className
      )}
    >
      {children}
    </button>
  )
}
