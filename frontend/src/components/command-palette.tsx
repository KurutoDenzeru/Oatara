import { useEffect, useState } from "react"
import {
  Keyboard,
  Wand2,
  Library,
  House,
  MessageSquare,
  NotebookPen,
  PanelLeft,
  Settings2,
  Square,
} from "lucide-react"
import { useTranslation } from "react-i18next"

import type { View } from "@/components/app-shell"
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
import { api } from "@/lib/api"
import { formatLongDuration } from "@/lib/format"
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

  useEffect(() => {
    if (!open) {
      return undefined
    }
    let alive = true
    api
      .listMeetings("")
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
  }, [open])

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
      onOpenChange={onOpenChange}
      title={t("palette.title")}
      description={t("palette.description")}
    >
      <Command className="rounded-none border-0 bg-transparent p-0">
        <CommandInput placeholder={t("palette.placeholder")} />
        <CommandList>
          <CommandEmpty>{t("palette.empty")}</CommandEmpty>

          <CommandGroup heading={t("palette.go")}>
            <CommandItem
              value="record microphone"
              onSelect={() => go({ name: "record" })}
            >
              <House className="size-3.5" strokeWidth={1.75} />
              {t("nav.home")}
              <CommandShortcut>⌘1</CommandShortcut>
            </CommandItem>
            <CommandItem
              value="meetings library"
              onSelect={() => go({ name: "meetings" })}
            >
              <Library className="size-3.5" strokeWidth={1.75} />
              {t("nav.meetings")}
              <CommandShortcut>⌘2</CommandShortcut>
            </CommandItem>
            <CommandItem
              value="notes quick capture"
              onSelect={() => go({ name: "notes" })}
            >
              <NotebookPen className="size-3.5" strokeWidth={1.75} />
              {t("nav.notes")}
              <CommandShortcut>⌘4</CommandShortcut>
            </CommandItem>
            <CommandItem
              value="chat ask anything"
              onSelect={() => go({ name: "chat" })}
            >
              <MessageSquare className="size-3.5" strokeWidth={1.75} />
              {t("nav.chat")}
              <CommandShortcut>⌘5</CommandShortcut>
            </CommandItem>
            <CommandItem
              value="settings preferences"
              onSelect={() => go({ name: "settings" })}
            >
              <Settings2 className="size-3.5" strokeWidth={1.75} />
              {t("nav.settings")}
              <CommandShortcut>⌘3</CommandShortcut>
            </CommandItem>
          </CommandGroup>

          <CommandGroup heading={t("palette.actions")}>
            <CommandItem onSelect={() => run(() => go({ name: "record" }))}>
              <Wand2 className="size-3.5" strokeWidth={1.75} />
              {t("palette.newRecording")}
              <CommandShortcut>⌘N</CommandShortcut>
            </CommandItem>
            {recordingActive ? (
              <CommandItem onSelect={() => run(onStopRecording)}>
                <Square className="size-3.5" strokeWidth={2} />
                {t("palette.stopRecording")}
                <CommandShortcut>⌘.</CommandShortcut>
              </CommandItem>
            ) : null}
            <CommandItem onSelect={() => run(onToggleSidebar)}>
              <PanelLeft className="size-3.5" strokeWidth={1.75} />
              {t("palette.toggleSidebar")}
              <CommandShortcut>⌘\</CommandShortcut>
            </CommandItem>
            <CommandItem onSelect={() => run(onShortcuts)}>
              <Keyboard className="size-3.5" strokeWidth={1.75} />
              {t("palette.shortcuts")}
              <CommandShortcut>⌘/</CommandShortcut>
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
                  value={`${meeting.title} ${meeting.preview}`}
                  onSelect={() => go({ name: "meeting", id: meeting.id })}
                >
                  <Library className="size-3.5" strokeWidth={1.75} />
                  <span className="truncate">{meeting.title}</span>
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
