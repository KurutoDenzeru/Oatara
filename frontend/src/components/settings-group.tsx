import type { ReactNode } from "react"

import { cn } from "@/lib/utils"

export function Group({
  title,
  description,
  action,
  info,
  children,
  className,
  icon,
}: {
  title?: string
  description?: string
  action?: ReactNode
  info?: ReactNode
  children: ReactNode
  className?: string
  icon?: ReactNode
}) {
  const hasHeader = Boolean(title || description || action)
  return (
    <section
      className={cn(
        "w-full rounded-xl border border-border/70 bg-card/30",
        className
      )}
    >
      {hasHeader ? (
        <div className="flex items-start justify-between gap-3 px-5 pt-5">
          <div className="space-y-1">
            {title ? (
              <div className="flex items-center gap-1.5">
                <h2 className="flex items-center gap-2 text-sm font-medium tracking-tight">
                  {icon}
                  {title}
                </h2>
                {info}
              </div>
            ) : null}
            {description ? (
              <p className="text-xs leading-relaxed text-muted-foreground">
                {description}
              </p>
            ) : null}
          </div>
          {action}
        </div>
      ) : null}
      <div className={hasHeader ? "px-5 pt-4 pb-5" : "p-5"}>{children}</div>
    </section>
  )
}
