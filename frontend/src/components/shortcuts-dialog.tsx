import { useTranslation } from "react-i18next"

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Kbd, KbdGroup } from "@/components/ui/kbd"
import { primaryModifier } from "@/lib/shortcut"

interface ShortcutsDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function ShortcutsDialog({ open, onOpenChange }: ShortcutsDialogProps) {
  const { t } = useTranslation()
  const mod = primaryModifier()

  const groups: {
    heading: string
    rows: { keys: string[]; label: string }[]
  }[] = [
    {
      heading: t("shortcuts.general"),
      rows: [
        { keys: [mod, "K"], label: t("shortcuts.palette") },
        { keys: [mod, "1"], label: t("shortcuts.record") },
        { keys: [mod, "2"], label: t("shortcuts.meetings") },
        { keys: [mod, "3"], label: t("shortcuts.settings") },
        { keys: [mod, "5"], label: t("shortcuts.chat") },
        { keys: [mod, "\\"], label: t("shortcuts.sidebar") },
        { keys: [mod, "/"], label: t("shortcuts.help") },
      ],
    },
    {
      heading: t("shortcuts.recording"),
      rows: [
        { keys: [mod, "N"], label: t("shortcuts.newRecording") },
        { keys: [mod, "."], label: t("shortcuts.stopRecording") },
      ],
    },
    {
      heading: t("shortcuts.lists"),
      rows: [
        { keys: ["J"], label: t("shortcuts.next") },
        { keys: ["K"], label: t("shortcuts.previous") },
        { keys: ["↵"], label: t("shortcuts.open") },
        { keys: [mod, "F"], label: t("shortcuts.search") },
      ],
    },
  ]

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("shortcuts.title")}</DialogTitle>
          <DialogDescription>{t("shortcuts.description")}</DialogDescription>
        </DialogHeader>

        <div className="space-y-6">
          {groups.map((group) => (
            <div key={group.heading} className="space-y-1">
              <p className="text-2xs font-medium tracking-wide text-muted-foreground">
                {group.heading}
              </p>
              {group.rows.map((row) => (
                <div
                  key={row.label}
                  className="flex items-center justify-between gap-4 border-b border-border/60 py-1.5 last:border-0"
                >
                  <span className="text-sm">{row.label}</span>
                  <KbdGroup>
                    {row.keys.map((key) => (
                      <Kbd key={key}>{key}</Kbd>
                    ))}
                  </KbdGroup>
                </div>
              ))}
            </div>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  )
}
