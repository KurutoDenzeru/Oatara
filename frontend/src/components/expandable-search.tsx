import { Search, X } from "lucide-react"
import { useEffect, useRef, useState, type RefObject } from "react"
import { useTranslation } from "react-i18next"

import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"

/**
 * Circle search button that expands in place into an inline field.
 * One mounted pill animates width and radius, so open and close
 * never restart layout. Esc or clear collapses and clears query.
 */
export function ExpandableSearch({
  value,
  onChange,
  placeholder,
  ariaLabel,
  inputRef,
  onEnter,
  fill = false,
  className,
}: {
  value: string
  onChange: (value: string) => void
  placeholder: string
  ariaLabel: string
  inputRef?: RefObject<HTMLInputElement | null>
  onEnter?: (shift: boolean) => void
  fill?: boolean
  className?: string
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(value.length > 0)
  const localRef = useRef<HTMLInputElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const ref = inputRef ?? localRef

  useEffect(() => {
    if (open) {
      ref.current?.focus({ preventScroll: true })
    }
  }, [open, ref])

  useEffect(() => {
    if (!open) {
      return
    }
    const onPointerDown = (event: PointerEvent) => {
      const wrap = wrapRef.current
      if (wrap && !wrap.contains(event.target as Node)) {
        close()
      }
    }
    document.addEventListener("pointerdown", onPointerDown, true)
    return () =>
      document.removeEventListener("pointerdown", onPointerDown, true)
  }, [open])

  const close = () => {
    onChange("")
    setOpen(false)
  }

  return (
    <div
      ref={wrapRef}
      className={cn(
        "relative flex h-9 shrink-0 items-center overflow-hidden rounded-full border border-border/60 bg-muted/60 transition-[width,max-width,border-color,background-color] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
        open
          ? fill
            ? "w-full min-w-0"
            : "w-full max-w-[min(22rem,72vw)] min-w-0 sm:max-w-sm"
          : "w-9",
        open && "border-primary/40 bg-background",
        className
      )}
    >
      <button
        type="button"
        aria-label={ariaLabel}
        aria-expanded={open}
        onClick={() => {
          if (open) {
            ref.current?.focus({ preventScroll: true })
          } else {
            setOpen(true)
          }
        }}
        className="absolute inset-y-0 left-0 flex w-9 shrink-0 items-center justify-center text-muted-foreground transition-colors hover:text-foreground"
      >
        <Search className="size-4" strokeWidth={1.75} />
      </button>
      <Input
        ref={ref}
        value={value}
        tabIndex={open ? 0 : -1}
        aria-hidden={!open}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            close()
          } else if (event.key === "Enter" && onEnter) {
            event.preventDefault()
            onEnter(event.shiftKey)
          }
        }}
        placeholder={placeholder}
        aria-label={ariaLabel}
        className={cn(
          "h-full min-w-0 flex-1 border-0 bg-transparent ps-9 text-xs shadow-none transition-opacity duration-200 focus-visible:ring-0 motion-reduce:transition-none",
          value ? "pe-9" : "pe-3",
          open ? "opacity-100" : "pointer-events-none opacity-0"
        )}
      />
      <button
        type="button"
        aria-label={t("common.clear")}
        tabIndex={open && value ? 0 : -1}
        onClick={close}
        className={cn(
          "absolute inset-y-0 right-1 flex w-7 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-all duration-200 hover:bg-accent hover:text-foreground motion-reduce:transition-none",
          open && value
            ? "scale-100 opacity-100"
            : "pointer-events-none scale-75 opacity-0"
        )}
      >
        <X className="size-3" strokeWidth={2} />
      </button>
    </div>
  )
}
