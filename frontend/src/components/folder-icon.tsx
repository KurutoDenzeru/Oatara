import { RotateCcw, Tag } from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { EmojiPicker, EmojiPickerPanel } from "@/components/ui/emoji-picker"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"

export type FolderIconRef =
  | { kind: "default" }
  | { kind: "emoji"; value: string }

/** Parses a stored folder icon reference. Non-emoji values render default. */
export function parseFolderIcon(
  icon: string | undefined | null
): FolderIconRef {
  const value = icon?.trim() ?? ""
  if (value.startsWith("emoji:") && value.length > "emoji:".length) {
    return { kind: "emoji", value: value.slice("emoji:".length) }
  }
  return { kind: "default" }
}

export function FolderIconView({ icon }: { icon?: string | null }) {
  const parsed = parseFolderIcon(icon)
  if (parsed.kind === "emoji") {
    return (
      <span
        aria-hidden
        className="flex size-4 shrink-0 items-center justify-center text-[13px] leading-none"
      >
        {parsed.value}
      </span>
    )
  }
  return <Tag className="size-4 shrink-0" strokeWidth={1.75} />
}

export function FolderIconPicker({
  value,
  onChange,
}: {
  value: string
  onChange: (icon: string) => void
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const parsed = parseFolderIcon(value)
  const choose = (icon: string) => {
    onChange(icon)
    setOpen(false)
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label={t("folders.changeIcon")}
              className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-border/60 transition-colors hover:bg-accent"
            >
              <FolderIconView icon={value} />
            </button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent>{t("folders.changeIcon")}</TooltipContent>
      </Tooltip>
      <PopoverContent align="start" className="w-auto p-0">
        <EmojiPicker
          value={parsed.kind === "emoji" ? parsed.value : null}
          onValueChange={(next) => {
            if (next) {
              choose(`emoji:${next}`)
            }
          }}
        >
          <EmojiPickerPanel
            searchTrailing={
              value ? (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label={t("folders.iconReset")}
                      onClick={() => choose("")}
                    >
                      <RotateCcw className="size-3.5" strokeWidth={1.75} />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>{t("folders.iconReset")}</TooltipContent>
                </Tooltip>
              ) : undefined
            }
          />
        </EmojiPicker>
      </PopoverContent>
    </Popover>
  )
}
