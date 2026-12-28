import { Fragment, useRef, useState, type ReactNode } from "react"
import {
  ChevronDown,
  ChevronLeft,
  ChevronUp,
  CalendarDays,
  CloudUpload,
  Cpu,
  FileText,
  Info,
  Palette,
  SlidersHorizontal,
  ChartColumn,
  Cog,
  GripVertical,
  House,
  Library,
  MessageSquare,
  Mic,
  NotebookPen,
  PanelLeftClose,
  PanelLeftOpen,
  MoreHorizontal,
  Pencil,
  Search as SearchIcon,
  Trash2,
  Plus,
  Loader2,
  Users,
} from "lucide-react"
import { listen } from "@/lib/events"
import { useEffect } from "react"
import { useTranslation } from "react-i18next"
import { displayShortcut } from "@/lib/shortcut"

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
import { FolderIconPicker, FolderIconView } from "@/components/folder-icon"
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
import { Separator } from "@/components/ui/separator"
import { useQuery } from "@/hooks/use-query"
import { api } from "@/lib/api"
import { toast } from "sonner"
import { cn } from "@/lib/utils"
import type { Folder } from "@/lib/types"
import { AskDock } from "@/components/ask-dock"
import { OataraMark } from "@/components/oatara-mark"

export type View =
  | { name: "record" }
  | { name: "meetings"; folderId?: string }
  | { name: "meeting"; id: string; auto?: boolean }
  | { name: "chat" }
  | { name: "notes" }
  | { name: "trash" }
  | { name: "settings" }

export interface AppShellProps {
  view: View
  onNavigate: (view: View) => void
  collapsed: boolean
  onToggleSidebar: () => void
  onPalette: () => void
  /** True when the OS material is applied behind a translucent veil. */
  material: boolean
  recordingActive: boolean
  recordingMeetingId?: string | null
  onQuickRecord?: () => void
  onOpenNotes?: () => void
  backView?: View | null
  canGoBack?: boolean
  onGoBack?: () => void
  selectedIds?: string[]
  /** Public platform name from the Go shell: macos, windows, or linux. */
  platform?: string
  children: ReactNode
}

const NAV = [
  {
    view: "record" as const,
    icon: House,
    key: "nav.home",
    shortcut: displayShortcut("1"),
  },
  {
    view: "meetings" as const,
    icon: Library,
    key: "nav.meetings",
    shortcut: displayShortcut("2"),
  },
  {
    view: "notes" as const,
    icon: NotebookPen,
    key: "nav.notes",
    shortcut: displayShortcut("4"),
  },
  {
    view: "chat" as const,
    icon: MessageSquare,
    key: "nav.chat",
    shortcut: displayShortcut("5"),
  },
]

export const SETTINGS_NAV: {
  id: string
  icon: typeof SlidersHorizontal
  key: string
  label?: string
  groupKey: string
}[] = [
  {
    id: "general",
    icon: SlidersHorizontal,
    key: "settings.tabGeneral",
    groupKey: "settings.groupWorkspace",
  },
  {
    id: "dictation",
    icon: Mic,
    key: "settings.tabDictation",
    label: "Dictation",
    groupKey: "settings.groupWorkspace",
  },
  {
    id: "models",
    icon: Cpu,
    key: "settings.tabModels",
    groupKey: "settings.groupWorkspace",
  },
  {
    id: "calendar",
    icon: CalendarDays,
    key: "settings.tabCalendar",
    groupKey: "settings.groupWorkspace",
  },
  {
    id: "templates",
    icon: FileText,
    key: "settings.tabTemplates",
    groupKey: "settings.groupIntelligence",
  },
  {
    id: "speakers",
    icon: Users,
    key: "settings.tabSpeakers",
    groupKey: "settings.groupIntelligence",
  },
  {
    id: "backup",
    icon: CloudUpload,
    key: "settings.tabBackup",
    groupKey: "settings.groupData",
  },
  {
    id: "analytics",
    icon: ChartColumn,
    key: "settings.tabAnalytics",
    groupKey: "settings.groupData",
  },
  {
    id: "appearance",
    icon: Palette,
    key: "settings.tabAppearance",
    groupKey: "settings.groupApp",
  },
  {
    id: "about",
    icon: Info,
    key: "settings.tabAbout",
    groupKey: "settings.groupApp",
  },
]

const SETTINGS_TAB_KEY = "oatara:settings-tab"

export function AppShell({
  view,
  onNavigate,
  collapsed,
  onToggleSidebar,
  onPalette,
  material,
  recordingActive,
  recordingMeetingId,
  onQuickRecord,
  canGoBack,
  onGoBack,
  backView,
  onOpenNotes,
  selectedIds,
  platform,
  children,
}: AppShellProps) {
  const { t } = useTranslation()
  // macOS draws its own controls over the window. Windows and Linux keep the
  // native title bar, so the page toolbar moves into the main pane.
  const isMac = platform !== "windows" && platform !== "linux"
  const mainRef = useRef<HTMLElement>(null)
  const firstView = useRef(true)
  const viewKey =
    view.name === "meeting"
      ? `meeting:${view.id}`
      : view.name === "meetings"
        ? `meetings:${view.folderId ?? ""}`
        : view.name
  useEffect(() => {
    if (firstView.current) {
      firstView.current = false
      return
    }
    mainRef.current?.focus({ preventScroll: true })
  }, [viewKey])
  const active = view.name === "meeting" ? "meetings" : view.name
  const trash = useQuery(api.listTrash, [])
  const trashCount = trash.data?.length ?? 0
  const [settingsTab, setSettingsTab] = useState<string>(() => {
    const stored = window.localStorage.getItem(SETTINGS_TAB_KEY)
    return SETTINGS_NAV.some((item) => item.id === stored) ? stored! : "general"
  })
  useEffect(() => {
    const onTab = (event: Event) => {
      const detail = (event as CustomEvent<string>).detail
      if (SETTINGS_NAV.some((item) => item.id === detail)) {
        setSettingsTab(detail)
      }
    }
    window.addEventListener(SETTINGS_TAB_KEY, onTab)
    return () => window.removeEventListener(SETTINGS_TAB_KEY, onTab)
  }, [])
  const selectSettingsTab = (id: string) => {
    setSettingsTab(id)
    window.localStorage.setItem(SETTINGS_TAB_KEY, id)
    window.dispatchEvent(new CustomEvent(SETTINGS_TAB_KEY, { detail: id }))
  }
  const inSettings = view.name === "settings"
  const hideNewRecording = inSettings || view.name === "meeting"
  const backIcon =
    backView?.name === "meetings" || backView?.name === "meeting" ? (
      <Library className="size-4" strokeWidth={1.75} />
    ) : backView?.name === "chat" ? (
      <MessageSquare className="size-4" strokeWidth={1.75} />
    ) : backView?.name === "notes" ? (
      <NotebookPen className="size-4" strokeWidth={1.75} />
    ) : backView?.name === "trash" ? (
      <Trash2 className="size-4" strokeWidth={1.75} />
    ) : backView?.name === "settings" ? (
      <Cog className="size-4" strokeWidth={1.75} />
    ) : (
      <House className="size-4" strokeWidth={1.75} />
    )
  type SidebarItem =
    | {
        kind: "app"
        id: string
        icon: (typeof NAV)[number]["icon"]
        key: string
        shortcut: string
        active: boolean
      }
    | {
        kind: "settings"
        id: string
        icon: typeof SlidersHorizontal
        key: string
        label?: string
        groupKey: string
        active: boolean
      }
  const sidebarItems: SidebarItem[] = inSettings
    ? SETTINGS_NAV.map((item) => ({
        kind: "settings" as const,
        id: item.id,
        icon: item.icon,
        key: item.key,
        label: item.label,
        groupKey: item.groupKey,
        active: settingsTab === item.id,
      }))
    : NAV.map((item) => ({
        kind: "app" as const,
        id: item.view,
        icon: item.icon,
        key: item.key,
        shortcut: item.shortcut,
        active:
          item.view === "record"
            ? recordingActive || active === "record"
            : recordingActive
              ? false
              : active === item.view,
      }))
  const folders = useQuery(api.folders, [])
  const reloadFolders = folders.reload
  // A meeting moved on its own page changes the folder counts.
  useEffect(() => {
    const unlisten = listen("meetings:changed", () => reloadFolders())
    return () => {
      void unlisten.then((stop) => stop())
    }
  }, [reloadFolders])
  const [downloading, setDownloading] = useState(false)
  const [downloadCount, setDownloadCount] = useState(0)
  useEffect(() => {
    const progress = listen("model:progress", () => setDownloading(true))
    const done = listen(
      "model:done",
      (event: { payload: { name: string; count: number } }) => {
        setDownloading(false)
        setDownloadCount(event.payload.count)
        if (view.name !== "settings") {
          toast.success(t("nav.modelReady"), {
            description: t("nav.modelReadyBody", { name: event.payload.name }),
            action: {
              label: t("nav.viewModels"),
              onClick: () => onNavigate({ name: "settings" }),
            },
          })
        }
      }
    )
    return () => {
      void progress.then((stop) => stop())
      void done.then((stop) => stop())
    }
  }, [view.name, onNavigate, t])
  const visibleCount = view.name === "settings" ? 0 : downloadCount
  useEffect(() => {
    if (view.name === "settings" && downloadCount > 0) {
      void api.clearDownloadBadge()
    }
  }, [view.name, downloadCount])
  const [folderDialog, setFolderDialog] = useState<{
    mode: "create" | "rename"
    id?: string
    name: string
    icon: string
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
        folderDialog.icon,
        folderDialog.parentId ?? null
      )
      if (folderDialog.parentId) {
        // A new child sits under its parent; the list reloads sorted.
        void created
      }
    } else if (folderDialog.id) {
      await api.renameFolder(folderDialog.id, folderDialog.name.trim())
      await api.setFolderIcon(folderDialog.id, folderDialog.icon)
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

  const hasTitlebarEnd =
    view.name === "meeting" ||
    view.name === "meetings" ||
    view.name === "notes" ||
    view.name === "chat" ||
    view.name === "settings" ||
    view.name === "trash"

  const backButton = (
    <Button
      variant="outline"
      size="sm"
      className="pointer-events-auto h-8 gap-1 rounded-full px-2.5"
      aria-label={t("common.back")}
      title={t("common.back")}
      disabled={recordingActive || !canGoBack}
      onClick={onGoBack}
    >
      <ChevronLeft className="size-4" strokeWidth={1.75} />
      {backIcon}
    </Button>
  )

  return (
    <TooltipProvider delayDuration={220}>
      <div
        className={cn(
          "flex h-svh w-full flex-col overflow-hidden text-foreground",
          isMac && "rounded-[10px]",
          // Glass: the OS material sits behind a readable veil. Classic: opaque.
          material ? "bg-background/80" : "bg-background"
        )}
      >
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded-full focus:bg-background focus:px-3 focus:py-1.5 focus:text-sm focus:text-foreground focus:shadow-lg"
          onClick={(event) => {
            event.preventDefault()
            mainRef.current?.focus({ preventScroll: true })
          }}
        >
          {t("common.skipToContent", { defaultValue: "Skip to main content" })}
        </a>
        {/* macOS: one drag bar across the app. The left inset holds the traffic lights. */}
        {isMac ? (
          <>
            <header
              data-wails-drag-region
              className="flex h-11 shrink-0 items-center gap-2 pr-3 pl-[84px]"
            />
            {view.name !== "record" ? (
              <div
                className={cn(
                  "pointer-events-none -mt-11 flex h-11 shrink-0 items-center",
                  collapsed ? "ps-[6.25rem]" : "ps-[16.75rem]"
                )}
              >
                {backButton}
              </div>
            ) : null}
            {hasTitlebarEnd ? (
              <div className="pointer-events-none -mt-11 flex h-11 shrink-0 items-center justify-end pr-3">
                <div
                  id="titlebar-end"
                  className="pointer-events-auto flex items-center gap-1.5"
                />
              </div>
            ) : null}
          </>
        ) : null}

        <div className="flex min-h-0 flex-1">
          <aside
            className={cn(
              "flex shrink-0 flex-col border-e border-sidebar-border/70 transition-[width] duration-200",
              isMac && "-mt-11 pt-11",
              collapsed ? "w-22" : "w-64"
            )}
          >
            {collapsed ? (
              <div className="flex flex-col items-center px-3 pt-3 pb-4">
                <div className="flex w-full flex-col overflow-hidden rounded-lg border border-sidebar-border/70 bg-sidebar-accent/40">
                  <RailTooltip label={t("nav.home")}>
                    <button
                      type="button"
                      onClick={() => onNavigate({ name: "record" })}
                      aria-label={`${t("app.name")} ${t("nav.home")}`}
                      className="flex h-14 w-full items-center justify-center transition-colors hover:bg-sidebar-accent/60"
                    >
                      <OataraMark className="brand-mark size-10" />
                    </button>
                  </RailTooltip>
                  <div className="border-t border-sidebar-border/60" />
                  <IconButton
                    label={t("nav.expand")}
                    onClick={onToggleSidebar}
                    className="h-11 w-full shrink-0 rounded-none text-muted-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-foreground"
                  >
                    <PanelLeftOpen
                      className="size-5 rtl:-scale-x-100"
                      strokeWidth={1.75}
                    />
                  </IconButton>
                </div>
              </div>
            ) : (
              <div className="flex items-center gap-2.5 px-4 pt-1 pb-6">
                <OataraMark className="brand-mark size-8" />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-serif text-xl leading-none tracking-[-0.01em] capitalize">
                    {t("app.name")}
                  </div>
                  <div className="truncate text-2xs text-muted-foreground">
                    {t("app.tagline")}
                  </div>
                </div>
                <IconButton
                  label={t("nav.collapse")}
                  onClick={onToggleSidebar}
                  className="size-7 shrink-0 text-muted-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-foreground"
                >
                  <PanelLeftClose
                    className="size-4 rtl:-scale-x-100"
                    strokeWidth={1.75}
                  />
                </IconButton>
              </div>
            )}

            <div className={cn("px-2 pb-1", hideNewRecording && "hidden")}>
              {collapsed ? (
                <RailTooltip label={t("nav.newRecording")}>
                  <Button
                    aria-label={t("nav.newRecording")}
                    onClick={() =>
                      onQuickRecord
                        ? onQuickRecord()
                        : onNavigate({ name: "record" })
                    }
                    disabled={hideNewRecording || recordingActive}
                    className="h-9 w-full rounded-lg px-0"
                  >
                    <Plus className="size-4" strokeWidth={2} />
                  </Button>
                </RailTooltip>
              ) : (
                <Button
                  className="h-9 w-full justify-between rounded-lg"
                  onClick={() =>
                    onQuickRecord
                      ? onQuickRecord()
                      : onNavigate({ name: "record" })
                  }
                  disabled={hideNewRecording || recordingActive}
                >
                  <span className="flex items-center gap-2">
                    <Plus className="size-4" strokeWidth={2} />
                    {t("nav.newRecording")}
                  </span>
                  <Kbd className="border-primary-foreground/25 bg-primary-foreground/15 text-primary-foreground">
                    {displayShortcut("N")}
                  </Kbd>
                </Button>
              )}
            </div>

            <div className="px-2 pt-1 pb-3">
              {collapsed ? (
                <RailTooltip
                  label={`${t("palette.open")} · ${displayShortcut("K")}`}
                >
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
                    {displayShortcut("K")}
                  </Kbd>
                </button>
              )}
            </div>

            <nav
              aria-label={t("nav.label")}
              className="flex flex-col gap-0.5 px-2"
            >
              {sidebarItems.map((item, index) => {
                const Icon = item.icon
                const shortcut = item.kind === "app" ? item.shortcut : ""
                const isLiveHome =
                  item.kind === "app" && item.id === "record" && recordingActive
                const prevItem = sidebarItems[index - 1]
                const showGroup =
                  item.kind === "settings" &&
                  (index === 0 ||
                    prevItem?.kind !== "settings" ||
                    prevItem.groupKey !== item.groupKey)
                const heading = showGroup ? (
                  collapsed ? (
                    <span
                      aria-hidden
                      className="mx-3 my-2 h-px bg-sidebar-border/70"
                    />
                  ) : (
                    <span
                      className={cn(
                        "px-2.5 pt-3 pb-1 text-2xs font-medium tracking-[0.14em] text-muted-foreground uppercase",
                        index === 0 && "pt-1"
                      )}
                    >
                      {t(item.groupKey)}
                    </span>
                  )
                ) : null
                const elem = (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() =>
                      item.kind === "settings"
                        ? selectSettingsTab(item.id)
                        : isLiveHome && recordingMeetingId
                          ? onNavigate({
                              name: "meeting",
                              id: recordingMeetingId,
                            })
                          : onNavigate({ name: item.id } as View)
                    }
                    aria-label={
                      isLiveHome
                        ? t("status.recording")
                        : (item.kind === "settings" && item.label) ||
                          t(item.key)
                    }
                    aria-current={item.active ? "page" : undefined}
                    className={cn(
                      "group relative flex h-9 w-full items-center rounded-lg text-sm font-medium transition-colors",
                      collapsed ? "justify-center" : "gap-2.5 px-2.5",
                      item.active
                        ? "bg-sidebar-accent text-sidebar-accent-foreground"
                        : "text-muted-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-foreground"
                    )}
                  >
                    {isLiveHome ? (
                      <span
                        aria-hidden
                        className={cn(
                          "relative flex shrink-0",
                          collapsed ? "size-3" : "size-2.5"
                        )}
                      >
                        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-destructive opacity-40 [animation-duration:2.4s]" />
                        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-destructive opacity-40 [animation-delay:1.2s] [animation-duration:2.4s]" />
                        <span className="relative inline-flex h-full w-full rounded-full bg-destructive" />
                      </span>
                    ) : (
                      <Icon
                        className={
                          collapsed ? "size-5 shrink-0" : "size-4 shrink-0"
                        }
                        strokeWidth={1.75}
                      />
                    )}
                    {collapsed ? null : (
                      <>
                        <span className="truncate">
                          {item.kind === "settings" && item.label
                            ? item.label
                            : t(item.key)}
                        </span>
                        {shortcut ? (
                          <span className="ml-auto text-2xs text-muted-foreground/70 opacity-0 transition-opacity group-hover:opacity-100">
                            {shortcut}
                          </span>
                        ) : null}
                      </>
                    )}
                  </button>
                )
                const wrapped = collapsed ? (
                  <RailTooltip
                    label={
                      isLiveHome
                        ? t("status.recording")
                        : shortcut
                          ? `${t(item.key)} · ${shortcut}`
                          : item.kind === "settings" && item.label
                            ? item.label
                            : t(item.key)
                    }
                  >
                    {elem}
                  </RailTooltip>
                ) : (
                  elem
                )
                return (
                  <Fragment key={item.id}>
                    {heading}
                    {wrapped}
                  </Fragment>
                )
              })}
            </nav>

            {!inSettings ? (
              <div className="mt-4 flex flex-1 flex-col gap-0.5 overflow-y-auto px-2">
                <div
                  className={cn(
                    "flex items-center",
                    collapsed
                      ? "h-9 justify-center"
                      : "h-6 justify-between px-2.5"
                  )}
                >
                  {collapsed ? null : (
                    <span className="flex items-center gap-1.5 text-2xs font-medium tracking-wide text-muted-foreground uppercase">
                      <span className="size-1.5 rounded-full bg-primary/70" />
                      {t("folders.title")}
                    </span>
                  )}
                  {collapsed ? (
                    <RailTooltip label={t("folders.new")}>
                      <button
                        type="button"
                        aria-label={t("folders.new")}
                        onClick={() =>
                          setFolderDialog({
                            mode: "create",
                            name: "",
                            icon: "",
                          })
                        }
                        className="flex h-9 w-full items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-sidebar-accent/60 hover:text-sidebar-foreground"
                      >
                        <Plus className="size-4" strokeWidth={2} />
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
                              icon: "",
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
                  const row = (
                    <ContextMenu key={folder.id}>
                      <ContextMenuTrigger asChild>
                        <div
                          data-folder-id={folder.id}
                          className={cn(
                            "group/folder flex h-9 w-full items-center rounded-lg text-sidebar-foreground transition-colors",
                            depth > 0 && "w-[calc(100%-0.75rem)]",
                            depth === 1 && "ms-3",
                            depth >= 2 && "ms-6",
                            dragged === folder.id && "opacity-40",
                            Boolean(dragged) &&
                              dropTarget === folder.id &&
                              dragged !== folder.id &&
                              "ring-1 ring-foreground/40",
                            activeFolder === folder.id && "bg-sidebar-accent",
                            activeFolder !== folder.id &&
                              "hover:bg-sidebar-accent/60"
                          )}
                        >
                          {collapsed ? null : (
                            <span
                              aria-hidden
                              onPointerDown={(event) =>
                                startDrag(event, folder.id)
                              }
                              onPointerMove={trackDrag}
                              onPointerUp={endDrag}
                              onPointerCancel={endDrag}
                              className="ms-1 -me-1 flex h-7 w-4 shrink-0 cursor-grab touch-none items-center justify-center text-muted-foreground/40 opacity-0 transition-opacity group-hover/folder:opacity-100 active:cursor-grabbing"
                            >
                              <GripVertical
                                className="size-3.5"
                                strokeWidth={2}
                              />
                            </span>
                          )}
                          <RailTooltip label={folder.name}>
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
                                collapsed ? "justify-center" : "ps-0.5"
                              )}
                            >
                              <FolderIconView icon={folder.icon} />
                              {collapsed ? null : (
                                <>
                                  <span className="min-w-0 flex-1 truncate text-start">
                                    {folder.name}
                                  </span>
                                  <span className="shrink-0 text-2xs tabular-nums opacity-60">
                                    {folder.count}
                                  </span>
                                </>
                              )}
                            </button>
                          </RailTooltip>
                          {collapsed ? null : (
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild>
                                <button
                                  type="button"
                                  aria-label={t("folders.options", {
                                    name: folder.name,
                                  })}
                                  className="me-1 flex size-6 shrink-0 items-center justify-center rounded opacity-0 transition-opacity group-hover/folder:opacity-100 focus-visible:opacity-100"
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
                                      icon: folder.icon ?? "",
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
                                      icon: "",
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
                                  onSelect={() =>
                                    void moveFolder(folder, false)
                                  }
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
                              icon: folder.icon ?? "",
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
            ) : null}
            <div
              className={cn(
                "mt-auto space-y-2",
                collapsed ? "px-2 pb-4" : "px-3 pb-4"
              )}
            >
              {!inSettings ? (
                collapsed ? (
                  <RailTooltip label={t("trash.title")}>
                    <button
                      type="button"
                      onClick={() => onNavigate({ name: "trash" })}
                      aria-label={t("trash.title")}
                      className={cn(
                        "flex h-9 w-full items-center justify-center rounded-lg transition-colors",
                        view.name === "trash"
                          ? "bg-sidebar-accent text-sidebar-accent-foreground"
                          : "text-muted-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-foreground"
                      )}
                    >
                      <Trash2 className="size-5 shrink-0" strokeWidth={1.75} />
                    </button>
                  </RailTooltip>
                ) : (
                  <button
                    type="button"
                    onClick={() => onNavigate({ name: "trash" })}
                    aria-label={t("trash.title")}
                    className={cn(
                      "flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-sm font-medium transition-colors",
                      view.name === "trash"
                        ? "bg-sidebar-accent text-sidebar-accent-foreground"
                        : "text-muted-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-foreground"
                    )}
                  >
                    <Trash2 className="size-4 shrink-0" strokeWidth={1.75} />
                    <span>{t("trash.title")}</span>
                    {trashCount > 0 ? (
                      <span className="ml-auto text-2xs text-muted-foreground tabular-nums">
                        {trashCount}
                      </span>
                    ) : null}
                  </button>
                )
              ) : null}
              {!inSettings ? (
                <Separator
                  className={collapsed ? "mx-auto w-6" : "mx-3 w-auto"}
                />
              ) : null}
              {collapsed ? (
                <div className={cn("relative", inSettings && "hidden")}>
                  <RailTooltip
                    label={
                      inSettings
                        ? t("nav.home")
                        : `${t("nav.settings")} · ${displayShortcut("3")}`
                    }
                  >
                    <button
                      type="button"
                      disabled={inSettings}
                      onClick={() =>
                        onNavigate(
                          inSettings ? { name: "record" } : { name: "settings" }
                        )
                      }
                      aria-label={
                        inSettings ? t("nav.home") : t("nav.settings")
                      }
                      className={cn(
                        "flex h-9 w-full items-center justify-center rounded-lg transition-colors disabled:pointer-events-none disabled:opacity-45",
                        active === "settings" && !inSettings
                          ? "bg-sidebar-accent text-sidebar-accent-foreground"
                          : "text-muted-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-foreground"
                      )}
                    >
                      {downloading ? (
                        <Loader2
                          className="size-5 shrink-0 animate-spin"
                          strokeWidth={1.75}
                        />
                      ) : inSettings ? (
                        <House className="size-5 shrink-0" strokeWidth={1.75} />
                      ) : (
                        <Cog className="size-5 shrink-0" strokeWidth={1.75} />
                      )}
                    </button>
                  </RailTooltip>
                  {visibleCount > 0 ? (
                    <span className="pointer-events-none absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-medium text-primary-foreground tabular-nums">
                      {visibleCount}
                    </span>
                  ) : null}
                </div>
              ) : (
                <button
                  type="button"
                  disabled={inSettings}
                  onClick={() =>
                    onNavigate(
                      inSettings ? { name: "record" } : { name: "settings" }
                    )
                  }
                  aria-label={inSettings ? t("nav.home") : t("nav.settings")}
                  className={cn(
                    "relative flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-sm font-medium transition-colors disabled:pointer-events-none disabled:opacity-45",
                    active === "settings" && !inSettings
                      ? "bg-sidebar-accent text-sidebar-accent-foreground"
                      : "text-muted-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-foreground",
                    inSettings && "hidden"
                  )}
                >
                  {downloading ? (
                    <Loader2
                      className="size-4 shrink-0 animate-spin"
                      strokeWidth={1.75}
                    />
                  ) : inSettings ? (
                    <House className="size-4 shrink-0" strokeWidth={1.75} />
                  ) : (
                    <Cog className="size-4 shrink-0" strokeWidth={1.75} />
                  )}
                  <span>{inSettings ? t("nav.home") : t("nav.settings")}</span>
                  {downloading ? (
                    <span className="ml-auto text-2xs text-muted-foreground">
                      {t("nav.modelDownloading")}
                    </span>
                  ) : visibleCount > 0 ? (
                    <span className="ml-auto flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-medium text-primary-foreground tabular-nums">
                      {visibleCount}
                    </span>
                  ) : null}
                </button>
              )}
            </div>
          </aside>

          <main
            ref={mainRef}
            id="main-content"
            tabIndex={-1}
            aria-label={t("nav.label")}
            className="flex min-w-0 flex-1 flex-col"
          >
            {!isMac && view.name !== "record" ? (
              <div className="flex h-11 shrink-0 items-center gap-2 px-3">
                {backButton}
                <div
                  id="titlebar-end"
                  className="ml-auto flex items-center gap-1.5"
                />
              </div>
            ) : null}
            {/* The page inset starts below the title bar and to the right of
                the rail, so both read as window chrome, not as content. */}
            <div className="relative flex min-h-0 flex-1 flex-col">
              <div className="min-h-0 flex-1 overflow-y-auto [overflow-anchor:none]">
                {children}
              </div>
              {/* Granola keeps one bar at the bottom: on the library and,
                  scoped, inside a note. Chat and Settings already own their
                  surface, so the bar stays out of them. */}
              {view.name === "chat" ||
              view.name === "settings" ||
              recordingActive ? null : (
                <AskDock
                  selectedIds={selectedIds}
                  onOpenChat={() => onNavigate({ name: "chat" })}
                  meetingId={view.name === "meeting" ? view.id : null}
                  onOpenSource={(id) => onNavigate({ name: "meeting", id })}
                  onOpenNotes={onOpenNotes}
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
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>
              {folderDialog?.mode === "rename"
                ? t("folders.renameTitle")
                : t("folders.newTitle")}
            </DialogTitle>
            <DialogDescription>{t("folders.hint")}</DialogDescription>
          </DialogHeader>
          <div className="flex items-center gap-2">
            <FolderIconPicker
              value={folderDialog?.icon ?? ""}
              onChange={(icon) =>
                setFolderDialog((current) =>
                  current ? { ...current, icon } : current
                )
              }
            />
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
          </div>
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
