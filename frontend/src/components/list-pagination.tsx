import { ChevronLeft, ChevronRight } from "lucide-react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"

/** Page numbers with gaps around the current page. -1 marks a gap. */
function pageWindow(page: number, pageCount: number): number[] {
  const pages: number[] = []
  for (let value = 1; value <= pageCount; value++) {
    if (value === 1 || value === pageCount || Math.abs(value - page) <= 1) {
      pages.push(value)
    } else if (pages[pages.length - 1] !== -1) {
      pages.push(-1)
    }
  }
  return pages
}

/** Shared pagination footer for meeting and note lists. */
export function ListPagination(props: {
  page: number
  pageCount: number
  total: number
  onPageChange: (page: number) => void
}) {
  const { page, pageCount, total, onPageChange } = props
  const { t } = useTranslation()
  const pages = pageWindow(page, pageCount)
  return (
    <nav
      aria-label={t("meetings.pagination")}
      className="flex flex-wrap items-center gap-2"
    >
      <Button
        size="sm"
        variant="outline"
        disabled={page <= 1}
        onClick={() => onPageChange(page - 1)}
        aria-label={t("meetings.previousPage")}
      >
        <ChevronLeft className="size-3.5" strokeWidth={1.75} />
        {t("meetings.previousPage")}
      </Button>
      <div className="flex items-center gap-1">
        {pages.map((value, index) =>
          value === -1 ? (
            <span key={`gap-${index}`} className="px-1 text-muted-foreground">
              …
            </span>
          ) : (
            <Button
              key={value}
              size="sm"
              variant={value === page ? "default" : "ghost"}
              onClick={() => onPageChange(value)}
              aria-current={value === page ? "page" : undefined}
              className="min-w-8 px-2 font-mono tabular-nums"
            >
              {value}
            </Button>
          )
        )}
      </div>
      <Button
        size="sm"
        variant="outline"
        disabled={page >= pageCount}
        onClick={() => onPageChange(page + 1)}
        aria-label={t("meetings.nextPage")}
      >
        {t("meetings.nextPage")}
        <ChevronRight className="size-3.5" strokeWidth={1.75} />
      </Button>
      <span className="ml-auto font-mono text-xs text-muted-foreground tabular-nums">
        {t("meetings.pageOf", { page, total: pageCount, count: total })}
      </span>
    </nav>
  )
}
