import { useEffect, useRef, useState, type ReactNode } from "react"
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
  art,
  poweredBy,
  actionLabel,
  onAction,
}: {
  label: string
  title: string
  description: string
  note?: string
  image?: string | null
  art?: ReactNode
  poweredBy?: { name: string; icon?: ReactNode }
  actionLabel?: string
  onAction?: () => void
}) {
  const [open, setOpen] = useState(false)
  const anchorRef = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    if (!open) {
      return
    }
    const anchor = anchorRef.current
    if (!anchor) {
      return
    }
    const closeIfOffscreen = () => {
      const rect = anchor.getBoundingClientRect()
      if (
        rect.bottom <= 0 ||
        rect.top >= window.innerHeight ||
        rect.right <= 0 ||
        rect.left >= window.innerWidth
      ) {
        setOpen(false)
      }
    }
    window.addEventListener("scroll", closeIfOffscreen, true)
    const observer =
      typeof IntersectionObserver === "undefined"
        ? null
        : new IntersectionObserver(
            ([entry]) => {
              if (!entry.isIntersecting) {
                setOpen(false)
              }
            },
            { threshold: 0 }
          )
    observer?.observe(anchor)
    return () => {
      window.removeEventListener("scroll", closeIfOffscreen, true)
      observer?.disconnect()
    }
  }, [open])

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <span ref={anchorRef} className="inline-flex">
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
      </span>
      <PopoverContent align="start" className="w-80 p-3">
        <div className="space-y-2.5">
          <p className="text-sm font-medium">{title}</p>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {description}
          </p>
          {art ??
            (image ? (
              <img
                src={image}
                alt=""
                className="w-full rounded-md border border-border/60"
              />
            ) : null)}
          {note ? (
            <p className="text-2xs leading-relaxed text-muted-foreground">
              {note}
            </p>
          ) : null}
          {poweredBy ? (
            <p className="flex items-center gap-1.5 text-2xs leading-relaxed text-muted-foreground">
              {poweredBy.icon}
              Powered by {poweredBy.name}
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
