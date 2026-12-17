import { useEffect, useState } from "react"
import {
  Keyboard,
  Wand2,
  Library,
  House,
  MessageSquare,
  PanelLeft,
  Settings2,
  Square,
} from "lucide-react"
import { useTranslation } from "react-i18next"

import { SETTINGS_NAV, type View } from "@/components/app-shell"
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from "@/components/ui/command"
import { Highlight } from "@/components/highlight"
import { api } from "@/lib/api"
import { formatLongDuration } from "@/lib/format"
import { displayShortcut } from "@/lib/shortcut"
import type { MeetingListItem } from "@/lib/types"

interface CommandPaletteProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onNavigate: (view: View) => void
  recordingActive: boolean
  onStopRecording: () => void
  onToggleSidebar: () => void
  onShortcuts: () => void
  onSetup: () => void
}

export function CommandPalette({
  open,
  onOpenChange,
  onNavigate,
  recordingActive,
  onStopRecording,
  onToggleSidebar,
  onShortcuts,
  onSetup,
}: CommandPaletteProps) {
  const { t } = useTranslation()
  const [meetings, setMeetings] = useState<MeetingListItem[]>([])
  const [query, setQuery] = useState("")
  const [debounced, setDebounced] = useState("")

  const handleOpenChange = (next: boolean) => {
    if (next) {
      setQuery("")
      setDebounced("")
    }
    onOpenChange(next)
  }

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(query.trim()), 200)
    return () => clearTimeout(timer)
  }, [query])

  useEffect(() => {
    if (!open) {
      return undefined
    }
    let alive = true
    api
      .listMeetings(debounced)
      .then((list) => {
        if (alive) {
          setMeetings(list.slice(0, 8))
        }
      })
      .catch(() => {
        // The palette still works without the meetings group.
      })
    return () => {
      alive = false
    }
  }, [open, debounced])

  const go = (view: View) => {
    onNavigate(view)
    onOpenChange(false)
  }

  const run = (action: () => void) => {
    onOpenChange(false)
    action()
  }

  return (
    <CommandDialog
      open={open}
      onOpenChange={handleOpenChange}
      title={t("palette.title")}
      description={t("palette.description")}
    >
      <Command className="rounded-none border-0 bg-transparent p-0">
        <CommandInput
          placeholder={t("palette.placeholder")}
          onValueChange={(value) => setQuery(value)}
        />
        <CommandList>
          <CommandEmpty>{t("palette.empty")}</CommandEmpty>

          <CommandGroup heading={t("palette.go")}>
            <CommandItem
              value="record microphone"
              onSelect={() => go({ name: "record" })}
            >
              <House className="size-3.5" strokeWidth={1.75} />
              <Highlight text={t("nav.home")} query={query} />
              <CommandShortcut>{displayShortcut("1")}</CommandShortcut>
            </CommandItem>
            <CommandItem
              value="meetings library"
              onSelect={() => go({ name: "meetings" })}
            >
              <Library className="size-3.5" strokeWidth={1.75} />
              <Highlight text={t("nav.meetings")} query={query} />
              <CommandShortcut>{displayShortcut("2")}</CommandShortcut>
            </CommandItem>
            <CommandItem
              value="chat ask anything"
              onSelect={() => go({ name: "chat" })}
            >
              <MessageSquare className="size-3.5" strokeWidth={1.75} />
              <Highlight text={t("nav.chat")} query={query} />
              <CommandShortcut>{displayShortcut("5")}</CommandShortcut>
            </CommandItem>
            <CommandItem
              value="settings preferences"
              onSelect={() => go({ name: "settings" })}
            >
              <Settings2 className="size-3.5" strokeWidth={1.75} />
              <Highlight text={t("nav.settings")} query={query} />
              <CommandShortcut>{displayShortcut("3")}</CommandShortcut>
            </CommandItem>
          </CommandGroup>

          <CommandGroup heading={t("nav.settings")}>
            {SETTINGS_NAV.map((item) => {
              const Icon = item.icon
              const label = t(item.key)
              return (
                <CommandItem
                  key={item.id}
                  value={`${label} ${item.id} settings`}
                  onSelect={() => {
                    window.localStorage.setItem("oatara:settings-tab", item.id)
                    window.dispatchEvent(
                      new CustomEvent("oatara:settings-tab", {
                        detail: item.id,
                      })
                    )
                    go({ name: "settings" })
                  }}
                >
                  <Icon className="size-3.5" strokeWidth={1.75} />
                  <Highlight text={label} query={query} />
                </CommandItem>
              )
            })}
          </CommandGroup>

          <CommandGroup heading={t("palette.actions")}>
            <CommandItem onSelect={() => run(() => go({ name: "record" }))}>
              <Wand2 className="size-3.5" strokeWidth={1.75} />
              {t("palette.newRecording")}
              <CommandShortcut>{displayShortcut("N")}</CommandShortcut>
            </CommandItem>
            {recordingActive ? (
              <CommandItem onSelect={() => run(onStopRecording)}>
                <Square className="size-3.5" strokeWidth={2} />
                {t("palette.stopRecording")}
                <CommandShortcut>{displayShortcut(".")}</CommandShortcut>
              </CommandItem>
            ) : null}
            <CommandItem onSelect={() => run(onToggleSidebar)}>
              <PanelLeft className="size-3.5" strokeWidth={1.75} />
              {t("palette.toggleSidebar")}
              <CommandShortcut>{displayShortcut("\\")}</CommandShortcut>
            </CommandItem>
            <CommandItem onSelect={() => run(onShortcuts)}>
              <Keyboard className="size-3.5" strokeWidth={1.75} />
              {t("palette.shortcuts")}
              <CommandShortcut>{displayShortcut("/")}</CommandShortcut>
            </CommandItem>
            <CommandItem onSelect={() => run(onSetup)}>
              <Wand2 className="size-3.5" strokeWidth={1.75} />
              {t("settings.runSetup")}
            </CommandItem>
          </CommandGroup>

          {meetings.length > 0 ? (
            <CommandGroup heading={t("palette.meetings")}>
              {meetings.map((meeting) => (
                <CommandItem
                  key={meeting.id}
                  value={`${meeting.title} ${meeting.snippet || meeting.preview}`}
                  onSelect={() => go({ name: "meeting", id: meeting.id })}
                >
                  <Library className="size-3.5" strokeWidth={1.75} />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate">
                      <Highlight text={meeting.title} query={query} />
                    </span>
                    {query.trim() && (meeting.snippet || meeting.preview) ? (
                      <span className="truncate text-xs text-muted-foreground">
                        <Highlight
                          text={meeting.snippet || meeting.preview}
                          query={query}
                        />
                      </span>
                    ) : null}
                  </span>
                  <CommandShortcut>
                    {formatLongDuration(meeting.durationMs)}
                  </CommandShortcut>
                </CommandItem>
              ))}
            </CommandGroup>
          ) : null}
        </CommandList>
      </Command>
    </CommandDialog>
  )
}
