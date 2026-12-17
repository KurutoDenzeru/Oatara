import { useEffect, useId, useRef, useState } from "react"
import { Download } from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { useTheme } from "@/components/theme-provider"
import { Button } from "@/components/ui/button"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { api } from "@/lib/api"
import { cn } from "@/lib/utils"

/**
 * A mermaid fence from a model answer, drawn as a diagram.
 *
 * The renderer is about 1 MB, so it is imported on the first diagram rather
 * than shipped in the base bundle. The text is model output, so rendering stays
 * inside mermaid's own sandboxed SVG generation with `securityLevel: "strict"`;
 * no HTML from the answer ever reaches the DOM.
 */
export function MermaidDiagram({
  code,
  className,
}: {
  code: string
  className?: string
}) {
  const { t } = useTranslation()
  const host = useRef<HTMLDivElement>(null)
  const descId = useId()
  const [error, setError] = useState<string | null>(null)
  const [drawing, setDrawing] = useState(true)
  const { theme } = useTheme()

  useEffect(() => {
    let alive = true
    const run = async () => {
      setError(null)
      setDrawing(true)
      const dark =
        theme === "dark" ||
        (theme === "system" &&
          document.documentElement.classList.contains("dark"))
      try {
        const mermaid = (await import("mermaid")).default
        // Colors come from a scoped stylesheet, not themeVariables: mermaid
        // only parses hex/rgb/hsl, and this app's tokens are oklch.
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: "strict",
          theme: dark ? "dark" : "default",
          fontFamily: "inherit",
        })
        const id = `mermaid-${Math.random().toString(36).slice(2, 10)}`
        const { svg } = await mermaid.render(id, code)
        if (!alive || !host.current) {
          return
        }
        // mermaid returns its own sanitized SVG string; this is the only
        // place the app writes markup from generated content.
        host.current.innerHTML = svg
        setError(null)
      } catch (failure) {
        if (alive) {
          setError(String(failure))
        }
      } finally {
        if (alive) {
          setDrawing(false)
        }
      }
    }
    void run()
    return () => {
      alive = false
    }
  }, [code, theme])

  const download = () => {
    const svg = host.current?.querySelector("svg")
    if (!svg) {
      return
    }
    const text = new XMLSerializer().serializeToString(svg)
    void api.saveText("diagram.svg", text, "svg").catch((failure) => {
      toast.error(String(failure))
    })
  }

  return (
    <figure
      className={cn(
        "mb-4 overflow-hidden rounded-xl border border-border/70 bg-card/30",
        className
      )}
    >
      <figcaption className="flex items-center justify-between gap-2 border-b border-border/60 px-3 py-1.5">
        <span className="text-2xs text-muted-foreground">
          {t("meeting.diagram")}
        </span>
        {error || drawing ? null : (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                className="size-6 text-muted-foreground"
                aria-label={t("meeting.downloadDiagram")}
                onClick={download}
              >
                <Download className="size-3.5" strokeWidth={1.75} />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{t("meeting.downloadDiagram")}</TooltipContent>
          </Tooltip>
        )}
      </figcaption>
      {error ? (
        <div className="p-3">
          <p className="mb-1 text-2xs text-muted-foreground">
            {t("meeting.diagramFailed")}
          </p>
          <pre className="overflow-x-auto rounded-lg bg-muted px-3 py-2 font-mono text-xs leading-relaxed">
            <code>{code}</code>
          </pre>
        </div>
      ) : (
        // Scroll the body, not the SVG: scaling a tall diagram down would
        // shrink its text instead of letting you read all of it.
        <div className="max-h-[420px] overflow-auto p-3">
          {drawing ? (
            <p className="text-2xs text-muted-foreground">
              {t("meeting.diagramDrawing")}
            </p>
          ) : null}
          <div
            ref={host}
            role="img"
            aria-label={t("meeting.diagram")}
            aria-describedby={descId}
            className="note-diagram [&_svg]:mx-auto [&_svg]:h-auto [&_svg]:max-w-full [&_svg]:!bg-transparent"
          />
          <pre id={descId} className="sr-only">
            {code}
          </pre>
        </div>
      )}
    </figure>
  )
}
