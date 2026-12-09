import { useMemo, useState } from "react"
import { ExternalLink, Loader2, RefreshCw, Search } from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { ScrollArea } from "@/components/ui/scroll-area"
import { useQuery } from "@/hooks/use-query"
import { api } from "@/lib/api"

function compact(count: number): string {
  return new Intl.NumberFormat(undefined, {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(count)
}

/**
 * Open-weight ASR models from the Hugging Face Hub. Browsing only: Muesli
 * installs its sherpa-onnx families, and rows link to the Hub page.
 */
export function AsrMarket() {
  const { t } = useTranslation()
  const market = useQuery(() => api.asrMarket(), [])
  const [filter, setFilter] = useState("")

  const models = useMemo(() => {
    const needle = filter.trim().toLowerCase()
    const all = market.data ?? []
    if (!needle) {
      return all
    }
    return all.filter(
      (model) =>
        model.id.toLowerCase().includes(needle) ||
        model.author.toLowerCase().includes(needle) ||
        model.license.toLowerCase().includes(needle) ||
        (model.library ?? "").toLowerCase().includes(needle)
    )
  }, [market.data, filter])

  const open = (url: string) => {
    api.openUrl(url).catch(() => {
      toast.error(t("settings.asrMarketError"))
    })
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <Search
            className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
            strokeWidth={1.75}
          />
          <Input
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            placeholder={t("settings.asrFilter")}
            aria-label={t("settings.asrFilter")}
            className="h-8 pl-8 text-xs"
          />
        </div>
        <Button
          size="sm"
          variant="ghost"
          aria-label={t("settings.asrRetry")}
          title={t("settings.asrRetry")}
          onClick={() => market.reload()}
        >
          <RefreshCw className="size-3.5" strokeWidth={1.75} />
        </Button>
      </div>

      {market.loading ? (
        <p className="flex h-40 items-center justify-center gap-2 text-xs text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin" strokeWidth={1.75} />
          {t("settings.asrLoading")}
        </p>
      ) : market.error ? (
        <div className="flex h-40 flex-col items-center justify-center gap-3 text-center">
          <p className="text-xs text-destructive">
            {t("settings.asrMarketError")}
          </p>
          <Button size="sm" variant="outline" onClick={() => market.reload()}>
            {t("settings.asrRetry")}
          </Button>
        </div>
      ) : models.length === 0 ? (
        <p className="flex h-40 items-center justify-center text-xs text-muted-foreground">
          {t("settings.asrMarketEmpty")}
        </p>
      ) : (
        <ScrollArea className="h-72 rounded-lg border border-border/60">
          <div className="divide-y divide-border/60">
            {models.map((model) => (
              <div
                key={model.id}
                className="flex items-center gap-3 px-3 py-2.5"
              >
                <Avatar className="size-8 shrink-0">
                  <AvatarImage src={model.avatarUrl} alt={model.author} />
                  <AvatarFallback className="text-2xs">
                    {model.author.slice(0, 1).toUpperCase()}
                  </AvatarFallback>
                </Avatar>
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="truncate text-xs font-medium">{model.id}</p>
                  <div className="flex flex-wrap items-center gap-1.5 text-2xs text-muted-foreground">
                    <Badge variant="outline" className="text-2xs">
                      {model.license}
                    </Badge>
                    {model.library ? <span>{model.library}</span> : null}
                    <span className="tabular-nums">
                      {t("settings.asrDownloads", {
                        count: compact(model.downloads),
                      })}
                    </span>
                    <span className="tabular-nums">
                      ♥ {compact(model.likes)}
                    </span>
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`${t("settings.asrView")}: ${model.id}`}
                  title={t("settings.asrView")}
                  onClick={() => open(model.url)}
                >
                  <ExternalLink className="size-3.5" strokeWidth={1.75} />
                </Button>
              </div>
            ))}
          </div>
        </ScrollArea>
      )}
    </div>
  )
}
