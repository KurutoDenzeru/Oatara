import type { ReactNode } from "react"

import { cn } from "@/lib/utils"

/** Page title block. Content owns the title; the shell owns navigation. */
export function PageHeader({
  title,
  description,
  actions,
  className,
}: {
  title: ReactNode
  description?: ReactNode
  actions?: ReactNode
  className?: string
}) {
  return (
    <header
      className={cn(
        "flex flex-wrap items-end justify-between gap-4",
        className
      )}
    >
      <div className="min-w-0 space-y-1.5">
        <h1 className="font-serif text-3xl leading-[1.1] font-normal tracking-[-0.01em]">
          {title}
        </h1>
        {description ? (
          <p className="max-w-[62ch] text-sm leading-relaxed text-muted-foreground">
            {description}
          </p>
        ) : null}
      </div>
      {actions ? (
        <div className="flex flex-wrap items-center gap-2">{actions}</div>
      ) : null}
    </header>
  )
}

/** Rule-separated block. Replaces cards for content groups. */
export function Section({
  title,
  icon,
  description,
  actions,
  children,
  className,
}: {
  title: ReactNode
  icon?: ReactNode
  description?: ReactNode
  actions?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <section className={cn("border-t border-border/70 pt-5", className)}>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0 space-y-0.5">
          <h2 className="flex items-center gap-2 text-sm font-semibold tracking-tight">
            {icon ? (
              <span className="text-muted-foreground [&_svg]:size-3.5">
                {icon}
              </span>
            ) : null}
            {title}
          </h2>
          {description ? (
            <p className="max-w-[64ch] text-xs leading-relaxed text-muted-foreground">
              {description}
            </p>
          ) : null}
        </div>
        {actions ? (
          <div className="flex items-center gap-2">{actions}</div>
        ) : null}
      </div>
      {children}
    </section>
  )
}

export function MetaDot() {
  return (
    <span aria-hidden className="text-border">
      ·
    </span>
  )
}
