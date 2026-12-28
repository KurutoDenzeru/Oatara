import { useState } from "react"
import { Info } from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import captureExample from "@/assets/capture-screens-example.svg?url"

/** Info button with a concise popover, optional example image, and note. */
export function InfoPopover({
  label,
  title,
  description,
  note,
  image = captureExample,
  actionLabel,
  onAction,
}: {
  label: string
  title: string
  description: string
  note?: string
  image?: string
  actionLabel?: string
  onAction?: () => void
}) {
  const [open, setOpen] = useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          aria-label={label}
          title={label}
          className="size-6 text-muted-foreground hover:text-foreground"
        >
          <Info className="size-3.5" strokeWidth={1.75} />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 p-3">
        <div className="space-y-2.5">
          <p className="text-sm font-medium">{title}</p>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {description}
          </p>
          <img
            src={image}
            alt=""
            className="w-full rounded-md border border-border/60"
          />
          {note ? (
            <p className="text-2xs leading-relaxed text-muted-foreground">
              {note}
            </p>
          ) : null}
          {actionLabel && onAction ? (
            <Button
              type="button"
              size="sm"
              variant="link"
              className="h-auto p-0 text-xs"
              onClick={() => {
                setOpen(false)
                onAction()
              }}
            >
              {actionLabel}
            </Button>
          ) : null}
        </div>
      </PopoverContent>
    </Popover>
  )
}
